import json
import sqlite3
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pilot.hermes_server as hermes_server

from pilot.hermes_server import (
    BoardConfig,
    DiscoveryFeed,
    PilotServer,
    build_feed,
    configure_instances,
    load_discovery_config,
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


def make_discovered_board(
    root: Path,
    slug: str,
    *,
    name: str | None = None,
    workdir: str | None = "/work/pro",
    created_at: int = 100,
    archived: bool = False,
    with_db: bool = True,
) -> Path:
    board_dir = root / slug
    board_dir.mkdir()
    (board_dir / "board.json").write_text(
        json.dumps(
            {
                "slug": slug,
                "name": name or slug.replace("-", " ").title(),
                "default_workdir": workdir,
                "created_at": created_at,
                "archived": archived,
            }
        ),
        encoding="utf-8",
    )
    if with_db:
        make_board(board_dir / "kanban.db")
    return board_dir


def make_profile(root: Path, slug: str) -> Path:
    directory = root / slug
    directory.mkdir()
    (directory / "config.yaml").write_text("untrusted: contents\n", encoding="utf-8")
    return directory


def write_registration(root: Path, board_dir: Path, slug: str, created_at: int, profile: str) -> Path:
    board_stat = board_dir.stat()
    path = root / f"{slug}.json"
    path.write_text(
        json.dumps(
            {
                "slug": slug,
                "created_at": created_at,
                "default_workdir": None,
                "profile": profile,
                "inode": board_stat.st_ino,
                "device": board_stat.st_dev,
            }
        ),
        encoding="utf-8",
    )
    return path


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


class DiscoveryFeedTests(unittest.TestCase):
    def make_config(self, root: Path, **extra: object) -> Path:
        value: dict[str, object] = {
            "boards_root": str(root),
            "workdirs": {"/work/pro": "sourcing"},
            "pins": {},
            "boards": {},
        }
        value.update(extra)
        path = root.parent / "discovery.json"
        path.write_text(json.dumps(value), encoding="utf-8")
        return path

    def test_discovery_config_accepts_optional_safe_roots_and_rejects_unsafe_roots(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            boards = parent / "boards"
            profiles = parent / "profiles"
            registrations = parent / "registrations"
            boards.mkdir()
            profiles.mkdir()
            registrations.mkdir(mode=0o700)

            legacy = load_discovery_config(self.make_config(boards))
            self.assertIsNone(legacy.profiles_root)
            self.assertIsNone(legacy.registrations_root)

            config = load_discovery_config(
                self.make_config(
                    boards,
                    profiles_root=str(profiles),
                    registrations_root=str(registrations),
                )
            )
            self.assertEqual(config.profiles_root, profiles)
            self.assertEqual(config.registrations_root, registrations)
            for mode in (0o755, 0o710):
                registrations.chmod(mode)
                with self.assertRaisesRegex(ValueError, "registrations_root"):
                    load_discovery_config(self.make_config(boards, registrations_root=str(registrations)))
            registrations.chmod(0o700)

            profiles.chmod(0o777)
            with self.assertRaisesRegex(ValueError, "profiles_root"):
                load_discovery_config(
                    self.make_config(
                        boards,
                        profiles_root=str(profiles),
                        registrations_root=str(registrations),
                    )
                )

    def test_invalid_registration_is_rejected_before_database_access(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            boards = parent / "boards"
            profiles = parent / "profiles"
            registrations = parent / "registrations"
            boards.mkdir()
            profiles.mkdir()
            registrations.mkdir(mode=0o700)
            make_profile(profiles, "iris")
            board_dir = make_discovered_board(boards, "private", workdir=None)
            path = write_registration(registrations, board_dir, "private", 100, "iris")
            value = json.loads(path.read_text(encoding="utf-8"))
            value["unexpected"] = True
            path.write_text(json.dumps(value), encoding="utf-8")
            feed = DiscoveryFeed(
                load_discovery_config(
                    self.make_config(
                        boards,
                        profiles_root=str(profiles),
                        registrations_root=str(registrations),
                    )
                ),
                cache_seconds=0,
            )

            with patch("pilot.hermes_server.sqlite3.connect") as connect:
                self.assertEqual(feed.build(now=1000)["boards"], [])
                connect.assert_not_called()

            path.unlink()
            target = parent / "registration.json"
            write_registration(parent, board_dir, "private", 100, "iris").rename(target)
            path.symlink_to(target)
            with patch("pilot.hermes_server.sqlite3.connect") as connect:
                self.assertEqual(feed.build(now=1000)["boards"], [])
                connect.assert_not_called()

    def test_registered_null_workdir_uses_only_real_profiles_and_preserves_owner_assignee(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            boards = parent / "boards"
            profiles = parent / "profiles"
            registrations = parent / "registrations"
            boards.mkdir()
            profiles.mkdir()
            registrations.mkdir(mode=0o700)
            make_profile(profiles, "iris")
            make_profile(profiles, "ruel")
            make_profile(profiles, "future-agent")
            fake = make_profile(profiles, "fake-name")
            (fake / "config.yaml").chmod(0o666)
            board_dir = make_discovered_board(boards, "alpha", workdir=None)
            unregistered = make_discovered_board(boards, "private", workdir=None)
            write_registration(registrations, board_dir, "alpha", 100, "iris")
            db = sqlite3.connect(board_dir / "kanban.db")
            db.executemany(
                "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?)",
                [
                    ("owner", "Owner work", None, "running", 999, None),
                    ("iris", "Iris work", "iris", "running", 999, None),
                    ("future", "Future work", "future-agent", "running", 999, None),
                    ("collision", "Alias collision", "ruel", "running", 999, None),
                    ("false-iris", "False Iris", "Iris", "running", 999, None),
                    ("fake", "Fake profile", "fake-name", "running", 999, None),
                    ("private", "Private assignee", "secret-person", "running", 999, None),
                ],
            )
            db.commit()
            db.close()
            config = load_discovery_config(
                self.make_config(
                    boards,
                    profiles_root=str(profiles),
                    registrations_root=str(registrations),
                )
            )

            result = DiscoveryFeed(config, cache_seconds=0).build(now=1000)
            self.assertEqual([board["id"] for board in result["boards"]], ["alpha"])
            board = result["boards"][0]
            names = {agent["assignee"] for agent in board["agents"]}
            self.assertIn("Iris", names)
            self.assertIn("Agent · future-agent", names)
            self.assertIn("Agent · ruel", names)
            self.assertIn("Ruel", names)
            self.assertNotIn("False Iris", json.dumps(board))
            self.assertNotIn("fake-name", json.dumps(board))
            self.assertNotIn("secret-person", json.dumps(board))
            self.assertEqual(board["message"], "Some cards are unavailable because their assignee is not configured")
            iris_cards = {
                card["id"]
                for agent in board["agents"]
                if agent["assignee"] == "Iris"
                for card in agent["cards"]
            }
            self.assertEqual(iris_cards, {"owner", "iris"})
            self.assertTrue(unregistered.exists())

    def test_registration_and_profile_lifecycle_revoke_cached_scope_before_return(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            boards = parent / "boards"
            profiles = parent / "profiles"
            registrations = parent / "registrations"
            boards.mkdir()
            profiles.mkdir()
            registrations.mkdir(mode=0o700)
            iris = make_profile(profiles, "iris")
            make_profile(profiles, "future-agent")
            board_dir = make_discovered_board(boards, "alpha", workdir=None)
            db = sqlite3.connect(board_dir / "kanban.db")
            db.execute("UPDATE tasks SET assignee = NULL WHERE id = 'task-live'")
            db.commit()
            db.close()
            registration = write_registration(registrations, board_dir, "alpha", 100, "iris")
            config = load_discovery_config(
                self.make_config(
                    boards,
                    profiles_root=str(profiles),
                    registrations_root=str(registrations),
                )
            )
            feed = DiscoveryFeed(config, cache_seconds=2)

            first = feed.build(now=1000)
            self.assertIn("Iris", {agent["assignee"] for agent in first["boards"][0]["agents"]})

            registrations.chmod(0o710)
            self.assertEqual(feed.build(now=1000)["boards"], [])
            registrations.chmod(0o777)
            self.assertEqual(feed.build(now=1000)["boards"], [])
            registrations.chmod(0o700)
            feed = DiscoveryFeed(config, cache_seconds=2)
            self.assertIn("Iris", {agent["assignee"] for agent in feed.build(now=1000)["boards"][0]["agents"]})

            write_registration(registrations, board_dir, "alpha", 100, "future-agent")
            transferred = feed.build(now=1000)
            self.assertIn("Agent · future-agent", {agent["assignee"] for agent in transferred["boards"][0]["agents"]})

            (profiles / "future-agent" / "config.yaml").unlink()
            self.assertEqual(feed.build(now=1000)["boards"], [])

            make_profile_path = profiles / "future-agent" / "config.yaml"
            make_profile_path.write_text("restored: true\n", encoding="utf-8")
            write_registration(registrations, board_dir, "alpha", 100, "seo")
            feed = DiscoveryFeed(config, cache_seconds=2)
            restored = feed.build(now=1000)
            self.assertIn("Ruel", {agent["assignee"] for agent in restored["boards"][0]["agents"]})

            registration.unlink()
            self.assertEqual(feed.build(now=1000)["boards"], [])

            write_registration(registrations, board_dir, "alpha", 100, "iris")
            feed = DiscoveryFeed(config, cache_seconds=2)
            self.assertEqual([board["id"] for board in feed.build(now=1000)["boards"]], ["alpha"])
            old_inode = board_dir.stat().st_ino
            board_dir.rename(boards / "alpha-retired")
            replacement = make_discovered_board(boards, "alpha", workdir=None)
            self.assertNotEqual(replacement.stat().st_ino, old_inode)
            self.assertEqual(feed.build(now=1000)["boards"], [])

    def test_dynamic_profile_disappearance_hides_assignee_without_hiding_registered_board(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            boards = parent / "boards"
            profiles = parent / "profiles"
            registrations = parent / "registrations"
            boards.mkdir()
            profiles.mkdir()
            registrations.mkdir(mode=0o700)
            iris = make_profile(profiles, "iris")
            board_dir = make_discovered_board(boards, "alpha", workdir=None)
            write_registration(registrations, board_dir, "alpha", 100, "seo")
            db = sqlite3.connect(board_dir / "kanban.db")
            db.execute("UPDATE tasks SET assignee = 'iris' WHERE id = 'task-live'")
            db.commit()
            db.close()
            feed = DiscoveryFeed(
                load_discovery_config(
                    self.make_config(
                        boards,
                        profiles_root=str(profiles),
                        registrations_root=str(registrations),
                    )
                )
            )

            visible = feed.build(now=1000)["boards"][0]
            self.assertIn("Iris", {agent["assignee"] for agent in visible["agents"]})
            iris.chmod(0o777)
            unsafe = feed.build(now=1000)["boards"][0]
            self.assertNotIn("Iris", {agent["assignee"] for agent in unsafe["agents"]})
            iris.chmod(0o700)
            feed = DiscoveryFeed(feed.config)
            self.assertIn("Iris", {agent["assignee"] for agent in feed.build(now=1000)["boards"][0]["agents"]})
            (iris / "config.yaml").unlink()
            revoked = feed.build(now=1000)["boards"][0]
            self.assertNotIn("Iris", {agent["assignee"] for agent in revoked["agents"]})
            self.assertNotIn("iris", json.dumps(revoked))
            self.assertEqual(revoked["message"], "Some cards are unavailable because their assignee is not configured")

    def test_discovers_active_direct_children_and_tracks_lifecycle(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            root = parent / "boards"
            root.mkdir()
            config = load_discovery_config(
                self.make_config(root, workdirs={"/work/pro": "sourcing", "/work/seo": "seo"})
            )
            feed = DiscoveryFeed(config, heartbeat_seconds=30, cache_seconds=0)

            self.assertEqual(feed.build(now=1000)["boards"], [])
            board_dir = make_discovered_board(root, "alpha", name="Alpha")
            first = feed.build(now=1000)["boards"]
            self.assertEqual([board["id"] for board in first], ["alpha"])
            self.assertEqual(first[0]["label"], "Alpha")

            meta_path = board_dir / "board.json"
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            meta["name"] = "Alpha renamed"
            meta_path.write_text(json.dumps(meta), encoding="utf-8")
            self.assertEqual(feed.build(now=1000)["boards"][0]["label"], "Alpha renamed")

            db = sqlite3.connect(board_dir / "kanban.db")
            db.execute("UPDATE tasks SET assignee = NULL WHERE id = 'task-live'")
            db.commit()
            meta["default_workdir"] = "/work/seo"
            meta_path.write_text(json.dumps(meta), encoding="utf-8")
            owner_changed = feed.build(now=1000)["boards"][0]
            self.assertIn("Ruel", {agent["assignee"] for agent in owner_changed["agents"]})
            db.execute("UPDATE tasks SET assignee = 'default' WHERE id = 'task-live'")
            db.commit()
            assigned = feed.build(now=1000)["boards"][0]
            self.assertIn("Salomon", {agent["assignee"] for agent in assigned["agents"]})
            db.execute("UPDATE tasks SET status = 'done' WHERE id = 'task-live'")
            db.commit()
            cards = [card["id"] for agent in feed.build(now=1000)["boards"][0]["agents"] for card in agent["cards"]]
            self.assertNotIn("task-live", cards)
            db.execute("UPDATE tasks SET status = 'running' WHERE id = 'task-live'")
            db.commit()
            db.close()
            reopened = [card["id"] for agent in feed.build(now=1000)["boards"][0]["agents"] for card in agent["cards"]]
            self.assertIn("task-live", reopened)

            meta["archived"] = True
            meta_path.write_text(json.dumps(meta), encoding="utf-8")
            self.assertEqual(feed.build(now=1000)["boards"], [])
            meta["archived"] = False
            meta_path.write_text(json.dumps(meta), encoding="utf-8")
            self.assertEqual([board["id"] for board in feed.build(now=1000)["boards"]], ["alpha"])

    def test_authorizes_exact_workdirs_or_exact_legacy_pins_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            root = parent / "boards"
            root.mkdir()
            make_discovered_board(root, "professional")
            make_discovered_board(root, "lookalike", workdir="/work/pro/subdir")
            make_discovered_board(root, "personal", workdir="/home/private")
            make_discovered_board(root, "legacy", workdir=None, created_at=123)
            make_discovered_board(root, "wrong-generation", workdir=None, created_at=124)
            make_discovered_board(root, "changed-path", workdir="/old/path", created_at=125)
            config = load_discovery_config(
                self.make_config(
                    root,
                    pins={
                        "legacy": {"created_at": 123, "default_workdir": None, "profile": "seo"},
                        "wrong-generation": {"created_at": 999, "default_workdir": None, "profile": "default"},
                        "changed-path": {"created_at": 125, "default_workdir": None, "profile": "default"},
                    },
                )
            )

            boards = DiscoveryFeed(config, cache_seconds=0).build(now=1000)["boards"]

            self.assertEqual({board["id"] for board in boards}, {"professional", "legacy"})
            legacy = next(board for board in boards if board["id"] == "legacy")
            self.assertIn("Ruel", {agent["assignee"] for agent in legacy["agents"]})

    def test_refuses_symlinked_scope_components_and_isolates_missing_database(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            root = parent / "boards"
            root.mkdir()
            make_discovered_board(root, "healthy")
            make_discovered_board(root, "missing", with_db=False)
            make_discovered_board(root, "archived-without-db", archived=True, with_db=False)
            target = make_discovered_board(root, "target")
            (root / "linked-dir").symlink_to(target, target_is_directory=True)
            linked_meta = make_discovered_board(root, "linked-meta")
            (linked_meta / "board.json").unlink()
            (linked_meta / "board.json").symlink_to(target / "board.json")
            linked_db = make_discovered_board(root, "linked-db")
            (linked_db / "kanban.db").unlink()
            (linked_db / "kanban.db").symlink_to(target / "kanban.db")
            config = load_discovery_config(self.make_config(root))

            boards = DiscoveryFeed(config, cache_seconds=0).build(now=1000)["boards"]
            by_id = {board["id"]: board for board in boards}

            self.assertEqual(by_id["healthy"]["source_state"], "ok")
            self.assertEqual(by_id["missing"]["source_state"], "unavailable")
            self.assertEqual(by_id["linked-db"]["source_state"], "unavailable")
            self.assertNotIn("linked-dir", by_id)
            self.assertNotIn("linked-meta", by_id)
            self.assertNotIn("archived-without-db", by_id)

    def test_dynamic_gate_classification_is_explicit_and_does_not_reassign_unknown_profiles(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            root = parent / "boards"
            root.mkdir()
            board_dir = make_discovered_board(root, "alpha")
            db = sqlite3.connect(board_dir / "kanban.db")
            db.executemany(
                "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?)",
                [
                    ("ready-gate", "GATE EVAN : valider la version", None, "ready", None, None),
                    ("ready-plain", "Simple file", None, "ready", None, None),
                    ("title-gate", "K3 — Gate Evan : choisir ou combiner les wireframes", None, "blocked", None, None),
                    ("reason-gate", "Choix de version", "seo", "blocked", None, None),
                    ("incident", "GATE EVAN : build failed", "default", "blocked", None, None),
                    ("generic-need", "Choix interne", "default", "blocked", None, None),
                    ("unknown", "Unknown profile", "stranger", "running", 999, None),
                ],
            )
            db.executemany(
                "INSERT INTO task_events VALUES (?, ?, ?, ?, ?)",
                [
                    (31, "title-gate", "blocked", json.dumps({"kind": "needs_input", "reason": "Choix requis"}), 998),
                    (32, "reason-gate", "blocked", json.dumps({"kind": "needs_input", "reason": "Evan : choisir V2"}), 998),
                    (33, "incident", "blocked", json.dumps({"kind": "technical", "reason": "Evan : inspect /private/error.log"}), 998),
                    (34, "task-blocked", "blocked", json.dumps({"kind": "needs_input", "reason": "Evan : choisir A ou B ?"}), 999),
                    (35, "generic-need", "blocked", json.dumps({"kind": "needs_input", "reason": "Choisir la stratégie secrète"}), 999),
                ],
            )
            db.commit()
            db.close()
            config = load_discovery_config(
                self.make_config(
                    root,
                    boards={
                        "alpha": {
                            "cards": {
                                "task-blocked": {
                                    "status": "blocked",
                                    "kind": "followup",
                                    "reason": "Ancienne gate Stralia à confirmer",
                                    "title": "Needs a decision",
                                },
                                "title-gate": {
                                    "status": "blocked",
                                    "kind": "followup",
                                    "reason": "Ancienne relance de maquette",
                                    "title": "K3 — Gate Evan : choisir ou combiner les wireframes",
                                },
                            }
                        }
                    },
                )
            )

            feed = DiscoveryFeed(config, cache_seconds=0)
            board = feed.build(now=1000)["boards"][0]
            cards = {card["id"]: card for agent in board["agents"] for card in agent["cards"]}

            self.assertEqual(cards["ready-gate"]["status"], "blocked")
            self.assertEqual(cards["ready-gate"]["block"], {"kind": "evan", "reason": "GATE EVAN : valider la version"})
            self.assertNotIn("ready-plain", cards)
            self.assertEqual(cards["title-gate"]["block"], {"kind": "evan", "reason": "K3 — Gate Evan : choisir ou combiner les wireframes"})
            self.assertEqual(cards["reason-gate"]["block"], {"kind": "evan", "reason": "Evan : choisir V2"})
            self.assertEqual(cards["incident"]["block"], {"kind": "incident", "reason": "Incident en cours"})
            self.assertEqual(cards["generic-need"]["block"], {"kind": "needs_input", "reason": "Blocage en cours"})
            self.assertEqual(cards["task-blocked"]["block"], {"kind": "evan", "reason": "Evan : choisir A ou B ?"})
            self.assertNotIn("unknown", cards)
            self.assertNotIn("error.log", json.dumps(board))
            self.assertNotIn("stratégie secrète", json.dumps(board))
            self.assertEqual(board["message"], "Some cards are unavailable because their assignee is not configured")

            db = sqlite3.connect(board_dir / "kanban.db")
            db.execute("UPDATE tasks SET status = 'done' WHERE id = 'task-blocked'")
            db.commit()
            db.close()
            resolved = {
                card["id"]
                for agent in feed.build(now=1000)["boards"][0]["agents"]
                for card in agent["cards"]
            }
            self.assertNotIn("task-blocked", resolved)

    def test_explicit_gate_variants(self) -> None:
        from pilot.hermes_server import _explicit_evan
        for label in ('GATE EVAN PHASE 0 — Socle', 'Gate Evan — arbitrage', 'GATE EVAN', 'K3 — Gate Evan : choix'):
            self.assertTrue(_explicit_evan(label), label)
        for label in ('Écrire à Evan', 'Evans', 'GATE EVANESQUE', 'Voir avis Evan'):
            self.assertFalse(_explicit_evan(label), label)

    def test_cache_coalesces_concurrent_builds_and_invalidates_on_scope_change(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            root = parent / "boards"
            root.mkdir()
            board_dir = make_discovered_board(root, "alpha", name="Alpha")
            feed = DiscoveryFeed(load_discovery_config(self.make_config(root)))
            original = hermes_server.build_feed
            calls = 0
            calls_lock = threading.Lock()

            def counted(*args: Any, **kwargs: Any) -> dict[str, Any]:
                nonlocal calls
                with calls_lock:
                    calls += 1
                time.sleep(0.03)
                return original(*args, **kwargs)

            results: list[dict[str, object]] = []
            with patch("pilot.hermes_server.build_feed", side_effect=counted):
                threads = [threading.Thread(target=lambda: results.append(feed.build(now=1000))) for _ in range(8)]
                for thread in threads:
                    thread.start()
                for thread in threads:
                    thread.join()
                self.assertEqual(calls, 1)
                self.assertEqual(len(results), 8)
                with patch("pilot.hermes_server._read_json_nofollow", wraps=hermes_server._read_json_nofollow) as read:
                    feed.build(now=1000)
                    read.assert_not_called()

                meta_path = board_dir / "board.json"
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                meta["name"] = "Renamed immediately"
                meta_path.write_text(json.dumps(meta), encoding="utf-8")
                changed = feed.build(now=1000)
                self.assertEqual(calls, 2)
                self.assertEqual(changed["boards"][0]["label"], "Renamed immediately")

    def test_bad_heartbeat_only_disables_its_board(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boards"
            root.mkdir()
            make_discovered_board(root, "healthy")
            broken = make_discovered_board(root, "broken")
            db = sqlite3.connect(broken / "kanban.db")
            db.execute("UPDATE tasks SET last_heartbeat_at='not-an-integer', assignee='seo'")
            db.commit()
            db.close()
            feed = DiscoveryFeed(load_discovery_config(self.make_config(root))).build(now=1000)
            sources = {board["id"]: board for board in feed["boards"]}
            self.assertEqual(sources["healthy"]["source_state"], "ok")
            self.assertEqual(sources["broken"]["source_state"], "unavailable")
            self.assertEqual(sources["broken"]["agents"], [])

    def test_locked_board_times_out_without_hiding_healthy_board(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            root = parent / "boards"
            root.mkdir()
            make_discovered_board(root, "healthy")
            locked_dir = make_discovered_board(root, "locked")
            lock_db = sqlite3.connect(locked_dir / "kanban.db", timeout=0)
            lock_db.execute("PRAGMA journal_mode=DELETE")
            lock_db.execute("BEGIN EXCLUSIVE")
            started = time.monotonic()
            try:
                boards = DiscoveryFeed(load_discovery_config(self.make_config(root)), cache_seconds=0).build(now=1000)["boards"]
            finally:
                lock_db.rollback()
                lock_db.close()
            elapsed = time.monotonic() - started
            by_id = {board["id"]: board for board in boards}
            self.assertEqual(by_id["healthy"]["source_state"], "ok")
            self.assertEqual(by_id["locked"]["source_state"], "unavailable")
            self.assertLess(elapsed, 0.5)


if __name__ == "__main__":
    unittest.main()
