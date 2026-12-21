# Hermes Kanban pilot

Local, read-only observer mode for the compiled Pixel Agents office.

## Build

```bash
npm ci
npm run build
```

## Start

Pass the allowlisted boards at runtime; do not commit machine paths or board configuration.

```bash
python3 -m pilot.hermes_server \
  --dist dist/webview \
  --workspace 'board-a=Board A=/absolute/path/to/board-a/kanban.db' \
  --workspace 'board-b=Board B=/absolute/path/to/board-b/kanban.db' \
  --port 8765
```

Open `http://127.0.0.1:8765/hermes`.

For a remote host, use a private SSH local forward with the same local and remote port (`ssh -N -L 127.0.0.1:8765:127.0.0.1:8765 HOST`), then open the same URL. The pilot only accepts the matching loopback Host header; do not expose it through a public reverse proxy.

The server binds to loopback only, opens each SQLite database with `mode=ro` and `PRAGMA query_only=ON`, exposes only `GET /api/hermes`, and serves files contained in the compiled `dist/webview` directory. It has no launch, terminal, hook, or mutation endpoint.

Workspace argument format:

```text
ID=DISPLAY LABEL=/absolute/path/to/kanban.db
```

An installation can contain several boards. By default they share the `local` instance. To show separately provisioned Hermes data sources in distinct islands, provide explicit membership for each non-default board:

```bash
--workspace-instance 'board-b=instance-b=Instance B'
```

Boards with the same instance ID must use the same display label. Workspace IDs must still be unique across the pilot. This configuration reads only the existing allowlisted local SQLite paths; it does not connect to a remote host, import a database, or discover agents. The same bot name can appear in separate instances without mixing its cards.

## Dynamic board discovery (opt-in)

Dynamic mode replaces the `--workspace`, `--workspace-instance`, and `--team-config` arguments. It discovers only active direct children of one private, root-owned boards directory:

```bash
python3 -m pilot.hermes_server \
  --dist dist/webview \
  --discovery-config /root/private/hermes-room-discovery.json \
  --port 8765
```

The JSON file has this exact top-level shape:

```json
{
  "boards_root": "/root/.hermes/kanban/boards",
  "workdirs": {
    "/srv/agency/engineering": "sourcing",
    "/srv/agency/seo": "seo",
    "/srv/agency/operations": "default"
  },
  "pins": {
    "legacy-board": {
      "created_at": 1797000000,
      "default_workdir": null,
      "profile": "sourcing"
    },
    "mixed-legacy-board": {
      "created_at": 1797000001,
      "default_workdir": "/root/legacy-exact-path",
      "profile": "seo"
    }
  },
  "boards": {
    "legacy-board": {
      "owner": "sourcing",
      "cards": {
        "t_exact": {
          "title": "Exact historical title",
          "status": "blocked",
          "kind": "followup",
          "reason": "Confirmed follow-up"
        }
      }
    }
  }
}
```

`workdirs` is the primary allowlist: `board.json.default_workdir` must equal a configured absolute path exactly. `pins` is only for verified legacy boards and must match the directory slug, `created_at`, and the exact expected `default_workdir` (including `null`); changing any of those values revokes the pin. A `boards` entry never authorizes a source. It only supplies an optional known owner and exact title/status-bound historical `evan` or `followup` card exceptions, independently of the currently discovered list.

The boards root must be root-owned and not writable by group or others. The pilot rejects indirect children, `_archived`, archived metadata, mismatched slugs, symlinked board directories/metadata/databases, unsafe database files, and unauthorized workdirs before task projection. Missing, locked, malformed, or incompatible databases remain visible as `unavailable` without hiding healthy boards. Metadata names and owner mapping are reread when the scope changes. No board names, task assignees, or path prefixes grant access.

The endpoint keeps the existing JSON/UI contract. Known profiles are displayed as Pingouin (`sourcing`), Ruel (`seo`), and Salomon (`default`). An unassigned active card uses the board's known owner; an unknown assignee is never reassigned and produces a generic board warning without exposing that name. `ready` is shown as an Evan gate only when its title explicitly contains `GATE EVAN` or `Evan:`. A blocked `needs_input` card is an Evan gate only when its title or latest blocked reason contains the same explicit marker; that current explicit request takes priority over an exact historical `followup` override. Other human blocks and incidents are sanitized; task bodies, comments, raw incident paths, and historical event streams are not returned.

Discovery does no periodic work. Concurrent GETs share one in-memory result behind a lock for at most two seconds, with a scope check before reuse. SQLite is opened read-only/query-only with a 25 ms busy timeout; only active rows and the latest blocked event for active blocked cards are queried. The 500 ms whole-feed figure is a target at the current board count, not a hard real-time guarantee.

## Professional boards without a default workspace

For dynamic discovery only, configure `profiles_root` (trusted local profile directories) and `registrations_root` (private root-owned directory outside the release, mode 0700). The observer never writes either. A matching professional workdir or legacy pin still suffices. For a new agency board without a default workdir use the local operator installed from `pilot/room_board.py`, not an unqualified native create:

```sh
solistern-board create example-pro --owner iris --name 'Agency example'
solistern-board audit
```

This invokes the native CLI without switching boards. Set the real workspace on each task. Only after independently verifying a pre-existing, unclassified board as wholly professional, use its exact generation from the local audit:

```sh
solistern-board register example-pro --owner iris --created-at 1234567890
solistern-board revoke example-pro --created-at 1234567890
```

The second command withdraws the separate registration, retaining a historical receipt; it does not revoke a separate workdir or legacy pin. Recheck the live feed after each change. Never register mixed or personal boards. A conflicting identity or prior registration must be investigated, not overwritten. If native creation fails, check the directory and metadata before any retry: the reserved slug is intentionally not deleted. No scheduled job is required. The observer only uses local profile identity for display on admitted boards, never as proof of board access. Keep titles and decision reasons appropriate for the whole agency.

## Agent convention

- Set a professional, allowlisted `default_workdir` when creating a board. Use a reviewed exact pin only for a legacy board whose identity and expected path are already known.
- Keep one canonical decision card per decision and refer to that board slug plus card ID through later phases. Different decisions remain different cards.
- To request an Evan arbitration, producers set the card to `blocked` with a latest blocked event of kind `needs_input` and a clear, directly answerable reason beginning `Evan : …` (or an explicit `GATE EVAN` marker in the title). Do not use this convention for incidents or generic input needs.
- After Evan answers, the responsible agent records the answer through the normal Kanban workflow, checks dependencies or transfer acceptance, and closes that same canonical card. A chat answer alone is invisible to the room.
- The pilot never creates, edits, unblocks, closes, archives, or otherwise writes a Kanban card.

The overview shows two islands of four workstations. Focus mode uses all eight for the selected instance and is automatic on compact screens or when more than two instances are configured. Bots without a workstation remain inspectable in the roster. Selecting a bot opens its detail beside the room on desktop (below in portrait); closing it returns the full scene width.

## Tests

```bash
python3 -m unittest discover -s pilot/tests -v
cd webview-ui && npm test -- --run test/hermesModel.test.ts
npm run build
```
