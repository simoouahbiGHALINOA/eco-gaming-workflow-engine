# Architecture

The service implements three game-operations workflows over a single JSON state store: matchmaking tickets, scheduled game sessions, and patch releases. All writes are serialized within the process and atomically persisted under `ECO_DATA_DIR` (default `.data`). Each workflow item carries timestamped history for operational traceability.

## Matchmaking and sessions

Players queue tickets with region, game mode, and a rating from 0 to 5000. The match runner groups waiting tickets by region and mode, sorts by rating, and pairs adjacent players when their rating difference is at most 100. Unpaired tickets remain queued. Each pair creates a scheduled session and links both tickets to it. A waiting player may have only one queued ticket; queued tickets can be cancelled.

Sessions transition only `scheduled → active → completed`; the API does not permit skipping states or reopening a completed session.

## Patch release state

Patch releases follow `draft → testing → verified → approved → deployed`. A failed test moves a release to `blocked`; testing may be restarted from that state. Approval requires a verified test result and a named approver. Deployment requires approval and a named deployer. Actions that do not match the current state return a conflict response.

## Routes

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` / `GET` | `/matchmaking/tickets` | Queue and inspect tickets |
| `PATCH` | `/matchmaking/tickets/{id}` | Cancel a waiting ticket |
| `POST` | `/matchmaking/run` | Match compatible waiting players |
| `GET` | `/sessions` and `/sessions/{id}` | Inspect scheduled sessions |
| `PATCH` | `/sessions/{id}` | Advance session lifecycle |
| `POST` / `GET` | `/patches` | Create and list patch releases |
| `GET` | `/patches/{id}` | Inspect a patch and action history |
| `POST` | `/patches/{id}/actions` | Execute a valid patch workflow action |

The local JSON store supports a simple standalone deployment only; it is not shared across instances and does not provide user authentication.
