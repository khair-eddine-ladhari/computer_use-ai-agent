
import {
  before,
  after,
  beforeEach,
  test,
} from "node:test";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express from "express";
import mongoose from "mongoose";

import agentRouter from "../routes/agent";

import Task from "../models/Task";
import AuditLog from "../models/AuditLog";
import Conversation from "../models/Conversation";

import {
  authenticatedRequest,
  TEST_OWNER,
} from "./testAuth";

// ==========================================
// TEST CONFIGURATION
// ==========================================

const app = express();

app.use(express.json());
app.use("/api/agent", agentRouter);

const TEST_DB =
  "computer_agent_result_test_" +
  randomUUID().replace(/-/g, "");

const TEST_URI =
  `mongodb://127.0.0.1:27017/${TEST_DB}`;

// ==========================================
// DATABASE SETUP
// ==========================================

before(async () => {
  await mongoose.connect(TEST_URI, {
    serverSelectionTimeoutMS: 5000,
  });

  assert.equal(
    mongoose.connection.db?.databaseName,
    TEST_DB
  );
});

after(async () => {
  try {
    if (
      mongoose.connection.readyState === 1 &&
      mongoose.connection.db?.databaseName ===
        TEST_DB
    ) {
      await mongoose.connection.dropDatabase();
    }
  } finally {
    await mongoose.disconnect();
  }
});

beforeEach(async () => {
  assert.equal(
    mongoose.connection.db?.databaseName,
    TEST_DB
  );

  await Promise.all([
    Task.deleteMany({}),
    AuditLog.deleteMany({}),
    Conversation.deleteMany({}),
  ]);
});

// ==========================================
// TEST HELPERS
// ==========================================

async function createAction(
  terminal = false
) {
  const task = await Task.create({
    ownerId: TEST_OWNER,
    sessionId: "result-test-session",
    goal: "Test action result",
    status: "running",
    currentStep: 1,
    batchNumber: 0,
  });

  const action = await AuditLog.create({
    ownerId: TEST_OWNER,
    sessionId: task.sessionId,
    taskId: String(task._id),

    tool: terminal
      ? "run_command"
      : "open_app",

    args: terminal
      ? { command: "whoami" }
      : { appId: "files" },

    result: "executing",

    requiresApproval: terminal,
    approved: terminal,

    timestamp: Date.now(),
    executionStartedAt: new Date(),
  });

  return {
    taskId: String(task._id),
    actionId: String(action._id),
  };
}

const validDesktop = {
  openWindows: [
    {
      app: "files",
      minimized: false,
      focused: true,
    },
  ],

  files: null,
  terminal: null,
};

function report(
  actionId: string,
  body: Record<string, unknown>
) {
  return authenticatedRequest(app)
    .post(
      `/api/agent/actions/${actionId}/result`
    )
    .send(body);
}

// ==========================================
// TEST 1 — VALID RESULT
// ==========================================

test("1. Valid action result completes task", async () => {
  const { actionId, taskId } =
    await createAction();

  const response = await report(actionId, {
    result: "success",
    message: "Files opened",
    desktop: validDesktop,
  });

  assert.equal(response.status, 200);

  assert.equal(
    response.body.status,
    "completed"
  );

  const task = await Task.findById(taskId);

  assert.equal(task?.status, "completed");
});

// ==========================================
// TEST 2 — INVALID RESULT
// ==========================================

test("2. Invalid results do not modify action state", async () => {
  const { actionId, taskId } =
    await createAction();

  const invalidBodies = [
    {
      result: "completed",
    },

    {
      result: "success",
      message: 123,
    },

    {
      result: "success",
      desktop: {
        openWindows: "invalid",
      },
    },

    {
      result: "success",
      desktop: validDesktop,
      ownerId: "fake-owner",
    },
  ];

  for (const body of invalidBodies) {
    const response = await report(
      actionId,
      body
    );

    assert.equal(response.status, 400);
  }

  const action =
    await AuditLog.findById(actionId);

  const task =
    await Task.findById(taskId);

  assert.equal(action?.result, "executing");
  assert.equal(task?.status, "running");
});

// ==========================================
// TEST 3 — MISSING EXECUTION EVIDENCE
// ==========================================

test("3. Missing evidence cannot prove success", async () => {
  const { actionId, taskId } =
    await createAction();

  const response = await report(actionId, {
    result: "success",
    message: "Claimed success",
  });

  assert.equal(response.status, 200);

  const task =
    await Task.findById(taskId);

  const action =
    await AuditLog.findById(actionId);

  assert.equal(task?.status, "inconclusive");

  assert.equal(
    action?.verificationStatus,
    "unknown"
  );
});

// ==========================================
// TEST 4 — OVERSIZED SNAPSHOT
// ==========================================

test("4. Oversized desktop snapshot is rejected", async () => {
  const { actionId } =
    await createAction();

  const response = await report(actionId, {
    result: "success",

    desktop: {
      ...validDesktop,

      files: {
        path: "Home",

        contents: Array.from(
          { length: 50 },
          () => "A".repeat(100)
        ),

        selectedFile: null,
      },
    },
  });

  assert.equal(response.status, 400);

  const action =
    await AuditLog.findById(actionId);

  assert.equal(action?.result, "executing");
});

// ==========================================
// TEST 5 — WRONG ACTION EVIDENCE
// ==========================================

test("5. Evidence from another action cannot verify success", async () => {
  const { actionId, taskId } =
    await createAction(true);

  const response = await report(actionId, {
    result: "success",

    desktop: {
      openWindows: [
        {
          app: "terminal",
          minimized: false,
          focused: true,
        },
      ],

      files: null,

      terminal: {
        lastLines: ["whoami", "user"],

        lastExecution: {
          actionId: randomUUID(),
          command: "whoami",
          success: true,
          exitCode: 0,
          output: "user",
          clear: false,
          timestamp: Date.now(),
        },
      },
    },
  });

  assert.equal(response.status, 200);

  const task =
    await Task.findById(taskId);

  const action =
    await AuditLog.findById(actionId);

  assert.equal(task?.status, "inconclusive");

  assert.equal(
    action?.verificationStatus,
    "unknown"
  );
});
