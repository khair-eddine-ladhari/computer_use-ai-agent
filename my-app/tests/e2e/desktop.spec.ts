import { test, expect, type Page } from "@playwright/test";

// ==========================================
// TEST DATA
// ==========================================

const FILE_ACTION_ID = "507f1f77bcf86cd799439011";
const TERMINAL_ACTION_ID = "507f1f77bcf86cd799439012";
const TASK_ID = "507f1f77bcf86cd799439013";

const AGENT_INPUT_PLACEHOLDER =
  "Ask the agent to do something...";

const PREVIEW_MESSAGE =
  "Preview isn't available in this simulated desktop.";

type AgentScenario = "open-files" | "terminal";

// ==========================================
// BROWSER DIAGNOSTICS
// Runs before each test navigates to the page.
// ==========================================

test.beforeEach(async ({ page }) => {
  // JavaScript exceptions inside the browser.
  page.on("pageerror", (error) => {
    console.log("[Browser error]", error.message);
  });

  // Errors printed by the application or browser.
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.log("[Console error]", message.text());
    }
  });

  // JavaScript requests that fail before receiving
  // an HTTP response.
  page.on("requestfailed", (request) => {
    if (request.resourceType() === "script") {
      console.log(
        "[Script download failed]",
        request.url(),
        request.failure()?.errorText
      );
    }
  });

  // JavaScript requests that receive an HTTP error,
  // such as 404 or 500.
  page.on("response", (response) => {
    const isScript =
      response.request().resourceType() === "script";

    if (isScript && response.status() >= 400) {
      console.log(
        "[Script HTTP error]",
        response.status(),
        response.url()
      );
    }
  });
});

// ==========================================
// HELPERS — DOCK AND AGENT WINDOW
// ==========================================

function getDock(page: Page) {
  return page.getByRole("navigation", {
    name: "Applications",
    exact: true,
  });
}

function getDockButton(page: Page, name: string) {
  return getDock(page).getByRole("button", {
    name,
    exact: true,
  });
}

async function openAgent(page: Page) {
  await getDockButton(page, "Open Agent").click();

  await expect(
    page.getByPlaceholder(AGENT_INPUT_PLACEHOLDER, {
      exact: true,
    })
  ).toBeVisible();
}

// ==========================================
// MOCK BACKEND
//
// These browser tests use prepared API replies.
// They do not call the real AI planner.
// ==========================================

async function mockBackend(
  page: Page,
  scenario: AgentScenario
) {
  let approved = false;

  await page.route("**/api/agent/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    const respond = (
      body: Record<string, unknown>,
      status = 200
    ) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    // Conversation history.
    if (path.includes("/history/")) {
      return respond({
        messages: [],
      });
    }

    // Activity history.
    if (path.includes("/activity/")) {
      return respond({
        actions: [],
      });
    }

    // Initial agent response.
    if (
      path.endsWith("/message") &&
      request.method() === "POST"
    ) {
      const isTerminal = scenario === "terminal";

      return respond({
        taskId: TASK_ID,

        reply: {
          id: "mock-reply",
          role: "agent",
          text: isTerminal
            ? "I need your approval to run whoami."
            : "I will open the Files application.",
          timestamp: Date.now(),
        },

        toolCalls: [
          {
            id: isTerminal
              ? TERMINAL_ACTION_ID
              : FILE_ACTION_ID,

            tool: isTerminal
              ? "run_command"
              : "open_app",

            args: isTerminal
              ? { command: "whoami" }
              : { appId: "files" },

            requiresApproval: isTerminal,
          },
        ],
      });
    }

    // Human approval.
    if (path.endsWith("/approve")) {
      approved = true;

      return respond({
        ok: true,
      });
    }

    // Authorization before execution.
    if (path.endsWith("/authorize")) {
      if (scenario === "terminal" && !approved) {
        return respond(
          {
            ok: false,
            error: "Approval required",
          },
          409
        );
      }

      return respond({
        ok: true,
        taskId: TASK_ID,
        status: "running",
        blockedActionIds: [],
      });
    }

    // Prepared backend response to an action report.
    if (path.endsWith("/result")) {
      return respond({
        ok: true,
        taskId: TASK_ID,
        status: "completed",

        result:
          scenario === "terminal"
            ? "Command verified successfully."
            : "The Files application is now open.",

        error: null,
        toolCalls: [],
        blockedActionIds: [],
      });
    }

    // Unexpected requests remain visible as errors.
    return respond(
      {
        error: `Unexpected API route: ${path}`,
      },
      404
    );
  });
}

