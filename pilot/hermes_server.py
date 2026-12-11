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


def _read_board(config: BoardConfig, now: int, heartbeat_seconds: int) -> dict[str, Any]:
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
            rows = db.execute(
                """
                SELECT t.id, t.title, t.assignee, t.status, t.last_heartbeat_at,
                       r.last_heartbeat_at AS run_heartbeat_at
                FROM tasks AS t
                LEFT JOIN task_runs AS r ON r.id = t.current_run_id
                WHERE t.status IN ('running', 'blocked', 'review', 'in_review')
                ORDER BY t.id DESC
                """
            ).fetchall()
    except (OSError, sqlite3.Error):
        return base

    by_assignee: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        assignee = str(row["assignee"] or "Unassigned").strip() or "Unassigned"
        status = str(row["status"] or "todo")
        heartbeat_values = [row["last_heartbeat_at"], row["run_heartbeat_at"]]
        heartbeat = max((int(value) for value in heartbeat_values if value is not None), default=None)
        task_id = str(row["id"])
        card = {
            "id": task_id,
            "title": str(row["title"]),
            "status": status,
            "heartbeat_state": _heartbeat_state(status, heartbeat, now, heartbeat_seconds),
            "block": blocks.get(task_id, {"kind": "unspecified", "reason": "Unspecified"}) if status == "blocked" else None,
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
    boards: Iterable[BoardConfig], *, now: int | None = None, heartbeat_seconds: int = 45
) -> dict[str, Any]:
    timestamp = int(time.time()) if now is None else int(now)
    return {
        "generated_at": timestamp,
        "refresh_seconds": 10,
        "boards": [_read_board(board, timestamp, heartbeat_seconds) for board in boards],
    }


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
                build_feed(server.boards, heartbeat_seconds=server.heartbeat_seconds),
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
    ) -> None:
        if address[0] != "127.0.0.1":
            raise ValueError("pilot is loopback-only")
        if len({board.id for board in boards}) != len(boards):
            raise ValueError("workspace IDs must be unique")
        super().__init__(address, PilotHandler)
        self.dist_root = dist_root.resolve()
        self.boards = boards
        self.heartbeat_seconds = heartbeat_seconds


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
    parser.add_argument("--host", choices=["127.0.0.1"], default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--heartbeat-seconds", type=int, default=45)
    args = parser.parse_args()
    if not args.dist.is_dir():
        parser.error(f"compiled dist does not exist: {args.dist}")
    try:
        boards = configure_instances(args.workspace, args.workspace_instance)
    except ValueError as exc:
        parser.error(str(exc))
    server = PilotServer((args.host, args.port), args.dist, boards, max(1, args.heartbeat_seconds))
    print(f"Hermes pilot: http://{args.host}:{server.server_port}/hermes")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
