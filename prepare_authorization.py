
from pathlib import Path
import re
import tempfile
import sys

root = Path.cwd()

if root.name == 'server-web':
    root = root.parent

if not (root / 'server-web/src/routes/agent.ts').is_file():
    sys.exit('Run this from computer_use_ai_agent or server-web.')

base = root / 'server-web'
files = {}

def read(rel):
    return (base / rel).read_text(encoding='utf-8-sig')

def change(s, old, new, expected=1):
    n = s.count(old)

    if n != expected:
        raise ValueError(
            f'Expected {expected} matches, got {n}: {old[:130]!r}'
        )

    return s.replace(old, new)

def regex(s, pattern, replacement, expected=None):
    s, n = re.subn(pattern, replacement, s)

    if not n or (expected is not None and n != expected):
        raise ValueError(f'Unexpected match count {n}: {pattern}')

    return s

try:
    s = read('src/routes/agent.ts')

    if 'ownerId' in s:
        raise ValueError(
            'agent.ts already contains ownerId. Do not apply this generator twice.'
        )

    s = change(
        s,
        'const router = express.Router();',
        'import { requireAuth } from "../middleware/auth";\n'
        'const router = express.Router();\n'
        'router.use(requireAuth);'
    )

    # Propagate the authenticated identity through internal helpers.

    for name in (
        'saveFinalMessage',
        'isBatchFinished',
        'getBatchVerification',
        'blockBudgetPendingActions',
        'settleRejectedBatch',
        'claimTaskForReview',
        'processCorrection'
    ):
        s = regex(
            s,
            r'\b' + name + r'\(\s*',
            name + '(ownerId, '
        )

        s = change(
            s,
            'function ' + name + '(ownerId, ',
            'function ' + name + '(ownerId: string, '
        )

    s = change(
        s,
        '    { sessionId },\n    { $push:',
        '    { ownerId, sessionId },\n    { $push:'
    )

    s = change(
        s,
        'const filter = { taskId, batchNumber };',
        'const filter = { ownerId, taskId, batchNumber };'
    )

    s = regex(
        s,
        r'\{ taskId, batchNumber, result:',
        '{ ownerId, taskId, batchNumber, result:',
        2
    )

    s = regex(
        s,
        r'\{\n(\s*)taskId,\n(\s*)batchNumber',
        r'{\n\1ownerId,\n\1taskId,\n\2batchNumber',
        4
    )

    s = regex(
        s,
        r'\b_id: taskId\b',
        'ownerId, _id: taskId'
    )

    s = regex(
        s,
        r'\b_id: task\._id\b',
        'ownerId, _id: task._id'
    )

    s = regex(
        s,
        r'\b_id: id\b',
        'ownerId, _id: id'
    )

    s = change(
        s,
        'AuditLog.exists({taskId: String(task._id)',
        'AuditLog.exists({ownerId, taskId: String(task._id)'
    )

    # Ownership of corrective action records.

    s = change(
        s,
        'sessionId: reserved.sessionId,',
        'ownerId,\n        sessionId: reserved.sessionId,'
    )

    s = change(
        s,
        '    const { text, sessionId, desktop } = req.body;',
        '''    const ownerId: string = res.locals.auth.userId;
    const { text, sessionId, desktop } = req.body;

    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 2000 ||
      typeof sessionId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)
    ) {
      res.status(400).json({
        error: "Invalid text or sessionId"
      });
      return;
    }'''
    )

    s = change(
        s,
        'Conversation.findOne({ sessionId })',
        'Conversation.findOne({ ownerId, sessionId })'
    )

    s = change(
        s,
        'Task.create({\n  sessionId,',
        'Task.create({\n  ownerId,\n  sessionId,'
    )

    s = change(
        s,
        'AuditLog.create({\n          sessionId,',
        'AuditLog.create({\n          ownerId,\n          sessionId,'
    )

    s = change(
        s,
        'new Conversation({ sessionId, messages: [] })',
        'new Conversation({ ownerId, sessionId, messages: [] })'
    )

    # Protect conversation history and activity.

    s = change(
        s,
        'Conversation.findOne({ sessionId: req.params.sessionId })',
        'Conversation.findOne({ ownerId: res.locals.auth.userId, sessionId: req.params.sessionId })'
    )

    s = change(
        s,
        '    const { sessionId } = req.params;',
        '    const ownerId: string = res.locals.auth.userId;\n'
        '    const { sessionId } = req.params;'
    )

    s = change(
        s,
        'AuditLog.find({ sessionId })',
        'AuditLog.find({ ownerId, sessionId })'
    )

    s = change(
        s,
        'Task.find({ sessionId })',
        'Task.find({ ownerId, sessionId })'
    )

    # Reject unauthorized actions before acquiring the task lock.

    s = change(
        s,
        '''      const action = mongoose.isValidObjectId(req.params.id)
        ? await AuditLog.findById(req.params.id).select("taskId").lean() : null;
      key = action?.taskId ?? req.params.id;''',
        '''      const ownerId: string = res.locals.auth.userId;

      if (!mongoose.isValidObjectId(req.params.id)) {
        res.status(400).json({
          error: "Invalid action id"
        });
        return;
      }

      const action = await AuditLog.findOne({
        _id: req.params.id,
        ownerId
      }).select("taskId sessionId").lean();

      if (
        !action?.taskId ||
        !mongoose.isValidObjectId(action.taskId) ||
        !(await Task.exists({
          _id: action.taskId,
          ownerId,
          sessionId: action.sessionId
        }))
      ) {
        res.status(404).json({
          error: "Action not found"
        });
        return;
      }

      key = action.taskId;'''
    )

    s = change(
        s,
        '    const id = req.params.id;',
        '    const ownerId: string = res.locals.auth.userId;\n'
        '    const id = req.params.id;'
    )

    s = change(
        s,
        '      const { id } = req.params;',
        '      const ownerId: string = res.locals.auth.userId;\n'
        '      const { id } = req.params;',
        3
    )

    # Scope all remaining task and action ID lookups.

    s = regex(
        s,
        r'\b(Task|AuditLog)\.findById\(([^()]+)\)',
        r'\1.findOne({ _id: \2, ownerId })'
    )

    if 'findById(' in s:
        raise ValueError('Unconverted ID lookup')

    # Preserve the internal Python authentication token.

    if 'X-Agent-Token' not in s:
        s = change(
            s,
            'headers: { "Content-Type": "application/json" },',
            'headers: { "Content-Type": "application/json", '
            '"X-Agent-Token": process.env.AGENT_INTERNAL_TOKEN ?? "" },'
        )

    files['src/routes/agent.ts'] = s

    # ==========================================
    # MAKE OWNERSHIP MANDATORY
    # ==========================================

    for rel in (
        'src/models/Task.ts',
        'src/models/Conversation.ts',
        'src/models/AuditLog.ts'
    ):
        s = read(rel)

        if 'ownerId' not in s:
            raise ValueError(
                f'{rel} has not been updated with ownerId.'
            )

        if 'ownerId?: string;' in s:
            s = change(
                s,
                'ownerId?: string;',
                'ownerId: string;'
            )

        if not re.search(
            r'ownerId:\s*\{[^}]*required:\s*true',
            s
        ):
            s = regex(
                s,
                r'(ownerId:\s*\{\s*type:\s*String,)(?!\s*required:)',
                r'\1\n      required: true,',
                1
            )

        files[rel] = s

    # ==========================================
    # TASK SERVICE
    # ==========================================

    files['src/services/tasks.ts'] = '''import Task from "../models/Task";

export async function listTasks(
  ownerId: string,
  sessionId: string
) {
  return Task.find({
    ownerId,
    sessionId
  })
    .sort({ createdAt: -1 })
    .limit(50);
}
'''

    # ==========================================
    # TASK ROUTES
    # ==========================================

    files['src/routes/tasks.ts'] = '''import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { listTasks } from "../services/tasks";

const router = Router();

router.use(requireAuth);

router.get("/:sessionId", async (req, res, next) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { sessionId } = req.params;

    if (
      typeof sessionId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)
    ) {
      res.status(400).json({
        error: "Invalid sessionId"
      });
      return;
    }

    res.json(await listTasks(ownerId, sessionId));

  } catch (error) {
    next(error);
  }
});

router.post("/", (_req, res) => {
  res.status(405).json({
    error: "Tasks are created through the agent"
  });
});

router.patch("/:taskId", (_req, res) => {
  res.status(405).json({
    error: "Task state is managed by the agent"
  });
});

export default router;
'''

    # ==========================================
    # UPDATE EXPRESS ENTRY POINT
    # ==========================================

    s = read('src/index.ts')

    s = re.sub(
        r'^import \{ requireAuth \} from "\./middleware/auth";\s*\n',
        '',
        s,
        flags=re.M
    )

    s = s.replace(
        'app.use("/api/agent", requireAuth, agentRoutes);',
        'app.use("/api/agent", agentRoutes);'
    )

    s = s.replace(
        'app.use("/api/tasks", requireAuth, tasksRoutes);',
        'app.use("/api/tasks", tasksRoutes);'
    )

    s = re.sub(
        r'^import "dotenv/config";\s*\n',
        '',
        s,
        flags=re.M
    )

    if 'dotenv.config()' in s:
        raise ValueError(
            'Complete the earlier dotenv change first.'
        )

    files['src/index.ts'] = (
        'import "dotenv/config";\n' + s.lstrip('\n')
    )

    # ==========================================
    # UPDATE EXISTING BACKEND TESTS
    # ==========================================

    helper = '''
const TEST_OWNER = "507f1f77bcf86cd799439099";

process.env.JWT_SECRET = randomUUID() + randomUUID();

function authenticatedRequest() {
  return {
    post: (url: string) => request(app).post(url).set(
      "Authorization",
      `Bearer ${jwt.sign(
        { role: "user" },
        process.env.JWT_SECRET!,
        {
          algorithm: "HS256",
          subject: TEST_OWNER,
          issuer: "computer-agent-api",
          audience: "computer-agent-frontend",
          expiresIn: "1h",
        }
      )}`
    ),
  };
}
'''

    for name in (
        'concurrency.test.ts',
        'agentWorkflow.test.ts',
        'recovery.test.ts'
    ):
        rel = 'src/tests/' + name
        s = read(rel)

        if 'authenticatedRequest' in s:
            raise ValueError(f'{rel} already updated.')

        s = change(
            s,
            'import request from "supertest";',
            'import request from "supertest";\n'
            'import jwt from "jsonwebtoken";'
        )

        s = regex(
            s,
            r'\brequest\(app\)',
            'authenticatedRequest()'
        )

        s = change(
            s,
            'const app = express();',
            'const app = express();\n' + helper
        )

        if name == 'concurrency.test.ts':
            s = change(
                s,
                'Task.create({\n      sessionId:',
                'Task.create({\n      ownerId: TEST_OWNER,\n      sessionId:'
            )

            s = change(
                s,
                'AuditLog.create({\n    sessionId:',
                'AuditLog.create({\n    ownerId: TEST_OWNER,\n    sessionId:'
            )

        files[rel] = s

