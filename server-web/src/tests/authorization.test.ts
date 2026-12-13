
import {
  before,
  after,
  beforeEach,
  test,
} from "node:test";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";

import agentRouter from "../routes/agent";
import tasksRouter from "../routes/tasks";
import { requireAuth } from "../middleware/auth";

import Task from "../models/Task";
import AuditLog from "../models/AuditLog";
import Conversation from "../models/Conversation";

// ==========================================
// TEST CONFIGURATION
// ==========================================

const app = express();

app.use(express.json());
app.use("/api/agent", requireAuth, agentRouter);
app.use("/api/tasks", requireAuth, tasksRouter);

const secret = randomUUID() + randomUUID();

process.env.JWT_SECRET = secret;

const ownerA = String(new mongoose.Types.ObjectId());
const ownerB = String(new mongoose.Types.ObjectId());

const sessionId = "shared-test-session";

const TEST_DB =
  "computer_agent_auth_test_" +
  randomUUID().replace(/-/g, "");

// ==========================================
// GENERATE TEST JWT
// ==========================================

function bearer(ownerId: string) {
  return `Bearer ${jwt.sign(
    { role: "user" },
    secret,
    {
      algorithm: "HS256",
      subject: ownerId,
      issuer: "computer-agent-api",
      audience: "computer-agent-frontend",
      expiresIn: "1h",
    }
  )}`;
}

// ==========================================
// DATABASE SETUP
// ==========================================

before(async () => {
  await mongoose.connect(
    `mongodb://127.0.0.1:27017/${TEST_DB}`,
    {
      serverSelectionTimeoutMS: 5000,
    }
  );

  assert.equal(
    mongoose.connection.db?.databaseName,
    TEST_DB
  );
});

after(async () => {
  try {
    if (
      mongoose.connection.readyState === 1 &&
      mongoose.connection.db?.databaseName === TEST_DB
    ) {
      await mongoose.connection.dropDatabase();
    }
  } finally {
    await mongoose.disconnect();
  }
});

beforeEach(async () => {
  await Promise.all([
    Task.deleteMany({}),
    AuditLog.deleteMany({}),
    Conversation.deleteMany({}),
  ]);
});

// ==========================================
// CREATE TEST RESOURCES
// ==========================================

async function seed(
  ownerId: string,
  text: string
) {
  await Conversation.create({
    ownerId,
    sessionId,
    messages: [
      {
        role: "user",
        text,
        timestamp: Date.now(),
      },
    ],
  });

  const task = await Task.create({
    ownerId,
    sessionId,
    goal: text,
    status: "waiting_approval",
  });

  const action = await AuditLog.create({
    ownerId,
    sessionId,
    taskId: String(task._id),
    tool: "run_command",
    args: {
      command: "whoami",
    },
    result: "pending",
    requiresApproval: true,
    approved: false,
    timestamp: Date.now(),
  });

  return { task, action };
}

// ==========================================
// TEST 1 — AUTHENTICATION REQUIRED
// ==========================================

test(
  "1. Requests without valid JWT are rejected",
  async () => {
    const response = await request(app)
      .get(`/api/agent/history/${sessionId}`);

    assert.equal(response.status, 401);

    const fakeToken = await request(app)
      .get(`/api/tasks/${sessionId}`)
      .set("Authorization", "Bearer fake-token");

    assert.equal(fakeToken.status, 401);
  }
);

// ==========================================
// TEST 2 — CONVERSATION AND TASK ISOLATION
// ==========================================

test(
  "2. Users cannot access each other's resources",
  async () => {
    const a = await seed(ownerA, "Private A");
    const b = await seed(ownerB, "Private B");

    for (const [owner, own] of [
      [ownerA, a],
      [ownerB, b],
    ] as const) {
      const auth = bearer(owner);

      const history = await request(app)
        .get(`/api/agent/history/${sessionId}`)
        .set("Authorization", auth);

      assert.equal(history.status, 200);

      assert.deepEqual(
        history.body.messages.map(
          (message: { text: string }) =>
            message.text
        ),
        [own.task.goal]
      );

      const tasks = await request(app)
        .get(`/api/tasks/${sessionId}`)
        .set("Authorization", auth);

      assert.equal(tasks.status, 200);

      assert.deepEqual(
        tasks.body.map(
          (task: { _id: string }) => task._id
        ),
        [String(own.task._id)]
      );

      const activity = await request(app)
        .get(`/api/agent/activity/${sessionId}`)
        .set("Authorization", auth);

      assert.equal(activity.status, 200);

      assert.deepEqual(
        activity.body.actions.map(
          (action: { id: string }) => action.id
        ),
        [String(own.action._id)]
      );
    }
  }
);

// ==========================================
// TEST 3 — ACTION OWNERSHIP
// ==========================================

