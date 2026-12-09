import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createApp } from "../src/server.mjs";

async function withServer(run) {
  const dataDirectory = path.join("test", `.runtime-test-data-${randomUUID()}`);
  await mkdir(dataDirectory, { recursive: true });
  const server = createApp({ dataDirectory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

async function json(url, options) {
  const response = await fetch(url, options);
  return { status: response.status, body: await response.json() };
}

const post = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const patch = (body) => ({ ...post(body), method: "PATCH" });

test("matchmaking pairs only compatible tickets and advances sessions", async () => {
  await withServer(async (base) => {
    for (const ticket of [
      { id: "t1", playerId: "p1", region: "eu", mode: "ranked", rating: 1200 },
      { id: "t2", playerId: "p2", region: "eu", mode: "ranked", rating: 1260 },
      { id: "t3", playerId: "p3", region: "eu", mode: "ranked", rating: 1800 },
      { id: "t4", playerId: "p4", region: "us", mode: "ranked", rating: 1230 },
    ]) {
      assert.equal((await json(`${base}/matchmaking/tickets`, post(ticket))).status, 201);
    }
    const result = await json(`${base}/matchmaking/run`, post({}));
    assert.equal(result.body.matches.length, 1);
    assert.deepEqual(result.body.matches[0].players, ["p1", "p2"]);
    assert.equal(result.body.matches[0].status, "scheduled");

    const sessionId = result.body.matches[0].id;
    assert.equal((await json(`${base}/sessions/${sessionId}`, patch({ status: "completed" }))).status, 409);
    assert.equal((await json(`${base}/sessions/${sessionId}`, patch({ status: "active" }))).body.status, "active");
    assert.equal((await json(`${base}/sessions/${sessionId}`, patch({ status: "completed" }))).body.status, "completed");
    const tickets = await json(`${base}/matchmaking/tickets`);
    assert.equal(tickets.body.tickets.find((ticket) => ticket.id === "t1").status, "matched");
    assert.equal(tickets.body.tickets.find((ticket) => ticket.id === "t3").status, "waiting");
  });
});

test("patches require test results, approval, then deployment", async () => {
  await withServer(async (base) => {
    const created = await json(`${base}/patches`, post({ id: "patch-1", version: "2.4.0", notes: "Balance update" }));
    assert.equal(created.body.status, "draft");
    assert.equal((await json(`${base}/patches/patch-1/actions`, post({ action: "approve", approver: "release-lead" }))).status, 409);

    await json(`${base}/patches/patch-1/actions`, post({ action: "start-testing" }));
    const failed = await json(`${base}/patches/patch-1/actions`, post({
      action: "record-test-result", result: "failed",
    }));
    assert.equal(failed.body.status, "blocked");
    await json(`${base}/patches/patch-1/actions`, post({ action: "start-testing" }));
    const verified = await json(`${base}/patches/patch-1/actions`, post({
      action: "record-test-result", result: "passed",
    }));
    assert.equal(verified.body.status, "verified");
    const approved = await json(`${base}/patches/patch-1/actions`, post({
      action: "approve", approver: "release-lead",
    }));
    assert.equal(approved.body.status, "approved");
    const deployed = await json(`${base}/patches/patch-1/actions`, post({
      action: "deploy", deployer: "on-call",
    }));
    assert.equal(deployed.body.status, "deployed");
    assert.equal(deployed.body.history.length, 7);
  });
});

test("matchmaking validates rating and prevents duplicate waiting tickets per player", async () => {
  await withServer(async (base) => {
    assert.equal((await json(`${base}/matchmaking/tickets`, post({
      id: "bad", playerId: "p1", region: "eu", mode: "ranked", rating: 5001,
    }))).status, 400);
    const ticket = { id: "t1", playerId: "p1", region: "eu", mode: "ranked", rating: 1200 };
    assert.equal((await json(`${base}/matchmaking/tickets`, post(ticket))).status, 201);
    assert.equal((await json(`${base}/matchmaking/tickets`, post({ ...ticket, id: "t2" }))).status, 409);
  });
});
