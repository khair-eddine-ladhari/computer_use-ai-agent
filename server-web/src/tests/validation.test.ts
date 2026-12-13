
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agentMessageSchema,
  agentResponseSchema,
  toolCallSchema,
  desktopSchema,
} from "../schemas/agent";

// ==========================================
// VALID TEST DATA
// ==========================================

const validDesktop = {
  openWindows: [],
  files: null,
  terminal: null,
};

const validMessage = {
  text: "Open the Files application",
  sessionId: "test-session",
  desktop: validDesktop,
};

const validTool = {
  tool: "open_app",
  args: {
    appId: "files",
  },
};

const validResponse = {
  reply: {
    id: "test-reply",
    role: "agent",
    text: "I will open Files.",
    timestamp: Date.now(),
  },

  toolCalls: [validTool],
  messageType: "task",
};

// ==========================================
// TEST 1 — VALID USER MESSAGE
// ==========================================

test("1. Valid user message is accepted", () => {
  const result =
    agentMessageSchema.safeParse(validMessage);

  assert.equal(result.success, true);
});

// ==========================================
// TEST 2 — INVALID MESSAGE TYPES
// ==========================================

test("2. Invalid message types are rejected", () => {
  const result = agentMessageSchema.safeParse({
    text: 12345,
    sessionId: null,
    desktop: "invalid",
  });

  assert.equal(result.success, false);
});

// ==========================================
// TEST 3 — MESSAGE LENGTH
// ==========================================

test("3. Empty and oversized messages are rejected", () => {
  for (const text of [
    "",
    "   ",
    "A".repeat(2001),
  ]) {
    const result = agentMessageSchema.safeParse({
      ...validMessage,
      text,
    });

    assert.equal(result.success, false);
  }
});

// ==========================================
// TEST 4 — INVALID SESSION AND FAKE OWNER
// ==========================================

test("4. Invalid sessions are rejected and client ownerId is removed", () => {
  const invalid = agentMessageSchema.safeParse({
    ...validMessage,
    sessionId: "../../invalid",
  });

  assert.equal(invalid.success, false);

  const parsed = agentMessageSchema.parse({
    ...validMessage,
    ownerId: "fake-owner",
  });

  assert.equal("ownerId" in parsed, false);
});

// ==========================================
// TEST 5 — DESKTOP SNAPSHOT
// ==========================================

test("5. Invalid desktop evidence is rejected", () => {
  const result = desktopSchema.safeParse({
    openWindows: [
      {
        app: "unknown-app",
        minimized: "false",
        focused: true,
      },
    ],
    files: null,
    terminal: null,
  });

  assert.equal(result.success, false);
});

// ==========================================
// TEST 6 — SUPPORTED TOOLS
// ==========================================

test("6. Supported desktop tools are accepted", () => {
  const calls = [
    {
      tool: "open_app",
      args: { appId: "files" },
    },
    {
      tool: "close_app",
      args: { appId: "browser" },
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
    {
      tool: "run_command",
      args: {
        command: "whoami",
      },
    },
  ];

  for (const call of calls) {
    assert.equal(
      toolCallSchema.safeParse(call).success,
      true
    );
  }
});

// ==========================================
// TEST 7 — UNSUPPORTED COMMANDS
// ==========================================

test("7. Unsupported terminal commands are rejected", () => {
  const result = toolCallSchema.safeParse({
    tool: "run_command",
    args: {
      command: "unsupported-command",
    },
  });

  assert.equal(result.success, false);
});

// ==========================================
// TEST 8 — INVALID FILE PATH
// ==========================================

test("8. Unsafe file path segments are rejected", () => {
  const result = toolCallSchema.safeParse({
    tool: "open_file",
    args: {
      path: ["Home", "..", ".."],
      fileName: "private.txt",
    },
  });

  assert.equal(result.success, false);
});

// ==========================================
// TEST 9 — UNKNOWN TOOLS AND ARGUMENTS
// ==========================================

test("9. Unknown tools and extra arguments are rejected", () => {
  const calls = [
    {
      tool: "unknown_tool",
      args: {},
    },
    {
      tool: "open_app",
      args: {
        appId: "files",
        requiresApproval: false,
      },
    },
  ];

  for (const call of calls) {
    assert.equal(
      toolCallSchema.safeParse(call).success,
      false
    );
  }
});

// ==========================================
// TEST 10 — AI RESPONSE VALIDATION
// ==========================================

test("10. Invalid AI plans are rejected", () => {
  assert.equal(
    agentResponseSchema.safeParse(
      validResponse
    ).success,
    true
  );

  const invalidResponses = [
    {
      ...validResponse,
      toolCalls: [
        {
          tool: "unknown_tool",
          args: {},
        },
      ],
    },

    {
      ...validResponse,
      messageType: "chat",
      toolCalls: [validTool],
    },

    {
      ...validResponse,
      toolCalls: "invalid",
    },
  ];

  for (const response of invalidResponses) {
    assert.equal(
      agentResponseSchema.safeParse(response)
        .success,
      false
    );
  }
});