// ==========================================
// TEST 1 — OPEN AND CLOSE FILES
// ==========================================

test(
  "1. User can open and close Files",
  async ({ page }) => {
    await page.goto("/");

    const dock = getDock(page);

    const openFiles = getDockButton(
      page,
      "Open Files"
    );

    const closeFiles = getDockButton(
      page,
      "Close Files"
    );

    const documents = page.getByRole("button", {
      name: "Documents",
      exact: true,
    });

    await expect(dock).toBeVisible();

    // Open Files using its dock button.
    await openFiles.click();

    // Verify the dock state and actual window content.
    await expect(closeFiles).toBeVisible();
    await expect(documents).toBeVisible();

    // Close Files using its dock button.
    await closeFiles.click();

    await expect(openFiles).toBeVisible();
    await expect(documents).toHaveCount(0);
  }
);

// ==========================================
// TEST 2 — FILE NAVIGATION
// ==========================================

test(
  "2. User navigates to CV.pdf",
  async ({ page }) => {
    await page.goto("/");

    await getDockButton(
      page,
      "Open Files"
    ).click();

    await page.getByRole("button", {
      name: "Documents",
      exact: true,
    }).click();

    await page.getByRole("button", {
      name: "CV.pdf",
      exact: true,
    }).click();

    const previewMessage = page.getByText(
      PREVIEW_MESSAGE,
      { exact: true }
    );

    await expect(previewMessage).toBeVisible();

    await page.getByRole("button", {
      name: "Close preview",
      exact: true,
    }).click();

    await expect(previewMessage).toHaveCount(0);
  }
);

// ==========================================
// TEST 3 — AGENT OPENS FILES
// ==========================================

test(
  "3. Agent opens Files after a user instruction",
  async ({ page }) => {
    await mockBackend(page, "open-files");

    await page.goto("/");
    await openAgent(page);

    const input = page.getByPlaceholder(
      AGENT_INPUT_PLACEHOLDER,
      { exact: true }
    );

    await input.fill(
      "Open the Files application"
    );

    await page.getByRole("button", {
      name: "Send message",
      exact: true,
    }).click();

    await expect(
      getDockButton(page, "Close Files")
    ).toBeVisible();

    await expect(
      page.getByText(
        "The Files application is now open.",
        { exact: true }
      )
    ).toBeVisible();
  }
);

// ==========================================
// TEST 4 — TERMINAL APPROVAL
// ==========================================

test(
  "4. Terminal command requires approval",
  async ({ page }) => {
    await mockBackend(page, "terminal");

    await page.goto("/");
    await openAgent(page);

    const input = page.getByPlaceholder(
      AGENT_INPUT_PLACEHOLDER,
      { exact: true }
    );

    await input.fill(
      "Run whoami in the terminal"
    );

    await page.getByRole("button", {
      name: "Send message",
      exact: true,
    }).click();

    const approveButton = page.getByRole(
      "button",
      {
        name: "Approve",
        exact: true,
      }
    );

    await expect(approveButton).toBeVisible();

    // Terminal should still be closed before approval.
    await expect(
      getDockButton(page, "Open Terminal")
    ).toBeVisible();

    await approveButton.click();

    await expect(
      getDockButton(page, "Close Terminal")
    ).toBeVisible();

    await expect(
      page.getByText(
        "Command verified successfully.",
        { exact: true }
      )
    ).toBeVisible();
  }
);