except (ValueError, OSError) as exc:
    sys.exit(f'Generation stopped: {exc}. No original files modified.')

# ==========================================
# NEW AUTHORIZATION SECURITY TESTS
# ==========================================

files['src/tests/authorization.test.ts'] = r'''
import { before, after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";

import agentRouter from "../routes/agent";
import tasksRouter from "../routes/tasks";

import Task from "../models/Task";
import AuditLog from "../models/AuditLog";
import Conversation from "../models/Conversation";

const app = express();

app.use(express.json());
app.use("/api/agent", agentRouter);
app.use("/api/tasks", tasksRouter);

const secret = randomUUID() + randomUUID();

process.env.JWT_SECRET = secret;

const ownerA = String(new mongoose.Types.ObjectId());
const ownerB = String(new mongoose.Types.ObjectId());

const sessionId = "shared-session-for-test";

const db =
  "computer_agent_auth_test_" +
  randomUUID().replace(/-/g, "");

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

before(async () => {
  await mongoose.connect(
    `mongodb://127.0.0.1:27017/${db}`,
    { serverSelectionTimeoutMS: 5000 }
  );

  assert.equal(
    mongoose.connection.db?.databaseName,
    db
  );
});

after(async () => {
  try {
    if (
      mongoose.connection.readyState === 1 &&
      mongoose.connection.db?.databaseName === db
    ) {
      await mongoose.connection.dropDatabase();
    }
  } finally {
    await mongoose.disconnect();
  }
});

beforeEach(async () => {
  await Promise.all([
    Conversation.deleteMany({}),
    Task.deleteMany({}),
    AuditLog.deleteMany({})
  ]);
});

async function seed(ownerId: string, text: string) {
  await Conversation.create({
    ownerId,
    sessionId,
    messages: [
      {
        role: "user",
        text,
        timestamp: Date.now()
      },
    ]
  });

  const task = await Task.create({
    ownerId,
    sessionId,
    goal: text,
    status: "waiting_approval"
  });

  const action = await AuditLog.create({
    ownerId,
    sessionId,
    taskId: String(task._id),
    tool: "run_command",
    args: { command: "whoami" },
    result: "pending",
    requiresApproval: true,
    approved: false,
    timestamp: Date.now(),
  });

  return { task, action };
}

// TEST 1 — Authentication is required.

test("1. No JWT or fake JWT cannot access protected routers", async () => {
  assert.equal(
    (await request(app)
      .get(`/api/agent/history/${sessionId}`)).status,
    401
  );

  assert.equal(
    (await request(app)
      .get(`/api/tasks/${sessionId}`)
      .set("Authorization", "Bearer fake-token")).status,
    401
  );

  assert.equal(
    (await request(app)
      .post("/api/agent/message")
      .send({})).status,
    401
  );
});

// TEST 2 — User isolation.

test("2. Same session ID does not expose another user's history, tasks or actions", async () => {
  const a = await seed(ownerA, "Private A");
  const b = await seed(ownerB, "Private B");

  for (const [owner, own, other] of [
    [ownerA, a, b],
    [ownerB, b, a]
  ] as const) {
    const auth = bearer(owner);

    const history = await request(app)
      .get(`/api/agent/history/${sessionId}`)
      .set("Authorization", auth);

    assert.equal(history.status, 200);

    assert.deepEqual(
      history.body.messages.map(
        (m: { text: string }) => m.text
      ),
      [own.task.goal]
    );

    const tasks = await request(app)
      .get(`/api/tasks/${sessionId}`)
      .set("Authorization", auth);

    assert.equal(tasks.status, 200);

    assert.deepEqual(
      tasks.body.map(
        (t: { _id: string }) => t._id
      ),
      [String(own.task._id)]
    );

    const activity = await request(app)
      .get(`/api/agent/activity/${sessionId}`)
      .set("Authorization", auth);

    assert.equal(activity.status, 200);

    assert.deepEqual(
      activity.body.actions.map(
        (x: { id: string }) => x.id
      ),
      [String(own.action._id)]
    );

    assert.notEqual(
      String(own.action._id),
      String(other.action._id)
    );
  }
});

// TEST 3 — Cross-user action manipulation.

test("3. Foreign action IDs cannot be approved, rejected, authorized or reported", async () => {
  const { task, action } = await seed(
    ownerA,
    "Private task"
  );

  const url = `/api/agent/actions/${action._id}`;

  for (const operation of [
    "approve",
    "reject",
    "authorize",
    "result"
  ]) {
    const result = await request(app)
      .post(`${url}/${operation}`)
      .set("Authorization", bearer(ownerB))
      .send({ result: "success" });

    assert.equal(result.status, 404);
  }

  const unchanged = await AuditLog.findById(action._id);

  assert.equal(unchanged?.result, "pending");
  assert.equal(unchanged?.approved, false);

  assert.equal(
    (await Task.findById(task._id))?.currentStep,
    0
  );

  assert.equal(
    (await request(app)
      .post(`${url}/approve`)
      .set("Authorization", bearer(ownerA))
      .send({})).status,
    200
  );

  assert.equal(
    (await request(app)
      .post(`${url}/authorize`)
      .set("Authorization", bearer(ownerA))
      .send({})).status,
    200
  );

  assert.equal(
    (await request(app)
      .post(`${url}/result`)
      .set("Authorization", bearer(ownerB))
      .send({ result: "success" })).status,
    404
  );

  assert.equal(
    (await AuditLog.findById(action._id))?.result,
    "executing"
  );

  const result = await request(app)
    .post(`${url}/result`)
    .set("Authorization", bearer(ownerA))
    .send({
      result: "success",
      message: "Command executed",

      desktop: {
        openWindows: [
          {
            app: "terminal",
            minimized: false,
            focused: true
          }
        ],

        files: null,

        terminal: {
          lastLines: ["whoami", "demo"],

          lastExecution: {
            actionId: String(action._id),
            command: "whoami",
            success: true,
            exitCode: 0,
            output: "demo",
            clear: false,
            timestamp: Date.now(),
          }
        }
      }
    });

  assert.equal(result.status, 200);
  assert.equal(result.body.status, "completed");
});

// TEST 4 — Prevent bypassing the task lifecycle.

test("4. Direct task status mutation and manual task creation are disabled", async () => {
  const { task } = await seed(
    ownerA,
    "Private task"
  );

  for (const owner of [ownerA, ownerB]) {
    assert.equal(
      (await request(app)
        .patch(`/api/tasks/${task._id}`)
        .set("Authorization", bearer(owner))
        .send({
          status: "completed",
          result: "fake"
        })).status,
      405
    );

    assert.equal(
      (await request(app)
        .post("/api/tasks")
        .set("Authorization", bearer(owner))
        .send({
          sessionId,
          goal: "fake"
        })).status,
      405
    );
  }

  assert.equal(
    (await Task.findById(task._id))?.status,
    "waiting_approval"
  );

  assert.equal(await Task.countDocuments(), 1);
});

// TEST 5 — The JWT determines ownership.

test("5. Owner is derived from JWT, not client-supplied ownerId", async () => {
  await seed(ownerA, "Private A");

  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = (
      async () => new Response(
        JSON.stringify({
          reply: {
            id: "mock",
            role: "agent",
            text: "Opening Files",
            timestamp: Date.now()
          },

          toolCalls: [
            {
              tool: "open_app",
              args: { appId: "files" }
            }
          ],

          messageType: "task"
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json"
          }
        }
      )
    ) as typeof fetch;

    const response = await request(app)
      .post("/api/agent/message")
      .set("Authorization", bearer(ownerB))
      .send({
        ownerId: ownerA,
        sessionId,
        text: "Open Files"
      });

    assert.equal(response.status, 200);

    const task = await Task.findById(
      response.body.taskId
    );

    assert.equal(task?.ownerId, ownerB);

    const action = await AuditLog.findOne({
      taskId: response.body.taskId
    });

    assert.equal(action?.ownerId, ownerB);

    const a = await Conversation.findOne({
      ownerId: ownerA,
      sessionId
    });

    const b = await Conversation.findOne({
      ownerId: ownerB,
      sessionId
    });

    assert.equal(a?.messages.length, 1);
    assert.equal(b?.messages[0].text, "Open Files");

  } finally {
    globalThis.fetch = originalFetch;
  }
});

// TEST 6 — Legacy ownerless records remain private.

test("6. Legacy records without a verified owner are inaccessible", async () => {
  await Conversation.collection.insertOne({
    sessionId,

    messages: [
      {
        role: "user",
        text: "legacy",
        timestamp: Date.now()
      }
    ],

    createdAt: new Date(),
    updatedAt: new Date()
  } as never);

  const history = await request(app)
    .get(`/api/agent/history/${sessionId}`)
    .set("Authorization", bearer(ownerA));

  assert.equal(history.status, 200);
  assert.deepEqual(history.body.messages, []);
});
'''

