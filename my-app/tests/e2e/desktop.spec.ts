
import {
  test,
  expect,
  type Page,
} from "@playwright/test";

// ==========================================
// TEST DATA
// ==========================================

const FILE_ACTION_ID =
  "507f1f77bcf86cd799439011";

const TERMINAL_ACTION_ID =
  "507f1f77bcf86cd799439012";

const TASK_ID =
  "507f1f77bcf86cd799439013";

const TEST_USER = {
  id: "507f1f77bcf86cd799439099",
  name: "Browser Test",
  email: "browser@example.com",
};

const TEST_PASSWORD =
  "BrowserDemoPassword2026!";

const TEST_TOKEN = "mock-browser-jwt";

const AGENT_INPUT_PLACEHOLDER =
  "Ask the agent to do something...";

const PREVIEW_MESSAGE =
  "Preview isn't available in this simulated desktop.";

type AgentScenario =
  | "open-files"
  | "terminal";

// ==========================================
// BROWSER DIAGNOSTICS
// ==========================================

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    console.log(
      "[Browser error]",
      error.message
    );
  });

  page.on("console", (message) => {
    if (message.type() === "error") {
      console.log(
        "[Console error]",
        message.text()
      );
    }
  });

  page.on("requestfailed", (request) => {
    if (
      request.resourceType() === "script"
    ) {
      console.log(
        "[Script download failed]",
        request.url(),
        request.failure()?.errorText
      );
    }
  });

  page.on("response", (response) => {
    const isScript =
      response.request().resourceType() ===
      "script";

    if (
      isScript &&
      response.status() >= 400
    ) {
      console.log(
        "[Script HTTP error]",
        response.status(),
        response.url()
      );
    }
  });
});

// ==========================================
// MOCK CORS HEADERS
// ==========================================

const corsHeaders = {
  "access-control-allow-origin": "*",

  "access-control-allow-methods":
    "GET, POST, OPTIONS",

  "access-control-allow-headers":
    "Content-Type, Authorization",
};

// ==========================================
// MOCK AUTHENTICATION
// ==========================================

async function mockAuthentication(
  page: Page
) {
  // ==========================================
  // MOCK LOGIN
  // ==========================================

  await page.route(
    "**/api/auth/login",
    async (route) => {
      const request = route.request();

      if (request.method() === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: corsHeaders,
        });
      }

      const body = request.postDataJSON();

      if (
        body.email !== TEST_USER.email ||
        body.password !== TEST_PASSWORD
      ) {
        return route.fulfill({
          status: 401,
          headers: corsHeaders,
          contentType: "application/json",

          body: JSON.stringify({
            error: "Invalid email or password",
          }),
        });
      }

      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",

        body: JSON.stringify({
          message: "Login successful",
          token: TEST_TOKEN,
          user: TEST_USER,
        }),
      });
    }
  );

  // ==========================================
  // MOCK SESSION VERIFICATION
  // ==========================================

  await page.route(
    "**/api/auth/me",
    async (route) => {
      const request = route.request();

      if (request.method() === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: corsHeaders,
        });
      }

      const authorization =
        request.headers()["authorization"];

      if (
        authorization !== `Bearer ${TEST_TOKEN}`
      ) {
        return route.fulfill({
          status: 401,
          headers: corsHeaders,
          contentType: "application/json",

          body: JSON.stringify({
            error: "Invalid or expired token",
          }),
        });
      }

      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",

        body: JSON.stringify({
          authenticated: true,
          userId: TEST_USER.id,
          role: "user",
        }),
      });
    }
  );
}

// ==========================================
// DESKTOP HELPERS
// ==========================================

function getDock(page: Page) {
  return page.getByRole("navigation", {
    name: "Applications",
    exact: true,
  });
}

function getDockButton(
  page: Page,
  name: string
) {
  return getDock(page).getByRole(
    "button",
    {
      name,
      exact: true,
    }
  );
}

// ==========================================
// LOGIN BEFORE EACH DESKTOP TEST
// ==========================================

