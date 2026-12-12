
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyAction } from "./verifyAction";

type Desktop = Parameters<typeof verifyAction>[1];

function makeDesktop(
  overrides: Partial<Desktop> = {}
): Desktop {
  return {
    openWindows: [],
    files: null,
    terminal: null,
    ...overrides,
  };
}

test("1. Successfully verifies opening an app", () => {
  const desktop = makeDesktop({
    openWindows: [
      {
        app: "files",
        minimized: false,
        focused: true,
      },
    ],
  });

  const result = verifyAction(
    { tool: "open_app", args: { appId: "files" } },
    desktop,
    "success"
  );

  assert.equal(result.status, "verified");
});

test("2. Rejects an app that was not opened", () => {
  const result = verifyAction(
    { tool: "open_app", args: { appId: "browser" } },
    makeDesktop(),
    "success"
  );

  assert.equal(result.status, "failed");
});

test("3. Verifies opening a folder", () => {
  const desktop = makeDesktop({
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
      selectedFile: null,
    },
  });

  const result = verifyAction(
    {
      tool: "open_folder",
      args: { path: ["Home", "Documents"] },
    },
    desktop,
    "success"
  );

  assert.equal(result.status, "verified");
});

test("4. Verifies opening an existing file", () => {
  const desktop = makeDesktop({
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
      selectedFile: "CV.pdf",
    },
  });

  const result = verifyAction(
    {
      tool: "open_file",
      args: {
        path: ["Home", "Documents"],
        fileName: "CV.pdf",
      },
    },
    desktop,
    "success"
  );

  assert.equal(result.status, "verified");
});

test("5. Rejects missing files", () => {
  const desktop = makeDesktop({
    openWindows: [
      {
        app: "files",
        minimized: false,
        focused: true,
      },
    ],
    files: {
      path: "Home/Documents",
      contents: ["CV.pdf"],
      selectedFile: null,
    },
  });

  const result = verifyAction(
    {
      tool: "open_file",
      args: {
        path: ["Home", "Documents"],
        fileName: "missing.pdf",
      },
    },
    desktop,
    "success"
  );

  assert.equal(result.status, "failed");
});

test("6. Verifies a successful terminal command", () => {
  const desktop = makeDesktop({
    openWindows: [
      {
        app: "terminal",
        minimized: false,
        focused: true,
      },
    ],
    terminal: {
      lastLines: ["$ whoami", "user"],
      lastExecution: {
        actionId: "action-123",
        command: "whoami",
        success: true,
        exitCode: 0,
        output: "user",
        clear: false,
        timestamp: Date.now(),
      },
    },
  });

  const result = verifyAction(
    {
      id: "action-123",
      tool: "run_command",
      args: { command: "whoami" },
    },
    desktop,
    "success"
  );

  assert.equal(result.status, "verified");
});

test("7. Rejects evidence from another action", () => {
  const desktop = makeDesktop({
    openWindows: [
      {
        app: "terminal",
        minimized: false,
        focused: true,
      },
    ],
    terminal: {
      lastLines: ["$ whoami", "user"],
      lastExecution: {
        actionId: "old-action",
        command: "whoami",
        success: true,
        exitCode: 0,
        output: "user",
        clear: false,
        timestamp: Date.now(),
      },
    },
  });

  const result = verifyAction(
    {
      id: "new-action",
      tool: "run_command",
      args: { command: "whoami" },
    },
    desktop,
    "success"
  );

  assert.equal(result.status, "unknown");
});

test("8. Never verifies a failed execution", () => {
  const result = verifyAction(
    {
      tool: "open_app",
      args: { appId: "files" },
    },
    makeDesktop({
      openWindows: [
        {
          app: "files",
          minimized: false,
          focused: true,
        },
      ],
    }),
    "failed"
  );

  assert.equal(result.status, "failed");
});

test("9. Never assumes task completion", () => {
  const result = verifyAction(
    {
      tool: "mark_task_complete",
      args: { summary: "Finished" },
    },
    makeDesktop(),
    "success"
  );

  assert.equal(result.status, "unknown");
});

test("10. Rejects unsupported actions", () => {
  const result = verifyAction(
    {
      tool: "delete_everything",
      args: {},
    },
    makeDesktop(),
    "success"
  );

  assert.equal(result.status, "unknown");
});
