import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const port = Number(process.env.PORT ?? 4173);
const defaultDataDirectory = path.resolve(process.env.ECO_DATA_DIR ?? ".data");
const maxRatingGap = 100;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function dataFile(directory) {
  return path.join(directory, "gaming-workflow-engine.json");
}

function emptyState() {
  return { tickets: [], sessions: [], patches: [] };
}

export async function loadState(directory = defaultDataDirectory) {
  try {
    return JSON.parse(await readFile(dataFile(directory), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return emptyState();
    throw error;
  }
}

export async function saveState(state, directory = defaultDataDirectory) {
  await mkdir(directory, { recursive: true });
  const file = dataFile(directory);
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2), "utf8");
  await rename(temporary, file);
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request, optional = false) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 64 * 1024) throw new HttpError(413, "request body is too large");
  }
  if (!text && optional) return {};
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "request body must be a JSON object");
  }
}

function text(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, `${field} is required`);
  return value.trim();
}

function ratingValue(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 5000) {
    throw new HttpError(400, "rating must be an integer from 0 to 5000");
  }
  return value;
}

function findById(records, id, label) {
  const item = records.find((record) => record.id === id);
  if (!item) throw new HttpError(404, `${label} not found`);
  return item;
}

function event(record, type, details = {}) {
  record.history.push({ type, at: new Date().toISOString(), ...details });
}

