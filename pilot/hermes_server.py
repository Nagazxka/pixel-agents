#!/usr/bin/env python3
"""Loopback-only, read-only Hermes Kanban pilot server."""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import re
import sqlite3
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
TeamConfig = dict[str, dict[str, Any]]


@dataclass(frozen=True)
class BoardConfig:
    id: str
    label: str
    db_path: Path
    instance_id: str = "local"
    instance_label: str = "Hermes local"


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


def _blocked_events(db: sqlite3.Connection) -> dict[str, dict[str, str]]:
    rows = db.execute(
        """
        SELECT task_id, payload
        FROM task_events
        WHERE kind = 'blocked'
        ORDER BY id DESC
        """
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


def _team_override(
    task_id: str, title: str, status: str, cards: dict[str, dict[str, str]]
) -> dict[str, str] | None:
    override = cards.get(task_id)
    if override is None or override["status"] != status or override["title"] != title:
        return None
    return override


def _team_block(
    task_id: str,
    title: str,
    status: str,
    blocks: dict[str, dict[str, str]],
    cards: dict[str, dict[str, str]],
) -> dict[str, str] | None:
    override = _team_override(task_id, title, status, cards)
    if override is not None:
        return {"kind": override["kind"], "reason": override["reason"]}
    if status != "blocked":
        return None
    block = blocks.get(task_id, {"kind": "unspecified", "reason": "Unspecified"})
    if block["kind"] == "needs_input" and block["reason"].startswith(("Evan :", "Evan:")):
        return {"kind": "evan", "reason": block["reason"]}
    kind = "needs_input" if block["kind"] == "evan" else block["kind"]
    return {"kind": kind, "reason": "Blocage en cours"}


def _read_board(
    config: BoardConfig,
    now: int,
    heartbeat_seconds: int,
    team_board: dict[str, Any] | None = None,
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
    try:
        with closing(sqlite3.connect(config.db_path.as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only = ON")
            blocks = _blocked_events(db)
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
    except (OSError, sqlite3.Error):
        return base

    by_assignee: dict[str, list[dict[str, Any]]] = {}
    team_cards = team_board["cards"] if team_board else {}
    for row in rows:
        raw_assignee = str(row["assignee"] or "").strip()
        status = str(row["status"] or "todo")
        task_id = str(row["id"])
        title = str(row["title"])
        if team_board:
            profile = raw_assignee or team_board["owner"]
            if profile not in TEAM_NAMES:
                continue
            override = _team_override(task_id, title, status, team_cards)
            if status == "ready" and (override is None or override["kind"] != "evan"):
                continue
            assignee = TEAM_NAMES[profile]
            output_status = "blocked" if status == "ready" else status
            block = _team_block(task_id, title, status, blocks, team_cards)
        else:
            profile = raw_assignee or "Unassigned"
            assignee = profile
            output_status = status
            block = blocks.get(task_id, {"kind": "unspecified", "reason": "Unspecified"}) if status == "blocked" else None
        heartbeat_values = [row["last_heartbeat_at"], row["run_heartbeat_at"]]
        heartbeat = max((int(value) for value in heartbeat_values if value is not None), default=None)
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
    return {**base, "source_state": "ok", "message": None, "agents": agents}


def build_feed(
    boards: Iterable[BoardConfig],
    *,
    now: int | None = None,
    heartbeat_seconds: int = 45,
    team_config: TeamConfig | None = None,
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
            )
            for board in board_list
        ],
    }
    if team_config is not None:
        feed["team"] = True
    return feed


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
                build_feed(
                    server.boards,
                    heartbeat_seconds=server.heartbeat_seconds,
                    team_config=server.team_config,
                ),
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
    parser.add_argument("--workspace", action="append", type=_parse_workspace, required=True)
    parser.add_argument("--workspace-instance", action="append", default=[], metavar="BOARD=INSTANCE_ID=LABEL")
    parser.add_argument("--team-config", type=Path, metavar="/absolute/path/team.json")
    parser.add_argument("--host", choices=["127.0.0.1"], default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--heartbeat-seconds", type=int, default=45)
    args = parser.parse_args()
    if not args.dist.is_dir():
        parser.error(f"compiled dist does not exist: {args.dist}")
    try:
        boards = configure_instances(args.workspace, args.workspace_instance)
        team_config = load_team_config(args.team_config, boards) if args.team_config else None
    except ValueError as exc:
        parser.error(str(exc))
    server = PilotServer(
        (args.host, args.port),
        args.dist,
        boards,
        max(1, args.heartbeat_seconds),
        team_config,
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
