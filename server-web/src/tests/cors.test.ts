
import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import request from "supertest";

import { createCorsMiddleware } from "../middleware/cors";

// ==========================================
// TEST CONFIGURATION
// ==========================================

const app = express();

const ALLOWED_ORIGIN = "http://localhost:3000";
const BLOCKED_ORIGIN = "https://unknown.example";

app.use(
  createCorsMiddleware([
    ALLOWED_ORIGIN,
    "http://127.0.0.1:3000",
  ])
);

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// ==========================================
// TEST 1 — ALLOWED ORIGIN
// ==========================================

test("1. Allowed origin is accepted", async () => {
  const response = await request(app)
    .get("/health")
    .set("Origin", ALLOWED_ORIGIN);

  assert.equal(response.status, 200);

  assert.equal(
    response.headers["access-control-allow-origin"],
    ALLOWED_ORIGIN
  );

  assert.equal(response.body.status, "ok");
});

// ==========================================
// TEST 2 — BLOCKED ORIGIN
// ==========================================

test("2. Unauthorized origin is rejected", async () => {
  const response = await request(app)
    .get("/health")
    .set("Origin", BLOCKED_ORIGIN);

  assert.equal(response.status, 403);

  assert.equal(
    response.body.error,
    "Origin not allowed"
  );

  assert.equal(
    response.headers["access-control-allow-origin"],
    undefined
  );
});

// ==========================================
// TEST 3 — DIRECT API REQUEST
// ==========================================

test("3. Requests without origin are accepted", async () => {
  const response = await request(app)
    .get("/health");

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "ok");
});

// ==========================================
// TEST 4 — PREFLIGHT REQUEST
// ==========================================

test("4. Preflight permits authenticated requests", async () => {
  const response = await request(app)
    .options("/api/agent/message")
    .set("Origin", ALLOWED_ORIGIN)
    .set("Access-Control-Request-Method", "POST")
    .set(
      "Access-Control-Request-Headers",
      "authorization,content-type"
    );

  assert.equal(response.status, 204);

  assert.equal(
    response.headers["access-control-allow-origin"],
    ALLOWED_ORIGIN
  );

  const headers = String(
    response.headers["access-control-allow-headers"]
  ).toLowerCase();

  assert.ok(headers.includes("authorization"));
  assert.ok(headers.includes("content-type"));
});

// ==========================================
// TEST 5 — BLOCKED PREFLIGHT
// ==========================================

test("5. Unauthorized preflight is rejected", async () => {
  const response = await request(app)
    .options("/api/agent/message")
    .set("Origin", BLOCKED_ORIGIN)
    .set("Access-Control-Request-Method", "POST");

  assert.equal(response.status, 403);

  assert.equal(
    response.headers["access-control-allow-origin"],
    undefined
  );
});