function matchWaitingTickets(state) {
  const groups = new Map();
  for (const ticket of state.tickets.filter((item) => item.status === "waiting")) {
    const key = `${ticket.region}\u0000${ticket.mode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ticket);
  }
  const matches = [];
  for (const tickets of groups.values()) {
    tickets.sort((a, b) => a.rating - b.rating || a.createdAt.localeCompare(b.createdAt));
    for (let index = 0; index < tickets.length - 1;) {
      const left = tickets[index];
      const right = tickets[index + 1];
      if (right.rating - left.rating > maxRatingGap) {
        index += 1;
        continue;
      }
      const session = {
        id: randomUUID(),
        ticketIds: [left.id, right.id],
        players: [left.playerId, right.playerId],
        region: left.region,
        mode: left.mode,
        status: "scheduled",
        createdAt: new Date().toISOString(),
        history: [{ type: "matched", at: new Date().toISOString() }],
      };
      left.status = "matched";
      left.sessionId = session.id;
      right.status = "matched";
      right.sessionId = session.id;
      state.sessions.push(session);
      matches.push(session);
      index += 2;
    }
  }
  return matches;
}

export function createApp({ dataDirectory = defaultDataDirectory } = {}) {
  let writes = Promise.resolve();
  const mutate = (operation) => {
    const next = writes.then(async () => {
      const state = await loadState(dataDirectory);
      const result = await operation(state);
      await saveState(state, dataDirectory);
      return result;
    });
    writes = next.catch(() => {});
    return next;
  };

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);
      if (request.method === "GET" && url.pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-gaming-workflow-engine" });
      }
      if (parts[0] === "matchmaking" && parts[1] === "tickets") {
        if (parts.length === 2 && request.method === "GET") {
          return send(response, 200, { tickets: (await loadState(dataDirectory)).tickets });
        }
        if (parts.length === 2 && request.method === "POST") {
          const body = await readBody(request);
          const id = text(body.id, "id");
          const playerId = text(body.playerId, "playerId");
          const region = text(body.region, "region");
          const mode = text(body.mode, "mode");
          const rating = ratingValue(body.rating);
          return send(response, 201, await mutate((state) => {
            if (state.tickets.some((ticket) => ticket.id === id)) throw new HttpError(409, "ticket id already exists");
            if (state.tickets.some((ticket) => ticket.playerId === playerId && ticket.status === "waiting")) {
              throw new HttpError(409, "player already has a waiting ticket");
            }
            const ticket = {
              id, playerId, region, mode, rating, status: "waiting",
              createdAt: new Date().toISOString(), history: [{ type: "queued", at: new Date().toISOString() }],
            };
            state.tickets.push(ticket);
            return ticket;
          }));
        }
        if (parts.length === 3 && request.method === "PATCH") {
          const body = await readBody(request);
          let id;
          try {
            id = decodeURIComponent(parts[2]);
          } catch {
            throw new HttpError(400, "invalid ticket id");
          }
          return send(response, 200, await mutate((state) => {
            const ticket = findById(state.tickets, id, "ticket");
            if (body.status !== "cancelled" || ticket.status !== "waiting") {
              throw new HttpError(409, "only waiting tickets can be cancelled");
            }
            ticket.status = "cancelled";
            event(ticket, "cancelled");
            return ticket;
          }));
        }
      }
      if (parts.length === 2 && parts[0] === "matchmaking" && parts[1] === "run" && request.method === "POST") {
        await readBody(request, true);
        return send(response, 200, await mutate((state) => ({ matches: matchWaitingTickets(state) })));
      }
      if (parts[0] === "sessions") {
        if (parts.length === 1 && request.method === "GET") {
          return send(response, 200, { sessions: (await loadState(dataDirectory)).sessions });
        }
        if (parts.length === 2 && request.method === "GET") {
          let id;
          try {
            id = decodeURIComponent(parts[1]);
          } catch {
            throw new HttpError(400, "invalid session id");
          }
          return send(response, 200, findById((await loadState(dataDirectory)).sessions, id, "session"));
        }
        if (parts.length === 2 && request.method === "PATCH") {
          const body = await readBody(request);
          let id;
          try {
            id = decodeURIComponent(parts[1]);
          } catch {
            throw new HttpError(400, "invalid session id");
          }
          return send(response, 200, await mutate((state) => {
            const session = findById(state.sessions, id, "session");
            const transitions = { scheduled: ["active"], active: ["completed"], completed: [] };
            if (!transitions[session.status].includes(body.status)) {
              throw new HttpError(409, "session must transition scheduled → active → completed");
            }
            session.status = body.status;
            event(session, "status_changed", { status: body.status });
            return session;
          }));
        }
      }
      if (parts[0] === "patches") {
        if (parts.length === 1 && request.method === "GET") {
          return send(response, 200, { patches: (await loadState(dataDirectory)).patches });
        }
        if (parts.length === 1 && request.method === "POST") {
          const body = await readBody(request);
          const id = text(body.id, "id");
          const version = text(body.version, "version");
          const notes = body.notes === undefined ? "" : text(body.notes, "notes");
          return send(response, 201, await mutate((state) => {
            if (state.patches.some((patch) => patch.id === id)) throw new HttpError(409, "patch id already exists");
            const patch = {
              id, version, notes, status: "draft",
              createdAt: new Date().toISOString(), history: [{ type: "created", at: new Date().toISOString() }],
            };
            state.patches.push(patch);
            return patch;
          }));
        }
        if (parts.length === 2 && request.method === "GET") {
          let id;
          try {
            id = decodeURIComponent(parts[1]);
          } catch {
            throw new HttpError(400, "invalid patch id");
          }
          return send(response, 200, findById((await loadState(dataDirectory)).patches, id, "patch"));
        }
        if (parts.length === 3 && parts[2] === "actions" && request.method === "POST") {
          const body = await readBody(request);
          const action = text(body.action, "action");
          let id;
          try {
            id = decodeURIComponent(parts[1]);
          } catch {
            throw new HttpError(400, "invalid patch id");
          }
          return send(response, 200, await mutate((state) => {
            const patch = findById(state.patches, id, "patch");
            if (action === "start-testing" && ["draft", "blocked"].includes(patch.status)) {
              patch.status = "testing";
              delete patch.testResult;
            } else if (action === "record-test-result" && patch.status === "testing") {
              if (!["passed", "failed"].includes(body.result)) throw new HttpError(400, "result must be passed or failed");
              patch.testResult = body.result;
              patch.status = body.result === "passed" ? "verified" : "blocked";
            } else if (action === "approve" && patch.status === "verified") {
              patch.approver = text(body.approver, "approver");
              patch.status = "approved";
            } else if (action === "deploy" && patch.status === "approved") {
              patch.deployer = text(body.deployer, "deployer");
              patch.deployedAt = new Date().toISOString();
              patch.status = "deployed";
            } else {
              throw new HttpError(409, "action is not allowed in the current patch state");
            }
            event(patch, action, { status: patch.status, ...(body.result ? { result: body.result } : {}) });
            return patch;
          }));
        }
      }
      throw new HttpError(404, "not found");
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      send(response, status, { error: error instanceof Error ? error.message : "internal error" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-gaming-workflow-engine listening on http://127.0.0.1:${port}`);
  });
}
