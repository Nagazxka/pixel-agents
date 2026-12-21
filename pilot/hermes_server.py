#!/usr/bin/env python3
"""Loopback-only, read-only Hermes Kanban pilot server."""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import stat
import threading
import time
from contextlib import closing
from dataclasses import dataclass, replace
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import unquote, urlsplit

REVIEW_STATUSES = {"review", "in_review"}
STATUS_PRIORITY = {"blocked": 0, "review": 1, "in_review": 1, "running": 2}
TEAM_NAMES = {"sourcing": "Pingouin", "seo": "Ruel", "default": "Salomon"}
SAFE_SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")
TeamConfig = dict[str, dict[str, Any]]


@dataclass(frozen=True)
class BoardConfig:
    id: str
    label: str
    db_path: Path
    instance_id: str = "local"
    instance_label: str = "Hermes local"
    trusted_db: bool = True


@dataclass(frozen=True)
class DiscoveryConfig:
    boards_root: Path
    workdirs: dict[str, str]
    pins: dict[str, dict[str, Any]]
    boards: TeamConfig
    profiles_root: Path | None = None
    registrations_root: Path | None = None


def _avatar_id(assignee: str, instance_id: str) -> int:
    key = assignee if instance_id == "local" else f"{instance_id}\0{assignee}"
    digest = hashlib.sha256(key.encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") & 0x7FFFFFFF or 1


def _heartbeat_state(status: str, heartbeat: int | None, now: int, threshold: int) -> str:
    if status != "running":
        return "not-applicable"
    if heartbeat is None:
        return "unproven"
    return "live" if 0 <= now - heartbeat <= threshold else "stale"


def _safe_public_label(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    label = value.strip()
    if not label or len(label) > 200 or any(ord(character) < 32 or ord(character) == 127 for character in label):
        return None
    return label


def _blocked_events(db: sqlite3.Connection, task_ids: list[str]) -> dict[str, dict[str, str]]:
    if not task_ids:
        return {}
    placeholders = ",".join("?" for _ in task_ids)
    rows = db.execute(
        f"""
        SELECT event.task_id, event.payload
        FROM task_events AS event
        JOIN (
            SELECT task_id, MAX(id) AS id
            FROM task_events
            WHERE kind = 'blocked' AND task_id IN ({placeholders})
            GROUP BY task_id
        ) AS latest ON latest.id = event.id
        """,
        task_ids,
    )
    found: dict[str, dict[str, str]] = {}
    for task_id, payload in rows:
        task_key = str(task_id)
        if task_key in found:
            continue
        parsed: dict[str, Any] = {}
        if payload:
            try:
                value = json.loads(payload)
                if isinstance(value, dict):
                    parsed = value
            except (TypeError, json.JSONDecodeError):
                pass
        kind = str(parsed.get("kind") or "unspecified").strip() or "unspecified"
        reason = str(parsed.get("reason") or "Unspecified").strip() or "Unspecified"
        found[task_key] = {"kind": kind, "reason": reason}
    return found


def load_team_config(path: Path, boards: Iterable[BoardConfig]) -> TeamConfig:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"invalid team config: {exc}") from exc
    if not isinstance(value, dict) or set(value) != {"boards"} or not isinstance(value["boards"], dict):
        raise ValueError("team config must contain only a boards object")
    configured = value["boards"]
    expected = {board.id for board in boards}
    if set(configured) != expected:
        raise ValueError("team config boards must exactly match workspace IDs")
    result: TeamConfig = {}
    for board_id, board_value in configured.items():
        if not isinstance(board_value, dict) or not set(board_value) <= {"owner", "cards"} or "owner" not in board_value:
            raise ValueError(f"invalid team board config: {board_id}")
        owner = board_value["owner"]
        cards = board_value.get("cards", {})
        if owner not in TEAM_NAMES:
            raise ValueError(f"invalid team owner for board: {board_id}")
        if not isinstance(cards, dict):
            raise ValueError(f"invalid team cards for board: {board_id}")
        normalized_cards: dict[str, dict[str, str]] = {}
        for card_id, card in cards.items():
            if (
                not isinstance(card_id, str)
                or not card_id
                or not isinstance(card, dict)
                or set(card) != {"status", "kind", "reason", "title"}
                or card.get("status") not in {"blocked", "ready"}
                or card.get("kind") not in {"evan", "followup"}
                or card.get("status") == "ready" and card.get("kind") != "evan"
                or any(not isinstance(card.get(key), str) or not card[key].strip() for key in ("reason", "title"))
            ):
                raise ValueError(f"invalid team card config: {board_id}/{card_id}")
            normalized_cards[card_id] = {
                "status": card["status"],
                "kind": card["kind"],
                "reason": card["reason"].strip(),
                "title": card["title"].strip(),
            }
        result[board_id] = {"owner": owner, "cards": normalized_cards}
    return result


def _validated_discovery_root(value: Any, field: str) -> Path:
    root = Path(value) if isinstance(value, str) else Path()
    if not root.is_absolute() or root.is_symlink():
        raise ValueError(f"{field} must be an absolute non-symlink directory")
    try:
        root_stat = root.stat()
    except OSError as exc:
        raise ValueError(f"invalid {field}: {exc}") from exc
    if not stat.S_ISDIR(root_stat.st_mode) or root_stat.st_uid != 0 or root_stat.st_mode & 0o022:
        raise ValueError(f"{field} must be a root-owned directory not writable by group or others")
    if field == "registrations_root" and stat.S_IMODE(root_stat.st_mode) != 0o700:
        raise ValueError("registrations_root must be private (0700)")
    return root


def load_discovery_config(path: Path) -> DiscoveryConfig:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"invalid discovery config: {exc}") from exc
    required = {"boards_root", "workdirs", "pins", "boards"}
    optional = {"profiles_root", "registrations_root"}
    if not isinstance(value, dict) or not required <= set(value) or not set(value) <= required | optional:
        raise ValueError("discovery config requires boards_root, workdirs, pins and boards")
    root = _validated_discovery_root(value["boards_root"], "boards_root")
    profiles_root = (
        _validated_discovery_root(value["profiles_root"], "profiles_root")
        if "profiles_root" in value
        else None
    )
    registrations_root = (
        _validated_discovery_root(value["registrations_root"], "registrations_root")
        if "registrations_root" in value
        else None
    )

    workdirs = value["workdirs"]
    if not isinstance(workdirs, dict) or not workdirs:
        raise ValueError("workdirs must be a non-empty object")
    normalized_workdirs: dict[str, str] = {}
    for workdir, profile in workdirs.items():
        if (
            not isinstance(workdir, str)
            or not Path(workdir).is_absolute()
            or not isinstance(profile, str)
            or profile not in TEAM_NAMES
        ):
            raise ValueError("workdirs must map absolute paths to known profiles")
        normalized_workdirs[workdir] = profile

    pins = value["pins"]
    if not isinstance(pins, dict):
        raise ValueError("pins must be an object")
    normalized_pins: dict[str, dict[str, Any]] = {}
    for slug, pin in pins.items():
        if (
            not isinstance(slug, str)
            or not slug
            or not isinstance(pin, dict)
            or set(pin) != {"created_at", "default_workdir", "profile"}
            or type(pin["created_at"]) is not int
            or (
                pin["default_workdir"] is not None
                and (
                    not isinstance(pin["default_workdir"], str)
                    or not Path(pin["default_workdir"]).is_absolute()
                )
            )
            or not isinstance(pin["profile"], str)
            or pin["profile"] not in TEAM_NAMES
        ):
            raise ValueError(f"invalid discovery pin: {slug}")
        normalized_pins[slug] = {
            "created_at": pin["created_at"],
            "default_workdir": pin["default_workdir"],
            "profile": pin["profile"],
        }

    boards = value["boards"]
    if not isinstance(boards, dict):
        raise ValueError("boards must be an object")
    normalized_boards: TeamConfig = {}
    for slug, board in boards.items():
        if not isinstance(slug, str) or not slug or not isinstance(board, dict) or not set(board) <= {"owner", "cards"}:
            raise ValueError(f"invalid discovery board override: {slug}")
        owner = board.get("owner")
        if owner is not None and (not isinstance(owner, str) or owner not in TEAM_NAMES):
            raise ValueError(f"invalid discovery owner: {slug}")
        cards = board.get("cards", {})
        if not isinstance(cards, dict):
            raise ValueError(f"invalid discovery cards: {slug}")
        normalized_cards: dict[str, dict[str, str]] = {}
        for card_id, card in cards.items():
            if (
                not isinstance(card_id, str)
                or not card_id
                or not isinstance(card, dict)
                or set(card) != {"status", "kind", "reason", "title"}
                or card.get("status") not in {"blocked", "ready"}
                or card.get("kind") not in {"evan", "followup"}
                or card.get("status") == "ready" and card.get("kind") != "evan"
                or any(not isinstance(card.get(key), str) or not card[key].strip() for key in ("reason", "title"))
            ):
                raise ValueError(f"invalid discovery card override: {slug}/{card_id}")
            normalized_cards[card_id] = {
                "status": card["status"],
                "kind": card["kind"],
                "reason": card["reason"].strip(),
                "title": card["title"].strip(),
            }
        normalized_boards[slug] = {"owner": owner, "cards": normalized_cards}
    return DiscoveryConfig(
        root,
        normalized_workdirs,
        normalized_pins,
        normalized_boards,
        profiles_root,
        registrations_root,
    )


