import json
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

from pilot.hermes_server import (
    BoardConfig,
    PilotServer,
    build_feed,
    configure_instances,
    load_team_config,
    resolve_static_path,
)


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

    def test_team_config_requires_the_exact_workspace_list(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            boards = [
                BoardConfig("alpha", "Alpha", root / "alpha.db"),
                BoardConfig("beta", "Beta", root / "beta.db"),
            ]
            config_path = root / "team.json"
            config_path.write_text(
                json.dumps({"boards": {"alpha": {"owner": "sourcing"}, "beta": {"owner": "seo", "cards": {}}}}),
                encoding="utf-8",
            )

            config = load_team_config(config_path, boards)

            self.assertEqual(set(config), {"alpha", "beta"})
            self.assertEqual(config["alpha"]["owner"], "sourcing")
            config_path.write_text(json.dumps({"boards": {"alpha": {"owner": "sourcing"}}}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "exactly match"):
                load_team_config(config_path, boards)
            config_path.write_text(
                json.dumps({"boards": {"alpha": {"owner": "other"}, "beta": {"owner": "seo"}}}),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "owner"):
                load_team_config(config_path, boards)

    def test_team_projection_is_private_targeted_and_keeps_legacy_unchanged(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db_path = root / "kanban.db"
            make_board(db_path)
            db = sqlite3.connect(db_path)
            db.execute("UPDATE tasks SET assignee = 'default' WHERE id = 'task-stale'")
            db.executemany(
                "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?)",
                [
                    ("task-owner", "Owner work", None, "running", 998, None),
                    ("task-ready-evan", "Evan decision", None, "ready", None, None),
                    ("task-followup", "Follow up", "sourcing", "blocked", None, None),
                    ("task-prefix", "Prefixed request", "default", "blocked", None, None),
                    ("task-technical", "Technical block", "default", "blocked", None, None),
                    ("task-raw-evan", "Untargeted Evan block", "default", "blocked", None, None),
                    ("task-generic", "Generic block", "sourcing", "blocked", None, None),
                    ("task-in-review", "Second review", "default", "in_review", None, None),
                ],
            )
            db.executemany(
                "INSERT INTO task_events VALUES (?, ?, ?, ?, ?)",
                [
                    (21, "task-followup", "blocked", json.dumps({"kind": "needs_input", "reason": "raw followup"}), 997),
                    (22, "task-prefix", "blocked", json.dumps({"kind": "needs_input", "reason": "Evan: confirmer"}), 997),
                    (23, "task-technical", "blocked", json.dumps({"kind": "technical", "reason": "/private/secret failed"}), 997),
                    (24, "task-generic", "blocked", json.dumps({"kind": "needs_input", "reason": "raw generic detail"}), 997),
                    (25, "task-raw-evan", "blocked", json.dumps({"kind": "evan", "reason": "raw unapproved detail"}), 997),
                ],
            )
            db.commit()
            db.close()
            board_config = BoardConfig("alpha", "Alpha", db_path)
            config_path = root / "team.json"
            config_path.write_text(
                json.dumps(
                    {
                        "boards": {
                            "alpha": {
                                "owner": "sourcing",
                                "cards": {
                                    "task-ready-evan": {
                                        "status": "ready",
                                        "kind": "evan",
                                        "reason": "Choix de lancement",
                                        "title": "Evan decision",
                                    },
                                    "task-blocked": {
                                        "status": "blocked",
                                        "kind": "evan",
                                        "reason": "Choisir A ou B",
                                        "title": "Needs a decision",
                                    },
                                    "task-followup": {
                                        "status": "blocked",
                                        "kind": "followup",
                                        "reason": "Relance attendue",
                                        "title": "Follow up",
                                    },
                                    "task-generic": {
                                        "status": "ready",
                                        "kind": "evan",
                                        "reason": "Ne doit pas sortir",
                                        "title": "Generic block",
                                    },
                                },
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            team_config = load_team_config(config_path, [board_config])

            legacy = build_feed([board_config], now=1000, heartbeat_seconds=30)
            feed = build_feed([board_config], now=1000, heartbeat_seconds=30, team_config=team_config)

            self.assertNotIn("team", legacy)
            self.assertTrue(feed["team"])
            board = feed["boards"][0]
            self.assertTrue(all(agent["cards"] for agent in board["agents"]))
            self.assertEqual({agent["assignee"] for agent in board["agents"]}, {"Pingouin", "Ruel", "Salomon"})
            self.assertNotIn("reviewer", {agent["assignee"] for agent in board["agents"]})
            cards = {card["id"]: card for agent in board["agents"] for card in agent["cards"]}
            self.assertNotIn("task-todo", cards)
            self.assertNotIn("task-done", cards)
            self.assertNotIn("task-ready", cards)
            self.assertEqual(cards["task-owner"]["status"], "running")
            self.assertEqual(cards["task-ready-evan"]["status"], "blocked")
            self.assertEqual(cards["task-ready-evan"]["block"], {"kind": "evan", "reason": "Choix de lancement"})
            self.assertEqual(cards["task-blocked"]["block"], {"kind": "evan", "reason": "Choisir A ou B"})
            self.assertEqual(cards["task-followup"]["block"], {"kind": "followup", "reason": "Relance attendue"})
            self.assertEqual(cards["task-prefix"]["block"], {"kind": "evan", "reason": "Evan: confirmer"})
            self.assertNotEqual(cards["task-technical"]["block"]["kind"], "evan")
            self.assertNotIn("secret", cards["task-technical"]["block"]["reason"])
            self.assertNotEqual(cards["task-raw-evan"]["block"]["kind"], "evan")
            self.assertNotIn("unapproved", cards["task-raw-evan"]["block"]["reason"])
            self.assertNotEqual(cards["task-generic"]["block"]["kind"], "evan")
            self.assertNotIn("raw generic", cards["task-generic"]["block"]["reason"])
            self.assertEqual(cards["task-stale"]["heartbeat_state"], "stale")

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
