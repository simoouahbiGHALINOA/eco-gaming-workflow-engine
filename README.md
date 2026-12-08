# eco-gaming-workflow-engine

A state-machine workflow engine with explicit transitions and immutable execution records.

## Domain

This repository implements a concrete game operations design around sessions and game-event records.

## Architecture

- Domain-specific entity validation
- Atomic JSON persistence with startup recovery
- Immutable audit history
- REST-style HTTP endpoints
- Dependency-free runtime
- Focused unit/integration tests
- GitHub Actions CI

## API

Start with:

```powershell
npm ci
npm start
```

- `GET /health`
- `GET /sessions`
- `POST /sessions`

Example:

```powershell
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"demo-1\",\"status\":\"active\"}" http://127.0.0.1:4173/sessions
```

## Tests

```powershell
npm ci
npm test
npm run check
```

## Scope

This is a complete standalone starter with real validation and persistence. It is not a hosted SaaS deployment, and external identity, scaling, and operator integrations are intentionally not included.
