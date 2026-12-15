import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class OperatorTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.boards = self.root / 'kanban/boards'
        self.reg = self.root / 'registry'
        self.board = self.boards / 'example'
        self.board.mkdir(parents=True)
        self.reg.mkdir(mode=0o700)
        self.profile = self.root / 'profiles/iris'
        self.profile.mkdir(parents=True)
        (self.profile / 'config.yaml').touch()
        self.config = self.root / 'config.json'
        self.config.write_text(json.dumps(dict(boards_root=str(self.boards), registrations_root=str(self.reg),
                                               profiles_root=str(self.profile.parent), workdirs={'/agency':'seo'}, pins={}, boards={})))
        self.meta = self.board / 'board.json'
        self.meta.write_text(json.dumps(dict(slug='example', name='Example', created_at=101,
                                             archived=False, default_workdir=None)))
        (self.board / 'kanban.db').touch()

    def cli(self, *args, ok=True):
        result = subprocess.run([sys.executable, '-B', '-m', 'pilot.room_board', '--config', str(self.config), *args],
                                cwd=Path(__file__).resolve().parents[2], capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result.stdout

    def test_explicit_registration_no_overwrite_and_revoke(self):
        cmd = ('register', 'example', '--owner', 'iris', '--created-at', '101')
        before = self.meta.read_bytes()
        self.cli(*cmd)
        receipt = self.reg / 'example.json'
        self.assertEqual(json.loads(receipt.read_text()), dict(slug='example', created_at=101,
                         default_workdir=None, profile='iris', inode=self.board.stat().st_ino, device=self.board.stat().st_dev))
        self.cli(*cmd)
        self.cli('register', 'example', '--owner', 'seo', '--created-at', '101', ok=False)
        self.cli('revoke', 'example', '--created-at', '102', ok=False)
        self.assertTrue(receipt.exists())
        self.cli('revoke', 'example', '--created-at', '101')
        self.assertFalse(receipt.exists())
        self.assertEqual(before, self.meta.read_bytes())

    @unittest.skipUnless(shutil.which('hermes'), 'requires installed Kanban CLI')
    def test_native_creation_in_isolated_kanban(self):
        self.cli('create', 'fresh', '--owner', 'iris', '--name', 'Fresh')
        path = self.boards / 'fresh'
        self.assertTrue((path / 'kanban.db').is_file())
        self.assertIsNone(json.loads((path / 'board.json').read_text())['default_workdir'])
        pin = json.loads((self.reg / 'fresh.json').read_text())
        self.assertEqual((pin['inode'], pin['profile']), (path.stat().st_ino, 'iris'))
        self.assertFalse((self.root / 'kanban/current').exists())

    def test_operator_rejects_profile_ignored_by_pilot(self):
        owner = 'x' * 64
        path = self.profile.parent / owner
        path.mkdir()
        (path / 'config.yaml').touch()
        self.cli('register', 'example', '--owner', owner, '--created-at', '101', ok=False)
        self.assertEqual(list(self.reg.iterdir()), [])

    def test_private_registration_root(self):
        for mode in (0o755, 0o710):
            self.reg.chmod(mode)
            self.cli('register', 'example', '--owner', 'iris', '--created-at', '101', ok=False)
        self.assertEqual(list(self.reg.iterdir()), [])

    def test_reject_unsafe_and_existing(self):
        before = self.meta.read_bytes()
        self.cli('create', 'example', '--owner', 'seo', '--name', 'Changed', ok=False)
        self.assertEqual(before, self.meta.read_bytes())
        self.cli('register', '../example', '--owner', 'iris', '--created-at', '101', ok=False)
        self.cli('register', 'example', '--owner', 'unknown', '--created-at', '101', ok=False)
        self.cli('register', 'example', '--owner', 'iris', '--created-at', '102', ok=False)
        for update in (dict(archived=True), dict(default_workdir='/mixed')):
            self.meta.write_text(json.dumps(json.loads(before) | update))
            self.cli('register', 'example', '--owner', 'iris', '--created-at', '101', ok=False)
        self.assertEqual(list(self.reg.iterdir()), [])