# ==========================================
# UPDATE BROWSER TESTS
# ==========================================

browser_test = root / 'my-app/tests/e2e/desktop.spec.ts'

try:
    browser = browser_test.read_text(encoding='utf-8-sig')

    if 'loginToDesktop' not in browser:
        browser = regex(
            browser,
            r'await page\.goto\("/"\);',
            'await loginToDesktop(page);',
            4
        )

        browser_helper = r'''
async function loginToDesktop(page: Page) {
  await page.route("**/api/auth/login", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",

      body: JSON.stringify({
        message: "Login successful",
        token: "mock-browser-jwt",

        user: {
          id: "507f1f77bcf86cd799439099",
          name: "Browser Test",
          email: "browser@example.com"
        }
      }),
    });
  });

  await page.goto("/");

  await page.getByLabel(
    "Email address",
    { exact: true }
  ).fill("browser@example.com");

  await page.getByLabel(
    "Password",
    { exact: true }
  ).fill("BrowserDemoPassword2026!");

  await page.getByRole(
    "button",
    { name: "Sign in", exact: true }
  ).click();

  await expect(getDock(page)).toBeVisible();
}

'''

        browser = change(
            browser,
            'function getDock(page: Page) {',
            browser_helper + 'function getDock(page: Page) {'
        )

        browser = change(
            browser,
            '    const request = route.request();',
            '''    const request = route.request();
    expect(request.headers()["authorization"]).toBe("Bearer mock-browser-jwt");'''
        )

        files['../my-app/tests/e2e/desktop.spec.ts'] = browser