def _team_override(
    task_id: str, title: str, status: str, cards: dict[str, dict[str, str]]
) -> dict[str, str] | None:
    override = cards.get(task_id)
    if override is None or override["status"] != status or override["title"] != title:
        return None
    return override


def _explicit_evan(text: str) -> bool:
    return re.search(r"(?i)(?:^|[\s—–-])(?:gate\s+evan\b|evan\s*:)", text) is not None


def _team_block(
    task_id: str,
    title: str,
    status: str,
    blocks: dict[str, dict[str, str]],
    cards: dict[str, dict[str, str]],
    dynamic: bool,
) -> dict[str, str] | None:
    block = blocks.get(task_id, {"kind": "unspecified", "reason": "Unspecified"})
    if dynamic and status == "blocked" and block["kind"] == "needs_input":
        if _explicit_evan(block["reason"]):
            return {"kind": "evan", "reason": block["reason"]}
        if _explicit_evan(title):
            return {"kind": "evan", "reason": title}
    override = _team_override(task_id, title, status, cards)
    if override is not None:
        return {"kind": override["kind"], "reason": override["reason"]}
    if dynamic and status == "ready":
        return {"kind": "evan", "reason": title} if _explicit_evan(title) else None
    if status != "blocked":
        return None
    if dynamic and block["kind"] == "needs_input":
        return {"kind": "needs_input", "reason": "Blocage en cours"}
    if dynamic:
        return {"kind": "incident", "reason": "Incident en cours"}
    if block["kind"] == "needs_input" and block["reason"].startswith(("Evan :", "Evan:")):
        return {"kind": "evan", "reason": block["reason"]}
    kind = "needs_input" if block["kind"] == "evan" else block["kind"]
    return {"kind": kind, "reason": "Blocage en cours"}


