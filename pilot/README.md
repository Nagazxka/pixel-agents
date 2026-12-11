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

## Tests

```bash
python3 -m unittest discover -s pilot/tests -v
cd webview-ui && npm test -- --run test/hermesModel.test.ts
npm run build
```