async function loginToDesktop(
  page: Page
) {
  await mockAuthentication(page);

  await page.goto("/");

  // The desktop must not be available
  // before authentication.

  await expect(
    getDock(page)
  ).toHaveCount(0);

  await expect(
    page.getByRole("button", {
      name: "Sign in",
      exact: true,
    })
  ).toBeVisible();

  // Enter test credentials.

  await page.getByLabel(
    "Email address",
    { exact: true }
  ).fill(TEST_USER.email);

  await page.getByLabel(
    "Password",
    { exact: true }
  ).fill(TEST_PASSWORD);

  await page.getByRole("button", {
    name: "Sign in",
    exact: true,
  }).click();

  // Desktop becomes available after login.

  await expect(
    getDock(page)
  ).toBeVisible();
}

async function openAgent(page: Page) {
  await expect(
    page.getByPlaceholder(
      AGENT_INPUT_PLACEHOLDER,
      { exact: true }
    )
  ).toBeVisible();
}

// ==========================================
// MOCK AGENT BACKEND
// ==========================================

async function mockBackend(
  page: Page,
  scenario: AgentScenario
) {
  let approved = false;

  await page.route(
    "**/api/agent/**",
    async (route) => {
      const request = route.request();

      const url = new URL(
        request.url()
      );

      const path = url.pathname;

      // Handle browser CORS preflight.

      if (request.method() === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: corsHeaders,
        });
      }

      const respond = (
        body: Record<string, unknown>,
        status = 200
      ) =>
        route.fulfill({
          status,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify(body),
        });

      // Verify that the frontend sends
      // the authentication token.

      expect(
        request.headers()["authorization"]
      ).toBe(`Bearer ${TEST_TOKEN}`);

      // ==================================
      // CONVERSATION HISTORY
      // ==================================

      if (path.includes("/history/")) {
        return respond({
          messages: [],
        });
      }

      // ==================================
      // ACTIVITY HISTORY
      // ==================================

      if (path.includes("/activity/")) {
        return respond({
          actions: [],
        });
      }

      // ==================================
      // INITIAL AGENT RESPONSE
      // ==================================

      if (
        path.endsWith("/message") &&
        request.method() === "POST"
      ) {
        const isTerminal =
          scenario === "terminal";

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

              requiresApproval:
                isTerminal,
            },
          ],
        });
      }

      // ==================================
      // HUMAN APPROVAL
      // ==================================

      if (path.endsWith("/approve")) {
        approved = true;

        return respond({
          ok: true,
        });
      }

      // ==================================
      // EXECUTION AUTHORIZATION
      // ==================================

      if (path.endsWith("/authorize")) {
        if (
          scenario === "terminal" &&
          !approved
        ) {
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

      // ==================================
      // ACTION EXECUTION RESULT
      // ==================================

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

      return respond(
        {
          error:
            `Unexpected API route: ${path}`,
        },
        404
      );
    }
  );
}

// ==========================================
// TEST 1 — OPEN AND CLOSE FILES
// ==========================================

test(
  "1. User can open and close Files",
  async ({ page }) => {
    await loginToDesktop(page);

    const dock = getDock(page);

    const openFiles = getDockButton(
      page,
      "Open Files"
    );

    const closeFiles = getDockButton(
      page,
      "Close Files"
    );

    const documents = page.getByRole(
      "button",
      {
        name: "Documents",
        exact: true,
      }
    );

    await expect(dock).toBeVisible();

    // Open Files.

    await openFiles.click();

    await expect(
      closeFiles
    ).toBeVisible();

    await expect(
      documents
    ).toBeVisible();

    // Close Files.

    await closeFiles.click();

    await expect(
      openFiles
    ).toBeVisible();

    await expect(
      documents
    ).toHaveCount(0);
  }
);

// ==========================================
// TEST 2 — FILE NAVIGATION
// ==========================================

test(
  "2. User navigates to CV.pdf",
  async ({ page }) => {
    await loginToDesktop(page);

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

    const previewMessage =
      page.getByText(
        PREVIEW_MESSAGE,
        { exact: true }
      );

    await expect(
      previewMessage
    ).toBeVisible();

    await page.getByRole("button", {
      name: "Close preview",
      exact: true,
    }).click();

    await expect(
      previewMessage
    ).toHaveCount(0);
  }
);

// ==========================================
// TEST 3 — AGENT OPENS FILES
// ==========================================

