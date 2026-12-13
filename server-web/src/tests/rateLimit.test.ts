
import { test } from "node:test";
import assert from "node:assert/strict";

import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

import { randomBytes } from "node:crypto";

import { requireAuth } from "../middleware/auth";

import {
  apiLimiter,
  registerLimiter,
  loginLimiter,
  agentLimiter,
  aiLimiter,
  globalAiLimiter,
} from "../middleware/rateLimit";

// ==========================================
// TEST AUTHENTICATION
// ==========================================

const SECRET = randomBytes(32).toString("hex");

process.env.JWT_SECRET = SECRET;

const USER_A = "507f1f77bcf86cd799439011";
const USER_B = "507f1f77bcf86cd799439012";

function bearer(userId: string) {
  return `Bearer ${jwt.sign(
    { role: "user" },
    SECRET,
    {
      algorithm: "HS256",
      subject: userId,
      issuer: "computer-agent-api",
      audience: "computer-agent-frontend",
      expiresIn: "1h",
    }
  )}`;
}

// ==========================================
// TEST CONFIGURATION
// ==========================================

const app = express();

app.use(express.json());

app.post(
  "/test/register",
  registerLimiter,
  (_req, res) => {
    res.status(201).json({ ok: true });
  }
);

app.post(
  "/test/login",
  loginLimiter,
  (_req, res) => {
    res.status(401).json({
      error: "Invalid credentials",
    });
  }
);

app.post(
  "/test/agent",
  requireAuth,
  agentLimiter,
  (_req, res) => {
    res.json({ ok: true });
  }
);

app.post(
  "/test/ai",
  requireAuth,
  aiLimiter,
  (_req, res) => {
    res.json({ ok: true });
  }
);

app.post(
  "/test/global-ai",
  requireAuth,
  globalAiLimiter,
  (_req, res) => {
    res.json({ ok: true });
  }
);

app.get(
  "/test/api",
  apiLimiter,
  (_req, res) => {
    res.json({ ok: true });
  }
);

// ==========================================
// TEST 1 — REGISTRATION LIMIT
// ==========================================

test(
  "1. Registration is limited to 5 requests per IP",
  async () => {
    for (let i = 0; i < 5; i++) {
      const response = await request(app)
        .post("/test/register");

      assert.equal(response.status, 201);
    }

    const blocked = await request(app)
      .post("/test/register");

    assert.equal(blocked.status, 429);
  }
);

// ==========================================
// TEST 2 — LOGIN LIMIT
// ==========================================

test(
  "2. Login is limited to 10 requests per IP",
  async () => {
    for (let i = 0; i < 10; i++) {
      const response = await request(app)
        .post("/test/login");

      assert.equal(response.status, 401);
    }

    const blocked = await request(app)
      .post("/test/login");

    assert.equal(blocked.status, 429);
  }
);

// ==========================================
// TEST 3 — INDIVIDUAL AI LIMIT
// ==========================================

test(
  "3. AI requests are limited per user",
  async () => {
    for (let i = 0; i < 10; i++) {
      const response = await request(app)
        .post("/test/ai")
        .set("Authorization", bearer(USER_A));

      assert.equal(response.status, 200);
    }

    const blocked = await request(app)
      .post("/test/ai")
      .set("Authorization", bearer(USER_A));

    assert.equal(blocked.status, 429);

    // User B must still have their own quota.

    const otherUser = await request(app)
      .post("/test/ai")
      .set("Authorization", bearer(USER_B));

    assert.equal(otherUser.status, 200);
  }
);

// ==========================================
// TEST 4 — GLOBAL AI LIMIT
// ==========================================

test(
  "4. Global AI limit applies across all users",
  async () => {
    for (let i = 0; i < 30; i++) {
      const userId =
        i % 2 === 0 ? USER_A : USER_B;

      const response = await request(app)
        .post("/test/global-ai")
        .set("Authorization", bearer(userId));

      assert.equal(response.status, 200);
    }

    for (const userId of [USER_A, USER_B]) {
      const blocked = await request(app)
        .post("/test/global-ai")
        .set("Authorization", bearer(userId));

      assert.equal(blocked.status, 429);
    }
  }
);

// ==========================================
// TEST 5 — AGENT REQUEST LIMIT
// ==========================================

test(
  "5. Agent requests are limited to 120 per user",
  async () => {
    for (let i = 0; i < 120; i++) {
      const response = await request(app)
        .post("/test/agent")
        .set("Authorization", bearer(USER_A));

      assert.equal(response.status, 200);
    }

    const blocked = await request(app)
      .post("/test/agent")
      .set("Authorization", bearer(USER_A));

    assert.equal(blocked.status, 429);

    const otherUser = await request(app)
      .post("/test/agent")
      .set("Authorization", bearer(USER_B));

    assert.equal(otherUser.status, 200);
  }
);

// ==========================================
// TEST 6 — GENERAL API LIMIT
// ==========================================

test(
  "6. General API limit blocks excessive requests",
  async () => {
    for (let i = 0; i < 300; i++) {
      const response = await request(app)
        .get("/test/api");

      assert.equal(response.status, 200);
    }

    const blocked = await request(app)
      .get("/test/api");

    assert.equal(blocked.status, 429);
  }
);
