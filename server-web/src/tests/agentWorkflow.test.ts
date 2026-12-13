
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
// CONFIGURATION
// ==========================================

const app = express();

app.use(express.json());
app.use("/api/agent", agentRouter);

const TEST_DB =
  "computer_agent_workflow_test_" +
  randomUUID().replace(/-/g, "");

const TEST_URI =
  `mongodb://127.0.0.1:27017/${TEST_DB}`;

const originalFetch = globalThis.fetch;

type MockToolCall = {
  tool: string;
  args: Record<string, unknown>;
};

// ==========================================
// MOCK AI RESPONSES
// ==========================================

function mockAgent(toolCalls: MockToolCall[]) {
  globalThis.fetch = async (input) => {
    const url = String(input);

    if (!url.endsWith("/api/agent/message")) {
      throw new Error(
        `Unexpected fetch: ${url}`
      );
    }

    return new Response(
      JSON.stringify({
        reply: {
          id: randomUUID(),
          role: "agent",
          text:
            "I will perform the requested actions.",
          timestamp: Date.now(),
        },

        toolCalls,
        messageType: "task",
      }),
      {
        status: 200,

        headers: {
          "Content-Type": "application/json",
        },
      }
    );
  };
}

// ==========================================
// DATABASE LIFECYCLE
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
    "Workflow test database connected"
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
  await Promise.all([
    Task.deleteMany({}),
    AuditLog.deleteMany({}),
    Conversation.deleteMany({}),
  ]);
});

// ==========================================
// AUTHENTICATED API HELPERS
// ==========================================

function sendMessage(text: string) {
  return authenticatedRequest(app)
    .post("/api/agent/message")
    .send({
      text,
      sessionId: "workflow-session",

      desktop: {
        openWindows: [],
        files: null,
        terminal: null,
      },
    });
}

function authorize(id: string) {
  return authenticatedRequest(app).post(
    `/api/agent/actions/${id}/authorize`
  );
}

function approve(id: string) {
  return authenticatedRequest(app).post(
    `/api/agent/actions/${id}/approve`
  );
}

function reportResult(
  id: string,
  desktop: Record<string, unknown>
) {
  return authenticatedRequest(app)
    .post(`/api/agent/actions/${id}/result`)
    .send({
      result: "success",
      message: "Action executed",
      desktop,
    });
}

function filesDesktop(
  path = "Home/Documents",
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
      path,
      contents: ["CV.pdf", "report.docx"],
      selectedFile,
    },

    terminal: null,
  };
}

// ==========================================
// TEST 1 — COMPLETE MULTI-ACTION WORKFLOW
// ==========================================

test(
  "1. Multi-action task completes after verification",
  async () => {
    mockAgent([
      {
        tool: "open_app",
        args: {
          appId: "files",
        },
      },
      {
        tool: "open_folder",
        args: {
          path: ["Home", "Documents"],
        },
      },
      {
        tool: "open_file",
        args: {
          path: ["Home", "Documents"],
          fileName: "CV.pdf",
        },
      },
    ]);

    // Step 1: User requests a task.

    const message = await sendMessage(
      "Open Documents and select CV.pdf"
    );

    assert.equal(message.status, 200);

    const { taskId, toolCalls } = message.body;

    assert.equal(toolCalls.length, 3);

    let task = await Task.findById(taskId);

    assert.equal(task?.status, "running");
    assert.equal(task?.ownerId, TEST_OWNER);

    // Step 2: Execute simulated frontend actions.

    const snapshots = [
      filesDesktop("Home"),
      filesDesktop("Home/Documents"),
      filesDesktop(
        "Home/Documents",
        "CV.pdf"
      ),
    ];

    for (let i = 0; i < toolCalls.length; i++) {
      const id = toolCalls[i].id;

      const authorization =
        await authorize(id);

      assert.equal(
        authorization.status,
        200
      );

      const result = await reportResult(
        id,
        snapshots[i]
      );

      assert.equal(result.status, 200);

      if (i < toolCalls.length - 1) {
        assert.notEqual(
          result.body.status,
          "completed"
        );
      }
    }

    // Step 3: Verify MongoDB state.

    task = await Task.findById(taskId);

    assert.equal(task?.status, "completed");
    assert.equal(task?.currentStep, 3);
    assert.equal(task?.ownerId, TEST_OWNER);

    const logs = await AuditLog.find({
      taskId,
    });

    assert.equal(logs.length, 3);

    assert.ok(
      logs.every(
        (log) =>
          log.result === "success" &&
          log.verificationStatus === "verified"
      )
    );

    assert.ok(
      logs.every(
        (log) => log.ownerId === TEST_OWNER
      )
    );

    // Step 4: Verify conversation history.

    const conversation =
      await Conversation.findOne({
        ownerId: TEST_OWNER,
        sessionId: "workflow-session",
      });

    assert.ok(conversation);

    assert.ok(
      conversation.messages.some(
        (m) =>
          m.role === "agent" &&
          m.text === task?.result
      ),

      "Final conversation message must match the verified task result"
    );
  }
);

// ==========================================
// TEST 2 — APPROVED TERMINAL WORKFLOW
// ==========================================

test(
  "2. Terminal workflow requires approval",
  async () => {
    mockAgent([
      {
        tool: "run_command",
        args: {
          command: "whoami",
        },
      },
    ]);

    const message = await sendMessage(
      "Run whoami in the terminal"
    );

    assert.equal(message.status, 200);

    const { taskId, toolCalls } = message.body;

    assert.equal(toolCalls.length, 1);

    assert.equal(
      toolCalls[0].requiresApproval,
      true
    );

    const id = toolCalls[0].id;

    // Execution must fail before approval.

    const denied = await authorize(id);

    assert.equal(denied.status, 409);

    let task = await Task.findById(taskId);

    assert.equal(
      task?.status,
      "waiting_approval"
    );

    assert.equal(task?.ownerId, TEST_OWNER);

    // Human approval.

    const approval = await approve(id);

    assert.equal(approval.status, 200);

    const authorized = await authorize(id);

    assert.equal(authorized.status, 200);

    // Simulate frontend terminal result.

    const result = await reportResult(id, {
      openWindows: [
        {
          app: "terminal",
          minimized: false,
          focused: true,
        },
      ],

      files: null,

      terminal: {
        lastLines: ["$ whoami", "user"],

        lastExecution: {
          actionId: id,
          command: "whoami",
          success: true,
          exitCode: 0,
          output: "user",
          clear: false,
          timestamp: Date.now(),
        },
      },
    });

    assert.equal(result.status, 200);

    task = await Task.findById(taskId);

    assert.equal(task?.status, "completed");

    const log = await AuditLog.findById(id);

    assert.equal(log?.approved, true);

    assert.equal(
      log?.verificationStatus,
      "verified"
    );

    assert.equal(log?.ownerId, TEST_OWNER);
  }
);

// ==========================================
// TEST 3 — CHAT WITHOUT DESKTOP ACTIONS
// ==========================================

test(
  "3. Chat response does not create executable actions",
  async () => {
    mockAgent([]);

    const message = await sendMessage(
      "Hello, how are you?"
    );

    assert.equal(message.status, 200);

    assert.equal(
      message.body.toolCalls.length,
      0
    );

    const task = await Task.findById(
      message.body.taskId
    );

    assert.equal(task?.status, "completed");
    assert.equal(task?.ownerId, TEST_OWNER);

    const logs = await AuditLog.find({
      taskId: message.body.taskId,
    });

    assert.equal(logs.length, 0);
  }
);