test(
  "3. Users cannot manipulate foreign actions",
  async () => {
    const { task, action } = await seed(
      ownerA,
      "Private task"
    );

    const url =
      `/api/agent/actions/${action._id}`;

    for (const operation of [
      "approve",
      "reject",
      "authorize",
      "result",
    ]) {
      const response = await request(app)
        .post(`${url}/${operation}`)
        .set("Authorization", bearer(ownerB))
        .send({
          result: "success",
        });

      assert.equal(
        response.status,
        404,
        `Foreign ${operation} must be rejected`
      );
    }

    const unchanged = await AuditLog.findById(
      action._id
    );

    assert.equal(unchanged?.result, "pending");
    assert.equal(unchanged?.approved, false);

    const unchangedTask = await Task.findById(
      task._id
    );

    assert.equal(unchangedTask?.currentStep, 0);

    // The real owner can approve the action.

    const approval = await request(app)
      .post(`${url}/approve`)
      .set("Authorization", bearer(ownerA))
      .send({});

    assert.equal(approval.status, 200);

    const authorization = await request(app)
      .post(`${url}/authorize`)
      .set("Authorization", bearer(ownerA))
      .send({});

    assert.equal(authorization.status, 200);

    // A different user cannot report its result.

    const foreignResult = await request(app)
      .post(`${url}/result`)
      .set("Authorization", bearer(ownerB))
      .send({
        result: "success",
      });

    assert.equal(foreignResult.status, 404);

    const executingAction =
      await AuditLog.findById(action._id);

    assert.equal(
      executingAction?.result,
      "executing"
    );
  }
);

// ==========================================
// TEST 4 — PREVENT TASK STATUS MANIPULATION
// ==========================================

test(
  "4. Direct task manipulation is disabled",
  async () => {
    const { task } = await seed(
      ownerA,
      "Private task"
    );

    for (const owner of [ownerA, ownerB]) {
      const update = await request(app)
        .patch(`/api/tasks/${task._id}`)
        .set("Authorization", bearer(owner))
        .send({
          status: "completed",
          result: "Fake success",
        });

      assert.equal(update.status, 405);

      const creation = await request(app)
        .post("/api/tasks")
        .set("Authorization", bearer(owner))
        .send({
          sessionId,
          goal: "Fake task",
        });

      assert.equal(creation.status, 405);
    }

    const unchanged = await Task.findById(
      task._id
    );

    assert.equal(
      unchanged?.status,
      "waiting_approval"
    );

    assert.equal(
      await Task.countDocuments(),
      1
    );
  }
);

// ==========================================
// TEST 5 — PREVENT FAKE OWNER IDs
// ==========================================

test(
  "5. Ownership comes from JWT, not request body",
  async () => {
    await seed(ownerA, "Private conversation");

    const originalFetch = globalThis.fetch;

    try {
      // Mock CrewAI to avoid real Gemini requests.

      globalThis.fetch = (
        async () =>
          new Response(
            JSON.stringify({
              reply: {
                id: "mock-reply",
                role: "agent",
                text: "Opening Files",
                timestamp: Date.now(),
              },

              toolCalls: [
                {
                  tool: "open_app",
                  args: {
                    appId: "files",
                  },
                },
              ],

              messageType: "task",
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
              },
            }
          )
      ) as typeof fetch;

      const response = await request(app)
        .post("/api/agent/message")
        .set("Authorization", bearer(ownerB))
        .send({
          ownerId: ownerA,
          sessionId,
          text: "Open Files",
        });

      assert.equal(response.status, 200);

      const task = await Task.findById(
        response.body.taskId
      );

      assert.equal(task?.ownerId, ownerB);

      const action = await AuditLog.findOne({
        taskId: response.body.taskId,
      });

      assert.equal(action?.ownerId, ownerB);

      const conversation =
        await Conversation.findOne({
          ownerId: ownerB,
          sessionId,
        });

      assert.ok(conversation);

      assert.equal(
        conversation.messages[0]?.text,
        "Open Files"
      );

      const otherConversation =
        await Conversation.findOne({
          ownerId: ownerA,
          sessionId,
        });

      assert.equal(
        otherConversation?.messages.length,
        1
      );

    } finally {
      globalThis.fetch = originalFetch;
    }
  }
);

// ==========================================
// TEST 6 — LEGACY RECORD PROTECTION
// ==========================================

test(
  "6. Records without an owner remain inaccessible",
  async () => {
    await Conversation.collection.insertOne({
      sessionId,
      messages: [
        {
          role: "user",
          text: "Private legacy conversation",
          timestamp: Date.now(),
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const response = await request(app)
      .get(`/api/agent/history/${sessionId}`)
      .set("Authorization", bearer(ownerA));

    assert.equal(response.status, 200);

    assert.deepEqual(
      response.body.messages,
      []
    );
  }
);
