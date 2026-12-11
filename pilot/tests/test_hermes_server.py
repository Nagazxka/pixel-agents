import json
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

from pilot.hermes_server import BoardConfig, PilotServer, build_feed, configure_instances, resolve_static_path


def make_board(path: Path) -> None:
    db = sqlite3.connect(path)
    db.executescript(
        """
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          assignee TEXT,
          status TEXT NOT NULL,
          last_heartbeat_at INTEGER,
          current_run_id INTEGER
        );
        CREATE TABLE task_runs (id INTEGER PRIMARY KEY, last_heartbeat_at INTEGER);
        CREATE TABLE task_events (
          id INTEGER PRIMARY KEY,
          task_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          payload TEXT,
          created_at INTEGER
        );
        """
    )
    db.executemany(
        "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?)",
        [
            ("task-live", "Live work", "seo", "running", 990, 11),
            ("task-blocked", "Needs a decision", "seo", "blocked", 980, None),
            ("task-review", "Check output", "reviewer", "review", None, None),
            ("task-todo", "Backlog", None, "todo", None, None),
            ("task-ready", "Queued", "queued", "ready", None, None),
            ("task-stale", "Old work", "stale", "running", 800, None),
            ("task-done", "Finished", "seo", "done", 970, None),
        ],
    )
    db.execute("INSERT INTO task_runs VALUES (?, ?)", (11, 995))
    db.execute(
        "INSERT INTO task_events VALUES (?, ?, ?, ?, ?)",
        (20, "task-blocked", "blocked", json.dumps({"kind": "needs_input", "reason": "Choose A or B"}), 996),
    )
    db.commit()
    db.close()


class FeedTests(unittest.TestCase):
    def test_explicit_instance_namespaces_keep_homonyms_separate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            a, b = Path(tmp) / "a.db", Path(tmp) / "b.db"
            make_board(a)
            make_board(b)
            boards = [BoardConfig("alpha", "Alpha", a), BoardConfig("beta", "Beta", b)]
            def identity(configs):
                return [(board["instance_id"], board["instance_label"], next(agent["avatar_id"] for agent in board["agents"] if agent["assignee"] == "seo")) for board in build_feed(configs, now=1000)["boards"]]
            legacy = identity(boards)
            self.assertEqual(legacy[0], legacy[1])
            explicit = identity(configure_instances(boards, ["beta=remote-2=Instance B"]))
            self.assertEqual(explicit[0], legacy[0])
            self.assertEqual(explicit[1][:2], ("remote-2", "Instance B"))
            self.assertNotEqual(explicit[1][2], explicit[0][2])
            with self.assertRaisesRegex(ValueError, "unknown workspace"):
                configure_instances(boards, ["other=remote-2=Instance B"])

    def test_preview_rejects_non_local_host_and_alternate_entry(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "index.html").write_text("office", encoding="utf-8")
            (root / "assets").mkdir()
            (root / "assets" / "app.js").write_text("app", encoding="utf-8")
            board = BoardConfig("alpha", "Alpha", root / "kanban.db")
            with PilotServer(("127.0.0.1", 0), root, [board], 45) as server:
                thread = threading.Thread(target=server.serve_forever)
                thread.start()
                conn = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                try:
                    def get(path: str, host: str | None = None) -> int:
                        conn.request("GET", path, headers={"Host": host} if host else {})
                        response = conn.getresponse()
                        response.read()
                        return response.status

                    self.assertEqual(get("/api/hermes", f"external.invalid:{server.server_port}"), 421)
                    self.assertEqual(get("/api/hermes"), 200)
                    self.assertEqual(get("/hermes"), 200)
                    self.assertEqual(get("/index.html"), 404)
                    self.assertEqual(get("/%69ndex.html"), 404)
                    self.assertEqual(get("/h%65rmes"), 404)
                    self.assertEqual(get("/assets/app.js"), 200)
                finally:
                    conn.close()
                    server.shutdown()
                    thread.join()

    def test_duplicate_board_ids_are_rejected(self) -> None:
        board = BoardConfig("alpha", "Alpha", Path("/kanban.db"))
        with self.assertRaisesRegex(ValueError, "unique"):
            with PilotServer(("127.0.0.1", 0), Path("."), [board, board], 45):
                pass

    def test_ready_is_not_human_review(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "kanban.db"
            make_board(path)
            board = build_feed([BoardConfig("alpha", "Alpha", path)], now=1000)["boards"][0]
            self.assertNotIn("queued", [agent["assignee"] for agent in board["agents"]])

    def test_feed_keeps_blocked_card_visible_alongside_live_work(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "kanban.db"
            make_board(db_path)

            feed = build_feed([BoardConfig("alpha", "Alpha", db_path)], now=1000, heartbeat_seconds=30)

            self.assertEqual(feed["refresh_seconds"], 10)
            board = feed["boards"][0]
            self.assertEqual(board["source_state"], "ok")
            seo = next(agent for agent in board["agents"] if agent["assignee"] == "seo")
            self.assertEqual(seo["visual_status"], "blocked")
            self.assertTrue(seo["running_proven"])
            self.assertEqual([card["title"] for card in seo["cards"]], ["Needs a decision", "Live work"])
            self.assertEqual(seo["cards"][0]["block"], {"kind": "needs_input", "reason": "Choose A or B"})
            self.assertNotIn("Finished", [card["title"] for card in seo["cards"]])

    def test_running_requires_a_fresh_heartbeat(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "kanban.db"
            make_board(db_path)

            board = build_feed([BoardConfig("alpha", "Alpha", db_path)], now=1000, heartbeat_seconds=30)["boards"][0]
            stale = next(agent for agent in board["agents"] if agent["assignee"] == "stale")

            self.assertEqual(stale["visual_status"], "running-stale")
            self.assertFalse(stale["running_proven"])
            self.assertEqual(stale["cards"][0]["heartbeat_state"], "stale")

    def test_missing_board_is_unavailable_not_empty(self) -> None:
        board = build_feed(
            [BoardConfig("missing", "Missing", Path("/definitely/not/here.db"))],
            now=1000,
            heartbeat_seconds=30,
        )["boards"][0]

        self.assertEqual(board["source_state"], "unavailable")
        self.assertEqual(board["agents"], [])
        self.assertIn("unavailable", board["message"].lower())

    def test_static_paths_stay_inside_dist_and_reject_symlinks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "dist"
            root.mkdir()
            (root / "index.html").write_text("ok", encoding="utf-8")
            outside = Path(tmp) / "secret.txt"
            outside.write_text("secret", encoding="utf-8")
            (root / "leak").symlink_to(outside)

            self.assertEqual(resolve_static_path(root, "/hermes"), root / "index.html")
            self.assertIsNone(resolve_static_path(root, "/../secret.txt"))
            self.assertIsNone(resolve_static_path(root, "/leak"))


if __name__ == "__main__":
    unittest.main()
