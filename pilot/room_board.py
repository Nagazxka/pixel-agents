#!/usr/bin/python3 -I
"""Local agency operator. Never invoked by the HTTP observer."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import uuid


def require(condition, message):
    if not condition:
        raise ValueError(message)


def trusted(path, directory=False):
    info = path.lstat()
    check = stat.S_ISDIR if directory else stat.S_ISREG
    require(check(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            f'Unsafe path: {path.name}')
    return info


def valid_slug(slug):
    return slug != 'default' and re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,63}', slug)


def metadata(board):
    trusted(board, True)
    trusted(board / 'board.json')
    meta = json.loads((board / 'board.json').read_text())
    require(isinstance(meta, dict) and meta.get('slug') == board.name and
            type(meta.get('created_at')) is int, 'Invalid board identity')
    return meta


def operate(args):
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from pilot.hermes_server import DiscoveryFeed, load_discovery_config, _discover_local_profiles
    trusted(args.config)
    cfg = json.loads(args.config.read_text())
    root, registry, profiles = (Path(cfg[k]) for k in ('boards_root', 'registrations_root', 'profiles_root'))
    for path in (root, registry, profiles):
        require(path.is_absolute() and path.resolve() == path, 'Use canonical absolute paths')
        info = trusted(path, True)
        if path == registry:
            require(stat.S_IMODE(info.st_mode) == 0o700, 'Private registry required (0700)')
    require(root.parts[-2:] == ('kanban', 'boards'), 'Unexpected Kanban location')
    if args.action == 'audit':
        # Same policy as the pilot, no titles or task details in this local report.
        feed = DiscoveryFeed(load_discovery_config(args.config)).build()
        states = {b['id']: b for b in feed['boards']}
        for board in sorted(root.iterdir()):
            if not valid_slug(board.name):
                continue
            try:
                meta = metadata(board)
                if meta.get('archived') is False:
                    item = states.get(board.name, {})
                    print(board.name, meta['created_at'], item.get('source_state', 'not-admitted'),
                          'warning' if item.get('message') else '')
            except (ValueError, OSError):
                print(board.name, 'unverified')
        return

    require(valid_slug(args.slug), 'Invalid or reserved slug')
    board = root / args.slug
    receipt = registry / (args.slug + '.json')
    if args.action == 'revoke':
        trusted(receipt)
        data = json.loads(receipt.read_text())
        require(data['slug'] == args.slug and data['created_at'] == args.created_at, 'Wrong registration')
        receipt.rename(registry / (args.slug + '.revoked-' + uuid.uuid4().hex))
        require(not receipt.exists(), 'Revocation failed')
        print('registration withdrawn:', args.slug)
        return

    policy = load_discovery_config(args.config)
    labels, _ = _discover_local_profiles(profiles)
    require(args.owner in labels, 'Unknown or unsafe agency owner')
    require(args.slug not in policy.pins, 'Legacy pinned slug; check existing policy first')
    if args.action == 'create':
        require(0 < len(args.name.strip()) <= 200 and args.name.isprintable(), 'Invalid public name')
        require(not os.path.lexists(receipt), 'Registration exists')
        # Native create is an upsert. Reserve exclusively before invoking it.
        board.mkdir(mode=0o700)
        identity = trusted(board, True)
        subprocess.run(['hermes', 'kanban', 'boards', 'create', args.slug, '--name', args.name],
                       check=True, env={**os.environ, 'HERMES_KANBAN_HOME': str(root.parent.parent)}, timeout=60)
        require(os.path.samestat(identity, trusted(board, True)), 'Board replaced during creation')
    info = trusted(board, True)
    meta = metadata(board)
    trusted(board / 'kanban.db')
    require(meta.get('archived') is False and 'default_workdir' in meta and meta['default_workdir'] is None,
            'Only active boards without a default directory can be registered')
    if args.action == 'register':
        require(meta['created_at'] == args.created_at, 'Wrong board generation')
    else:
        require(meta.get('name') == args.name.strip(), 'Creation not confirmed')
    pin = dict(slug=args.slug, created_at=meta['created_at'], default_workdir=None,
               profile=args.owner, inode=info.st_ino, device=info.st_dev)
    if not os.path.lexists(receipt):
        with tempfile.NamedTemporaryFile(mode='w', dir=registry) as tmp:
            json.dump(pin, tmp)
            tmp.flush()
            os.link(tmp.name, receipt)
    trusted(receipt)
    require(json.loads(receipt.read_text()) == pin, 'Registration mismatch; no overwrite')
    print('registered:', args.slug, meta['created_at'], args.owner)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, default=Path(__file__).resolve().parents[1] / 'discovery.json')
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('audit')
    for action in ('create', 'register', 'revoke'):
        cmd = commands.add_parser(action)
        cmd.add_argument('slug')
        if action != 'revoke':
            cmd.add_argument('--owner', required=True)
        if action == 'create':
            cmd.add_argument('--name', required=True)
        else:
            cmd.add_argument('--created-at', required=True, type=int)
    args = parser.parse_args()
    try:
        require(os.geteuid() == 0, 'Local administrator only')
        # Serialize operators without a lock file, not the read-only pilot.
        with args.config.open('rb') as config:
            fcntl.flock(config, fcntl.LOCK_EX)
            operate(args)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
