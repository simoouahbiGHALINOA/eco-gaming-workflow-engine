# eco-gaming-workflow-engine

A Node.js workflow API for rating-aware matchmaking, game-session state transitions, and controlled patch releases.

## Run and validate

```powershell
npm ci
npm start
```

```powershell
npm run lint
npm test
npm run build
```

The service listens on `127.0.0.1:4173` by default. Configure `PORT` and `ECO_DATA_DIR` to change the listener and JSON state location.

## API

- `GET /health`
- `POST /matchmaking/tickets` with `id`, `playerId`, `region`, `mode`, and rating (`0`–`5000`)
- `GET /matchmaking/tickets`
- `POST /matchmaking/run` — pairs tickets with the same region/mode and no more than 100 rating points apart
- `PATCH /matchmaking/tickets/{id}` with `{"status":"cancelled"}` to cancel a waiting ticket
- `GET /sessions` and `GET /sessions/{id}`
- `PATCH /sessions/{id}` — advance `scheduled → active → completed`
- `GET /patches` and `GET /patches/{id}`
- `POST /patches` with `id`, `version`, and optional `notes`
- `POST /patches/{id}/actions` — drive patch test, approval, and deployment stages

Patch actions are `start-testing`, `record-test-result` (`result` is `passed` or `failed`), `approve` (`approver` required), and `deploy` (`deployer` required). A failed test blocks a patch until testing is restarted.

See [architecture](docs/architecture.md) for workflow behavior and persistence boundaries. The built-in JSON store is for a single-process starter; production multi-instance use requires shared storage and authenticated operator access.
