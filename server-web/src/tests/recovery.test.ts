
import {
  before,
  after,
  beforeEach,
  afterEach,
  test,
} from "node:test";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express from "express";
import mongoose from "mongoose";

import {
  authenticatedRequest,
  TEST_OWNER,
} from "./testAuth";

import agentRouter from "../routes/agent";
import Task from "../models/Task";
import AuditLog from "../models/AuditLog";
import Conversation from "../models/Conversation";

// ==========================================
// ISOLATED TEST DATABASE
// ==========================================

const app = express();

app.use(express.json());
app.use("/api/agent", agentRouter);

const TEST_DB =
  "computer_agent_recovery_test_" +
  randomUUID().replace(/-/g, "");

const TEST_URI =
  `mongodb://127.0.0.1:27017/${TEST_DB}`;

const originalFetch = globalThis.fetch;

type ToolCall = {
  tool: string;
  args: Record<string, unknown>;
};

type MockMode =
  | "normal"
  | "no_correction"
  | "service_error";

const initialCalls: ToolCall[] = [
  {
    tool: "open_app",
    args: {
      appId: "files",
    },
  },
  {
    tool: "open_file",
    args: {
      path: ["Home", "Documents"],
      fileName: "CV.pdf",
    },
  },
];

const correctiveCalls: ToolCall[] = [
  {
    tool: "open_file",
    args: {
      path: ["Home", "Documents"],
      fileName: "CV.pdf",
    },
  },
];

const correctionRequests: Array<{
  originalGoal: string;

  actionResults: Array<{
    tool: string;
    result: string;
    verificationStatus?: string;
  }>;
}> = [];

// ==========================================
// MOCK CREWAI API
// ==========================================

function jsonResponse(
  data: unknown,
  status = 200
): Response {
  return new Response(
    JSON.stringify(data),
    {
      status,

      headers: {
        "Content-Type": "application/json",
      },
    }
  );
}

function mockAgent(
  mode: MockMode = "normal"
) {
  globalThis.fetch = async (input, init) => {
    const url = String(input);

    if (url.endsWith("/api/agent/message")) {
      return jsonResponse({
        reply: {
          id: randomUUID(),
          role: "agent",
          text:
            "I will open the requested file.",
          timestamp: Date.now(),
        },

        toolCalls: initialCalls,
        messageType: "task",
      });
    }

    if (
      url.endsWith("/api/agent/correction")
    ) {
      const body = JSON.parse(
        String(init?.body ?? "{}")
      );

      correctionRequests.push(body);

      if (mode === "service_error") {
        return jsonResponse(
          {
            detail: "AI service unavailable",
          },
          503
        );
      }

      return jsonResponse({
        reply: {
          id: randomUUID(),
          role: "agent",

          text:
            mode === "no_correction"
              ? "I cannot correct this failure."
              : "I will retry the failed action.",

          timestamp: Date.now(),
        },

        toolCalls:
          mode === "no_correction"
            ? []
            : correctiveCalls,

        messageType: "task",
      });
    }

    throw new Error(
      `Unexpected AI request: ${url}`
    );
  };
}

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
    "Recovery test database connected"
  );
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

after(async () => {
  globalThis.fetch = originalFetch;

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
  correctionRequests.length = 0;

  await Promise.all([
    Task.deleteMany({}),
    AuditLog.deleteMany({}),
    Conversation.deleteMany({}),
  ]);
});

// ==========================================
// AUTHENTICATED API HELPERS
// ==========================================

async function startTask() {
  const response =
    await authenticatedRequest(app)
      .post("/api/agent/message")
      .send({
        text: "Open CV.pdf",
        sessionId: "recovery-session",

        desktop: {
          openWindows: [],
          files: null,
          terminal: null,
        },
      });

  assert.equal(response.status, 200);

  assert.equal(
    response.body.toolCalls.length,
    2
  );

  const task = await Task.findById(
    response.body.taskId
  );

  assert.equal(task?.ownerId, TEST_OWNER);

  return response.body as {
    taskId: string;

    toolCalls: Array<{
      id: string;
      tool: string;
      requiresApproval: boolean;
    }>;
  };
}

function authorize(id: string) {
  return authenticatedRequest(app).post(
    `/api/agent/actions/${id}/authorize`
  );
}

function report(
  id: string,
  status: "success" | "failed",
  desktop: Record<string, unknown>
) {
  return authenticatedRequest(app)
    .post(`/api/agent/actions/${id}/result`)
    .send({
      result: status,

      message:
        status === "success"
          ? "Action executed"
          : "File opening failed",

      desktop,
    });
}

function desktop(
  selectedFile: string | null = null
) {
  return {
    openWindows: [
      {
        app: "files",
        minimized: false,
        focused: true,
      },
    ],

    files: {
      path: "Home/Documents",
      contents: ["CV.pdf", "report.docx"],
      selectedFile,
    },

    terminal: null,
  };
}

// Execute a successful action,
// then simulate failure of the second action.