test(
  "3. Agent opens Files after a user instruction",
  async ({ page }) => {
    await mockBackend(
      page,
      "open-files"
    );

    await loginToDesktop(page);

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
      getDockButton(
        page,
        "Close Files"
      )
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
    await mockBackend(
      page,
      "terminal"
    );

    await loginToDesktop(page);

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

    const approveButton =
      page.getByRole("button", {
        name: "Approve",
        exact: true,
      });

    await expect(
      approveButton
    ).toBeVisible();

    // Terminal must remain closed
    // before human approval.

    await expect(
      getDockButton(
        page,
        "Open Terminal"
      )
    ).toBeVisible();

    await approveButton.click();

    await expect(
      getDockButton(
        page,
        "Close Terminal"
      )
    ).toBeVisible();

    await expect(
      page.getByText(
        "Command verified successfully.",
        { exact: true }
      )
    ).toBeVisible();
  }
);

// ==========================================
// TEST 5 — SESSION PERSISTENCE
// ==========================================

test(
  "5. User remains authenticated after refreshing",
  async ({ page }) => {
    await mockBackend(page, "open-files");

    await loginToDesktop(page);

    const agentInput = page.getByPlaceholder(
      AGENT_INPUT_PLACEHOLDER,
      { exact: true }
    );

    await expect(agentInput).toBeVisible();

    const savedSession = await page.evaluate(
      () =>
        sessionStorage.getItem(
          "computer-agent-auth"
        )
    );

    expect(savedSession).not.toBeNull();

    // Refresh and verify authentication.

    const verification = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/auth/me") &&
        response.request().method() === "GET"
    );

    await page.reload();

    const response = await verification;

    expect(response.status()).toBe(200);

    await expect(getDock(page)).toBeVisible();

    // Agent must automatically open again.

    await expect(agentInput).toBeVisible();

    await expect(
      page.getByRole("button", {
        name: "Sign in",
        exact: true,
      })
    ).toHaveCount(0);
  }
);

// ==========================================
// TEST 6 — LOGOUT
// ==========================================

test(
  "6. Logout clears the authentication session",
  async ({ page }) => {
    await mockBackend(page, "open-files");

    await loginToDesktop(page);

    const logoutButton = page.getByRole(
      "button",
      {
        name: "Logout",
        exact: true,
      }
    );

    await expect(logoutButton).toBeVisible();

    await logoutButton.click();

    const signInButton = page.getByRole(
      "button",
      {
        name: "Sign in",
        exact: true,
      }
    );

    await expect(signInButton).toBeVisible();

    await expect(getDock(page)).toHaveCount(0);

    // Authentication must be removed.

    const savedSession = await page.evaluate(
      () =>
        sessionStorage.getItem(
          "computer-agent-auth"
        )
    );

    expect(savedSession).toBeNull();

    // Refreshing must not restore the user.

    await page.reload();

    await expect(signInButton).toBeVisible();

    await expect(getDock(page)).toHaveCount(0);
  }
);

// ==========================================
// TEST 7 — INVALID OR EXPIRED TOKEN
// ==========================================

test(
  "7. Invalid session redirects the user to login",
  async ({ page }) => {
    await mockBackend(page, "open-files");

    await loginToDesktop(page);

    // Simulate an invalid or expired JWT.

    await page.evaluate(() => {
      const raw = sessionStorage.getItem(
        "computer-agent-auth"
      );

      if (!raw) {
        throw new Error(
          "Authentication session is missing"
        );
      }

      const saved = JSON.parse(raw);

      saved.token = "invalid-expired-token";

      sessionStorage.setItem(
        "computer-agent-auth",
        JSON.stringify(saved)
      );
    });

    const verification = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/auth/me") &&
        response.request().method() === "GET"
    );

    await page.reload();

    const response = await verification;

    expect(response.status()).toBe(401);

    await expect(
      page.getByRole("button", {
        name: "Sign in",
        exact: true,
      })
    ).toBeVisible();

    await expect(getDock(page)).toHaveCount(0);

    // Invalid session must be removed.

    const savedSession = await page.evaluate(
      () =>
        sessionStorage.getItem(
          "computer-agent-auth"
        )
    );

    expect(savedSession).toBeNull();
  }
);