def _read_board(
    config: BoardConfig,
    now: int,
    heartbeat_seconds: int,
    team_board: dict[str, Any] | None = None,
    profile_labels: dict[str, str] | None = None,
) -> dict[str, Any]:
    base: dict[str, Any] = {
        "id": config.id,
        "label": config.label,
        "instance_id": config.instance_id,
        "instance_label": config.instance_label,
        "source_state": "unavailable",
        "message": "Board unavailable",
        "agents": [],
    }
    if config.db_path.is_symlink() or not config.trusted_db:
        return base
    try:
        with closing(sqlite3.connect(config.db_path.as_uri() + "?mode=ro", uri=True, timeout=0.025)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only = ON")
            visible_statuses = "'running', 'blocked', 'review', 'in_review', 'ready'" if team_board else "'running', 'blocked', 'review', 'in_review'"
            rows = db.execute(
                f"""
                SELECT t.id, t.title, t.assignee, t.status, t.last_heartbeat_at,
                       r.last_heartbeat_at AS run_heartbeat_at
                FROM tasks AS t
                LEFT JOIN task_runs AS r ON r.id = t.current_run_id
                WHERE t.status IN ({visible_statuses})
                ORDER BY t.id DESC
                """
            ).fetchall()
            blocked_ids = [str(row["id"]) for row in rows if row["status"] == "blocked"]
            blocks = _blocked_events(db, blocked_ids)
    except (OSError, sqlite3.Error):
        return base

    by_assignee: dict[str, list[dict[str, Any]]] = {}
    unknown_assignee_omitted = False
    team_cards = team_board["cards"] if team_board else {}
    dynamic = bool(team_board and team_board.get("dynamic"))
    known_profiles = TEAM_NAMES if profile_labels is None else profile_labels
    for row in rows:
        raw_assignee = str(row["assignee"] or "").strip()
        status = str(row["status"] or "todo")
        task_id = str(row["id"])
        title = str(row["title"])
        if team_board:
            profile = raw_assignee or team_board["owner"]
            if profile not in known_profiles:
                unknown_assignee_omitted = True
                continue
            override = _team_override(task_id, title, status, team_cards)
            if status == "ready" and override is None and (not dynamic or not _explicit_evan(title)):
                continue
            assignee = known_profiles[profile]
            output_status = "blocked" if status == "ready" else status
            block = _team_block(task_id, title, status, blocks, team_cards, dynamic)
        else:
            profile = raw_assignee or "Unassigned"
            assignee = profile
            output_status = status
            block = blocks.get(task_id, {"kind": "unspecified", "reason": "Unspecified"}) if status == "blocked" else None
        heartbeat_values = [row["last_heartbeat_at"], row["run_heartbeat_at"]]
        try:
            heartbeat = max((int(value) for value in heartbeat_values if value is not None), default=None)
        except (ValueError, TypeError, OverflowError):
            return base
        card = {
            "id": task_id,
            "title": title,
            "status": output_status,
            "heartbeat_state": _heartbeat_state(output_status, heartbeat, now, heartbeat_seconds),
            "block": block,
        }
        by_assignee.setdefault(assignee, []).append(card)

    agents: list[dict[str, Any]] = []
    for assignee, cards in by_assignee.items():
        cards.sort(key=lambda card: (STATUS_PRIORITY.get(card["status"], 9), card["title"], card["id"]))
        active_cards = cards
        statuses = {card["status"] for card in active_cards}
        live = any(card["status"] == "running" and card["heartbeat_state"] == "live" for card in active_cards)
        if "blocked" in statuses:
            visual = "blocked"
        elif statuses & REVIEW_STATUSES:
            visual = "review"
        elif live:
            visual = "running"
        else:
            visual = "running-stale"
        agents.append(
            {
                "avatar_id": _avatar_id(assignee, config.instance_id),
                "assignee": assignee,
                "visual_status": visual,
                "running_proven": live,
                "cards": active_cards,
            }
        )
    agents.sort(key=lambda agent: (STATUS_PRIORITY.get(agent["visual_status"], 8), agent["assignee"]))
    message = (
        "Some cards are unavailable because their assignee is not configured"
        if dynamic and unknown_assignee_omitted
        else None
    )
    return {**base, "source_state": "ok", "message": message, "agents": agents}


def build_feed(
    boards: Iterable[BoardConfig],
    *,
    now: int | None = None,
    heartbeat_seconds: int = 45,
    team_config: TeamConfig | None = None,
    profile_labels: dict[str, str] | None = None,
) -> dict[str, Any]:
    timestamp = int(time.time()) if now is None else int(now)
    board_list = list(boards)
    feed: dict[str, Any] = {
        "generated_at": timestamp,
        "refresh_seconds": 10,
        "boards": [
            _read_board(
                board,
                timestamp,
                heartbeat_seconds,
                team_config.get(board.id) if team_config is not None else None,
                profile_labels,
            )
            for board in board_list
        ],
    }
    if team_config is not None:
        feed["team"] = True
    return feed


def _safe_stat(path: Path) -> os.stat_result | None:
    try:
        value = path.lstat()
    except OSError:
        return None
    if stat.S_ISLNK(value.st_mode) or value.st_uid != 0 or value.st_mode & 0o022:
        return None
    return value


def _read_json_nofollow(path: Path) -> dict[str, Any] | None:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(path, flags)
        with os.fdopen(descriptor, "r", encoding="utf-8") as handle:
            value = json.load(handle)
    except (OSError, json.JSONDecodeError, UnicodeError):
        return None
    return value if isinstance(value, dict) else None


def _stat_stamp(value: os.stat_result) -> tuple[int, int, int, int]:
    return value.st_ino, value.st_size, value.st_mtime_ns, value.st_ctime_ns


def _read_trusted_json(path: Path) -> tuple[dict[str, Any], os.stat_result] | None:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(path, flags)
        with os.fdopen(descriptor, "r", encoding="utf-8") as handle:
            descriptor_stat = os.fstat(handle.fileno())
            if (
                not stat.S_ISREG(descriptor_stat.st_mode)
                or descriptor_stat.st_uid != 0
                or descriptor_stat.st_mode & 0o022
            ):
                return None
            value = json.load(handle)
            if _stat_stamp(os.fstat(handle.fileno())) != _stat_stamp(descriptor_stat):
                return None
    except (OSError, json.JSONDecodeError, UnicodeError):
        return None
    return (value, descriptor_stat) if isinstance(value, dict) else None


def _discover_local_profiles(
    profiles_root: Path | None,
) -> tuple[
    dict[str, str],
    tuple[tuple[Path, tuple[int, int, int, int], Path, tuple[int, int, int, int]], ...],
]:
    """Return trusted local profile labels and their stat-only cache evidence."""
    labels = dict(TEAM_NAMES)
    evidence: list[
        tuple[Path, tuple[int, int, int, int], Path, tuple[int, int, int, int]]
    ] = []
    if profiles_root is None:
        return labels, ()
    root_stat = _safe_stat(profiles_root)
    if root_stat is None or not stat.S_ISDIR(root_stat.st_mode):
        return labels, ()
    try:
        children = sorted(profiles_root.iterdir(), key=lambda item: item.name)
    except OSError:
        return labels, ()
    for directory in children:
        directory_stat = _safe_stat(directory)
        if (
            SAFE_SLUG.fullmatch(directory.name) is None
            or directory_stat is None
            or not stat.S_ISDIR(directory_stat.st_mode)
        ):
            continue
        config_path = directory / "config.yaml"
        config_stat = _safe_stat(config_path)
        if config_stat is None or not stat.S_ISREG(config_stat.st_mode):
            continue
        evidence.append(
            (directory, _stat_stamp(directory_stat), config_path, _stat_stamp(config_stat))
        )
        if directory.name not in labels:
            labels[directory.name] = "Iris" if directory.name == "iris" else f"Agent · {directory.name}"
    return labels, tuple(evidence)


def _registered_profile(
    registrations_root: Path | None,
    directory: Path,
    slug: str,
    created_at: int,
    known_profiles: dict[str, str],
) -> tuple[str, Path, tuple[int, int, int, int]] | None:
    """Validate one exact V3 registration without scanning the registry."""
    if registrations_root is None:
        return None
    root_stat = _safe_stat(registrations_root)
    if root_stat is None or not stat.S_ISDIR(root_stat.st_mode) or stat.S_IMODE(root_stat.st_mode) != 0o700:
        return None
    path = registrations_root / f"{slug}.json"
    loaded = _read_trusted_json(path)
    if loaded is None:
        return None
    value, value_stat = loaded
    directory_stat = _safe_stat(directory)
    if directory_stat is None or not stat.S_ISDIR(directory_stat.st_mode):
        return None
    if (
        set(value) != {"slug", "created_at", "default_workdir", "profile", "inode", "device"}
        or value.get("slug") != slug
        or type(value.get("created_at")) is not int
        or value["created_at"] != created_at
        or value.get("default_workdir") is not None
        or not isinstance(value.get("profile"), str)
        or value["profile"] not in known_profiles
        or type(value.get("inode")) is not int
        or value["inode"] != directory_stat.st_ino
        or type(value.get("device")) is not int
        or value["device"] != directory_stat.st_dev
    ):
        return None
    return value["profile"], path, _stat_stamp(value_stat)


def _trusted_optional_file(path: Path) -> bool:
    try:
        value = path.lstat()
    except OSError:
        return True
    return _safe_stat(path) is not None and stat.S_ISREG(value.st_mode)


class DiscoveryFeed:
    def __init__(
        self,
        config: DiscoveryConfig,
        *,
        heartbeat_seconds: int = 45,
        cache_seconds: float = 2.0,
    ) -> None:
        self.config = config
        self.heartbeat_seconds = heartbeat_seconds
        self.cache_seconds = min(2.0, max(0.0, cache_seconds))
        self._lock = threading.Lock()
        self._cached_at = 0.0
        self._cached_scope: tuple[tuple[Any, ...], tuple[Any, ...]] | None = None
        self._cached_feed: dict[str, Any] | None = None

    def _unchanged(self) -> bool:
        # Only previously published sources can leak on a cache hit. New boards
        # are discovered at the next refresh (at most two seconds later).
        root = self.config.boards_root
        if not self._cached_scope or _safe_stat(root) is None:
            return False
        board_scope, profile_scope = self._cached_scope
        if self.config.profiles_root is not None:
            profiles_root_stat = _safe_stat(self.config.profiles_root)
            if profiles_root_stat is None or not stat.S_ISDIR(profiles_root_stat.st_mode):
                return False
        if self.config.registrations_root is not None:
            registrations_root_stat = _safe_stat(self.config.registrations_root)
            if (registrations_root_stat is None or not stat.S_ISDIR(registrations_root_stat.st_mode)
                    or stat.S_IMODE(registrations_root_stat.st_mode) != 0o700):
                return False
        for directory, directory_stamp, config_path, stamp in profile_scope:
            directory_stat = _safe_stat(directory)
            if (
                directory_stat is None
                or not stat.S_ISDIR(directory_stat.st_mode)
                or _stat_stamp(directory_stat) != directory_stamp
            ):
                return False
            config_stat = _safe_stat(config_path)
            if config_stat is None or not stat.S_ISREG(config_stat.st_mode) or _stat_stamp(config_stat) != stamp:
                return False
        for directory, stamp, trusted, registration_path, registration_stamp in board_scope:
            if _safe_stat(directory) is None:
                return False
            meta = _safe_stat(directory / "board.json")
            if meta is None or _stat_stamp(meta) != stamp:
                return False
            if not trusted or not self._trusted_files(directory):
                return False
            if registration_path is not None:
                registration_stat = _safe_stat(registration_path)
                if (
                    registration_stat is None
                    or not stat.S_ISREG(registration_stat.st_mode)
                    or _stat_stamp(registration_stat) != registration_stamp
                ):
                    return False
        return True

    @staticmethod
    def _trusted_files(directory: Path) -> bool:
        return all(_trusted_optional_file(directory / name) for name in (
            "kanban.db", "kanban.db-wal", "kanban.db-shm", "kanban.db-journal"
        ))

    def _scope(
        self,
    ) -> tuple[tuple[tuple[Any, ...], tuple[Any, ...]], list[BoardConfig], TeamConfig, dict[str, str]]:
        root = self.config.boards_root
        entries: list[tuple[Any, ...]] = []
        boards: list[BoardConfig] = []
        team_config: TeamConfig = {}
        profile_labels, profile_scope = _discover_local_profiles(self.config.profiles_root)
        root_stat = _safe_stat(root)
        if root_stat is None or not stat.S_ISDIR(root_stat.st_mode):
            return ((), profile_scope), boards, team_config, profile_labels
        try:
            children = sorted(root.iterdir(), key=lambda item: item.name)
        except OSError:
            return ((), profile_scope), boards, team_config, profile_labels
        for directory in children:
            directory_stat = _safe_stat(directory)
            if directory.name.startswith("_") or directory_stat is None or not stat.S_ISDIR(directory_stat.st_mode):
                continue
            meta_path = directory / "board.json"
            meta_stat = _safe_stat(meta_path)
            if meta_stat is None or not stat.S_ISREG(meta_stat.st_mode):
                continue
            meta = _read_json_nofollow(meta_path)
            if meta is None:
                continue
            slug = meta.get("slug")
            name = _safe_public_label(meta.get("name"))
            created_at = meta.get("created_at")
            if slug != directory.name or name is None or type(created_at) is not int:
                continue
            if meta.get("archived") is not False:
                continue
            workdir = meta.get("default_workdir")
            profile = self.config.workdirs.get(workdir) if isinstance(workdir, str) else None
            registration_path: Path | None = None
            registration_stamp: tuple[int, int, int, int] | None = None
            if profile is None:
                pin = self.config.pins.get(slug)
                if pin is not None and pin["created_at"] == created_at and pin["default_workdir"] == workdir:
                    profile = pin["profile"]
                elif workdir is None:
                    registration = _registered_profile(
                        self.config.registrations_root,
                        directory,
                        slug,
                        created_at,
                        profile_labels,
                    )
                    if registration is not None:
                        profile, registration_path, registration_stamp = registration
            if profile is None:
                continue
            override = self.config.boards.get(slug, {})
            owner = override.get("owner") or profile
            db_path = directory / "kanban.db"
            trusted_db = self._trusted_files(directory)
            entries.append(
                (
                    directory,
                    _stat_stamp(meta_stat),
                    trusted_db,
                    registration_path,
                    registration_stamp,
                )
            )
            boards.append(BoardConfig(slug, name, db_path, trusted_db=trusted_db))
            team_config[slug] = {"owner": owner, "cards": override.get("cards", {}), "dynamic": True}
        return (tuple(entries), profile_scope), boards, team_config, profile_labels

    def build(self, *, now: int | None = None) -> dict[str, Any]:
        with self._lock:
            monotonic_now = time.monotonic()
            if (
                self._cached_feed is not None
                and monotonic_now - self._cached_at < self.cache_seconds
                and self._unchanged()
            ):
                return self._cached_feed
            scope, boards, team_config, profile_labels = self._scope()
            result = build_feed(
                boards,
                now=now,
                heartbeat_seconds=self.heartbeat_seconds,
                team_config=team_config,
                profile_labels=profile_labels,
            )
            self._cached_scope = scope
            self._cached_at = time.monotonic()
            self._cached_feed = result
            return result


def resolve_static_path(dist_root: Path, request_path: str) -> Path | None:
    root = dist_root.resolve()
    raw_path = urlsplit(request_path).path
    path = unquote(raw_path)
    if raw_path == "/hermes":
        relative = "index.html"
    elif path.startswith(("/assets/", "/fonts/", "/icons/")) or path in {
        "/favicon.ico", "/apple-touch-icon.png", "/manifest.webmanifest",
    }:
        relative = path.lstrip("/")
    else:
        return None
    if not relative or any(part in {"", ".", ".."} for part in Path(relative).parts):
        return None
    candidate = root.joinpath(relative)
    current = root
    for part in Path(relative).parts:
        current = current / part
        if current.is_symlink():
            return None
    try:
        resolved = candidate.resolve(strict=True)
        resolved.relative_to(root)
    except (OSError, ValueError):
        return None
    return resolved if resolved.is_file() else None


class PilotHandler(BaseHTTPRequestHandler):
    server_version = "HermesKanbanPilot/1"

    def do_GET(self) -> None:  # noqa: N802
        server = self.server
        if not isinstance(server, PilotServer):
            self.send_error(HTTPStatus.INTERNAL_SERVER_ERROR)
            return
        if self.headers.get_all("Host") != [f"127.0.0.1:{server.server_port}"]:
            self.send_error(HTTPStatus.MISDIRECTED_REQUEST)
            return
        path = urlsplit(self.path).path
        if path in {"/", "/hermes/"}:
            self.send_response(HTTPStatus.PERMANENT_REDIRECT)
            self.send_header("Location", "/hermes")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path == "/api/hermes":
            payload = json.dumps(
                server.build_feed(),
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        target = resolve_static_path(server.dist_root, self.path)
        if target is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        body = target.read_bytes()
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED)

    def log_message(self, format: str, *args: object) -> None:
        print(f"[hermes-pilot] {self.address_string()} {format % args}")


class PilotServer(ThreadingHTTPServer):
    def __init__(
        self,
        address: tuple[str, int],
        dist_root: Path,
        boards: list[BoardConfig],
        heartbeat_seconds: int,
        team_config: TeamConfig | None = None,
        discovery_feed: DiscoveryFeed | None = None,
    ) -> None:
        if address[0] != "127.0.0.1":
            raise ValueError("pilot is loopback-only")
        if len({board.id for board in boards}) != len(boards):
            raise ValueError("workspace IDs must be unique")
        super().__init__(address, PilotHandler)
        self.dist_root = dist_root.resolve()
        self.boards = boards
        self.heartbeat_seconds = heartbeat_seconds
        self.team_config = team_config
        self.discovery_feed = discovery_feed

    def build_feed(self) -> dict[str, Any]:
        if self.discovery_feed is not None:
            return self.discovery_feed.build()
        return build_feed(
            self.boards,
            heartbeat_seconds=self.heartbeat_seconds,
            team_config=self.team_config,
        )


def _parse_workspace(value: str) -> BoardConfig:
    try:
        board_id, label, db_path = value.split("=", 2)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("workspace must be ID=LABEL=/absolute/path/kanban.db") from exc
    path = Path(db_path)
    if not board_id or not label or not path.is_absolute():
        raise argparse.ArgumentTypeError("workspace must include non-empty ID, LABEL and absolute DB path")
    return BoardConfig(board_id, label, path)


def configure_instances(boards: list[BoardConfig], specifications: Iterable[str]) -> list[BoardConfig]:
    known = {board.id for board in boards}
    mappings: dict[str, tuple[str, str]] = {}
    for spec in specifications:
        parts = spec.split("=", 2)
        if len(parts) != 3 or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", parts[1]) or not parts[2].strip():
            raise ValueError("workspace instance must be BOARD=INSTANCE_ID=LABEL")
        board_id, instance_id, label = parts
        if board_id not in known:
            raise ValueError(f"unknown workspace: {board_id}")
        if board_id in mappings:
            raise ValueError(f"workspace instance assigned twice: {board_id}")
        mappings[board_id] = instance_id, label.strip()
    result = []
    labels: dict[str, str] = {}
    for board in boards:
        instance_id, label = mappings.get(board.id, (board.instance_id, board.instance_label))
        if labels.setdefault(instance_id, label) != label:
            raise ValueError(f"inconsistent labels for instance: {instance_id}")
        result.append(replace(board, instance_id=instance_id, instance_label=label))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=Path("dist/webview"))
    parser.add_argument("--workspace", action="append", type=_parse_workspace, default=[])
    parser.add_argument("--workspace-instance", action="append", default=[], metavar="BOARD=INSTANCE_ID=LABEL")
    parser.add_argument("--team-config", type=Path, metavar="/absolute/path/team.json")
    parser.add_argument("--discovery-config", type=Path, metavar="/absolute/path/discovery.json")
    parser.add_argument("--host", choices=["127.0.0.1"], default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--heartbeat-seconds", type=int, default=45)
    args = parser.parse_args()
    if not args.dist.is_dir():
        parser.error(f"compiled dist does not exist: {args.dist}")
    try:
        if bool(args.workspace) == bool(args.discovery_config):
            raise ValueError("choose either --workspace or --discovery-config")
        if args.discovery_config and (args.workspace_instance or args.team_config):
            raise ValueError("--workspace-instance and --team-config are static-mode options")
        boards = configure_instances(args.workspace, args.workspace_instance)
        team_config = load_team_config(args.team_config, boards) if args.team_config else None
        discovery_feed = (
            DiscoveryFeed(load_discovery_config(args.discovery_config), heartbeat_seconds=max(1, args.heartbeat_seconds))
            if args.discovery_config
            else None
        )
    except ValueError as exc:
        parser.error(str(exc))
    server = PilotServer(
        (args.host, args.port),
        args.dist,
        boards,
        max(1, args.heartbeat_seconds),
        team_config,
        discovery_feed,
    )
    print(f"Hermes pilot: http://{args.host}:{server.server_port}/hermes")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