async function createFailure() {
  const started = await startTask();

  const firstId = started.toolCalls[0].id;
  const failedId = started.toolCalls[1].id;

  const firstAuth =
    await authorize(firstId);

  assert.equal(firstAuth.status, 200);

  const firstResult = await report(
    firstId,
    "success",
    desktop()
  );

  assert.equal(firstResult.status, 200);

  const secondAuth =
    await authorize(failedId);

  assert.equal(secondAuth.status, 200);

  const failedResult = await report(
    failedId,
    "failed",
    desktop()
  );

  assert.equal(failedResult.status, 200);

  return {
    ...started,
    firstId,
    failedId,
    failedResult,
  };
}

// ==========================================
// TEST 1 — SUCCESSFUL ERROR RECOVERY
// ==========================================

test(
  "1. Failed action triggers correction and recovery",
  async () => {
    mockAgent();

    const flow = await createFailure();

    assert.equal(
      correctionRequests.length,
      1
    );

    assert.equal(
      flow.failedResult.body.toolCalls.length,
      1
    );

    const correction =
      flow.failedResult.body.toolCalls[0];

    assert.equal(
      correction.tool,
      "open_file"
    );

    let task = await Task.findById(
      flow.taskId
    );

    assert.equal(task?.batchNumber, 1);
    assert.equal(task?.status, "running");
    assert.equal(task?.ownerId, TEST_OWNER);

    // Execute the corrective action.

    const authorization = await authorize(
      correction.id
    );

    assert.equal(authorization.status, 200);

    const result = await report(
      correction.id,
      "success",
      desktop("CV.pdf")
    );

    assert.equal(result.status, 200);

    assert.equal(
      result.body.status,
      "completed"
    );

    task = await Task.findById(flow.taskId);

    assert.equal(task?.status, "completed");
    assert.equal(task?.currentStep, 3);
    assert.equal(task?.batchNumber, 1);
    assert.equal(task?.agentCallCount, 2);
    assert.equal(task?.reviewCount, 1);

    const logs = await AuditLog.find({
      taskId: flow.taskId,
    });

    assert.equal(logs.length, 3);

    // Corrective actions must have the same owner.

    assert.ok(
      logs.every(
        (log) => log.ownerId === TEST_OWNER
      )
    );

    assert.equal(
      logs.filter(
        (log) =>
          log.result === "success" &&
          log.verificationStatus === "verified"
      ).length,
      2
    );

    assert.equal(
      logs.filter(
        (log) => log.result === "failed"
      ).length,
      1
    );
  }
);

// ==========================================
// TEST 2 — DO NOT REPEAT VERIFIED ACTIONS
// ==========================================

test(
  "2. Recovery does not duplicate successful actions",
  async () => {
    mockAgent();

    const flow = await createFailure();

    assert.equal(
      correctionRequests.length,
      1
    );

    const requestBody =
      correctionRequests[0];

    assert.equal(
      requestBody.originalGoal,
      "Open CV.pdf"
    );

    // Correction service receives verified
    // and failed action evidence.

    assert.ok(
      requestBody.actionResults.some(
        (a) =>
          a.tool === "open_app" &&
          a.result === "success" &&
          a.verificationStatus === "verified"
      )
    );

    assert.ok(
      requestBody.actionResults.some(
        (a) =>
          a.tool === "open_file" &&
          a.result === "failed"
      )
    );

    // Only failed action is retried.

    const corrections =
      flow.failedResult.body.toolCalls;

    assert.equal(corrections.length, 1);

    assert.equal(
      corrections[0].tool,
      "open_file"
    );

    const logs = await AuditLog.find({
      taskId: flow.taskId,
    });

    assert.equal(
      logs.filter(
        (log) => log.tool === "open_app"
      ).length,
      1
    );

    assert.equal(
      logs.filter(
        (log) => log.tool === "open_file"
      ).length,
      2
    );

    assert.equal(
      logs.filter(
        (log) => log.batchNumber === 1
      ).length,
      1
    );

    assert.ok(
      logs.every(
        (log) => log.ownerId === TEST_OWNER
      )
    );
  }
);

// ==========================================
// TEST 3 — NO CORRECTION AVAILABLE
// ==========================================

test(
  "3. Task becomes inconclusive without correction",
  async () => {
    mockAgent("no_correction");

    const flow = await createFailure();

    assert.equal(
      correctionRequests.length,
      1
    );

    assert.equal(
      flow.failedResult.body.toolCalls.length,
      0
    );

    const task = await Task.findById(
      flow.taskId
    );

    assert.equal(
      task?.status,
      "inconclusive"
    );

    assert.equal(task?.currentStep, 2);
    assert.equal(task?.agentCallCount, 2);

    assert.notEqual(
      task?.status,
      "completed"
    );
  }
);

// ==========================================
// TEST 4 — CORRECTION SERVICE ERROR
// ==========================================

test(
  "4. AI correction failure does not report success",
  async () => {
    mockAgent("service_error");

    const flow = await createFailure();

    assert.equal(
      correctionRequests.length,
      1
    );

    assert.equal(
      flow.failedResult.body.toolCalls.length,
      0
    );

    const task = await Task.findById(
      flow.taskId
    );

    assert.equal(task?.status, "failed");

    assert.match(
      task?.error ?? "",
      /correction failed|HTTP 503/i
    );

    assert.notEqual(
      task?.status,
      "completed"
    );

    const logs = await AuditLog.find({
      taskId: flow.taskId,
    });

    // No additional corrective actions created.

    assert.equal(logs.length, 2);
  }
);