except (ValueError, OSError) as exc:
    print(f'Browser tests not staged: {exc}')

# ==========================================
# UPDATE GITHUB ACTIONS
# ==========================================

workflow = root / '.github/workflows/tests.yml'

if workflow.is_file():
    w = workflow.read_text(encoding='utf-8-sig')

    if 'src/tests/authorization.test.ts' not in w:
        anchor = 'src/tests/recovery.test.ts'

        if w.count(anchor) == 1:
            w = re.sub(
                r'(?m)^([ \t]*)src/tests/recovery\.test\.ts[ \t]*$',
                r'\1src/tests/recovery.test.ts\n'
                r'\1src/tests/authorization.test.ts',
                w
            )

            if 'src/tests/authorization.test.ts' in w:
                files['../.github/workflows/tests.yml'] = w

# ==========================================
# GENERATE COMPLETE REPLACEMENT FILES
# ==========================================

out = Path(
    tempfile.mkdtemp(
        prefix='computer-agent-authorization-'
    )
)

for rel, content in files.items():
    dest = (out / 'server-web' / rel).resolve()

    dest.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    dest.write_text(
        content,
        encoding='utf-8'
    )

print('\nComplete replacement files generated in:')
print(out)

for rel in files:
    print(
        '  ' +
        str(
            (out / 'server-web' / rel)
            .resolve()
            .relative_to(out)
        )
    )

print('\nYour original project is unchanged.')
print('Review and copy the generated files.')
