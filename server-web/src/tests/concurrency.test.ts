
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

import agentRouter from "../routes/agent";
import Task from "../models/Task";
import AuditLog from "../models/AuditLog";
import Conversation from "../models/Conversation";

// ==========================================
// TEST CONFIGURATION
// ==========================================

const app = express();

app.use(express.json());
app.use("/api/agent", agentRouter);

// Unique database for this test run.
// Never connect tests to the development DB.
const TEST_DB =
  "computer_agent_test_" +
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

  console.log(
    `Connected to isolated test database: ${TEST_DB}`
  );
});

// Delete only the unique database created
// by this test run.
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

// Reset collections before each test.
beforeEach(async () => {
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
  options: {
    requiresApproval?: boolean;
    maxSteps?: number;
    status?: "running" | "waiting_approval";
    taskId?: string;
  } = {}
) {
  let task;

  if (options.taskId) {
    task = await Task.findById(options.taskId);
    assert.ok(task);
  } else {
    task = await Task.create({
      sessionId: "test-session",
      goal: "Test computer actions",
      status: options.status ?? "running",
      maxSteps: options.maxSteps ?? 10,
      currentStep: 0,
      batchNumber: 0,
    });
  }

  const action = await AuditLog.create({
    sessionId: task.sessionId,
    taskId: String(task._id),
    batchNumber: task.batchNumber,

    tool: options.requiresApproval
      ? "run_command"
      : "open_app",

    args: options.requiresApproval
      ? { command: "whoami" }
      : { appId: "files" },

    result: "pending",
    requiresApproval:
      options.requiresApproval ?? false,
    approved: false,
    timestamp: Date.now(),
  });

  return {
    taskId: String(task._id),
    actionId: String(action._id),
  };
}

function authorize(actionId: string) {
  return request(app).post(
    `/api/agent/actions/${actionId}/authorize`
  );
}

function approve(actionId: string) {
  return request(app).post(
    `/api/agent/actions/${actionId}/approve`
  );
}

function reject(actionId: string) {
  return request(app).post(
    `/api/agent/actions/${actionId}/reject`
  );
}

// ==========================================
// TEST 1 — DUPLICATE AUTHORIZATION
// ==========================================

test(
  "1. Same action cannot execute twice",
  async () => {
    const { taskId, actionId } =
      await createAction();

    const responses = await Promise.all([
      authorize(actionId),
      authorize(actionId),
    ]);

    const statuses = responses
      .map((r) => r.status)
      .sort((a, b) => a - b);

    assert.deepEqual(statuses, [200, 409]);

    const action =
      await AuditLog.findById(actionId);

    const task =
      await Task.findById(taskId);

    assert.equal(
      action?.result,
      "executing"
    );

    assert.equal(task?.currentStep, 1);
  }
);

// ==========================================
// TEST 2 — CONCURRENT TASKS
// ==========================================

test(
  "2. Independent tasks execute concurrently",
  async () => {
    const first = await createAction();
    const second = await createAction();

    const responses = await Promise.all([
      authorize(first.actionId),
      authorize(second.actionId),
    ]);

    assert.ok(
      responses.every((r) => r.status === 200)
    );

    const firstTask =
      await Task.findById(first.taskId);

    const secondTask =
      await Task.findById(second.taskId);

    assert.equal(
      firstTask?.currentStep,
      1
    );

    assert.equal(
      secondTask?.currentStep,
      1
    );
  }
);

// ==========================================
// TEST 3 — HUMAN APPROVAL
// ==========================================

test(
  "3. Terminal action requires approval",
  async () => {
    const { actionId } = await createAction({
      requiresApproval: true,
      status: "waiting_approval",
    });

    const beforeApproval =
      await authorize(actionId);

    assert.equal(
      beforeApproval.status,
      409
    );

    const approval =
      await approve(actionId);

    assert.equal(approval.status, 200);

    const afterApproval =
      await authorize(actionId);

    assert.equal(
      afterApproval.status,
      200
    );

    const action =
      await AuditLog.findById(actionId);

    assert.equal(
      action?.approved,
      true
    );

    assert.equal(
      action?.result,
      "executing"
    );
  }
);

// ==========================================
// TEST 4 — REJECTION
// ==========================================

test(
  "4. Rejected action cannot execute",
  async () => {
    const { actionId } = await createAction({
      requiresApproval: true,
      status: "waiting_approval",
    });

    const rejection =
      await reject(actionId);

    assert.equal(
      rejection.status,
      200
    );

    const authorization =
      await authorize(actionId);

    assert.equal(
      authorization.status,
      409
    );

    const action =
      await AuditLog.findById(actionId);

    assert.equal(
      action?.result,
      "blocked"
    );

    assert.equal(
      action?.approved,
      false
    );
  }
);

// ==========================================
// TEST 5 — EXECUTION LIMIT
// ==========================================

test(
  "5. Execution limit cannot be exceeded",
  async () => {
    const first = await createAction({
      maxSteps: 1,
    });

    const second = await createAction({
      taskId: first.taskId,
    });

    const responses = await Promise.all([
      authorize(first.actionId),
      authorize(second.actionId),
    ]);

    const statuses = responses
      .map((r) => r.status)
      .sort((a, b) => a - b);

    assert.deepEqual(
      statuses,
      [200, 409]
    );

    const task =
      await Task.findById(first.taskId);

    assert.equal(
      task?.currentStep,
      1
    );

    const actions = await AuditLog.find({
      taskId: first.taskId,
    });

    const executingCount = actions.filter(
      (a) => a.result === "executing"
    ).length;

    const blockedCount = actions.filter(
      (a) => a.result === "blocked"
    ).length;

    assert.equal(executingCount, 1);
    assert.equal(blockedCount, 1);
  }
);

// ==========================================
// TEST 6 — UNAUTHORIZED RESULT
// ==========================================

test(
  "6. Cannot report success without authorization",
  async () => {
    const { actionId } =
      await createAction();

    const response = await request(app)
      .post(
        `/api/agent/actions/${actionId}/result`
      )
      .send({
        result: "success",
        message: "Application opened",

        desktop: {
          openWindows: [
            {
              app: "files",
              minimized: false,
              focused: true,
            },
          ],

          files: null,
          terminal: null,
        },
      });

    assert.equal(response.status, 409);

    const action =
      await AuditLog.findById(actionId);

    assert.equal(
      action?.result,
      "pending"
    );

    assert.equal(
      action?.verificationStatus,
      undefined
    );
  }
);
