<div align="center">

# Computer Use AI Agent

### An evidence-driven AI agent for a simulated desktop

Natural-language instructions become authorized desktop actions, verified execution results, and bounded recovery attempts — not just text responses.

[![CI](https://github.com/khair-eddine-ladhari/computer_use-ai-agent/actions/workflows/tests.yml/badge.svg)](https://github.com/khair-eddine-ladhari/computer_use-ai-agent/actions/workflows/tests.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?logo=mongodb&logoColor=white)
![CrewAI](https://img.shields.io/badge/Agent-CrewAI-FF5A50)
![Playwright](https://img.shields.io/badge/Tests-Playwright-2EAD33)

[Overview](#overview) · [Architecture](#architecture) · [Execution lifecycle](#execution-lifecycle) · [Getting started](#getting-started) · [Security](#security) · [Testing](#testing-and-continuous-integration) · [Roadmap](#roadmap)

</div>

---

## Overview

**Computer Use AI Agent** is a full-stack agentic AI engineering project that explores how language models can interact with an application environment through structured tools, human oversight, deterministic verification, and feedback-driven recovery.

The project recreates a Linux-inspired desktop in the browser. Users can interact with its windows, file explorer, terminal, and agent interface directly, or instruct the AI to perform supported actions in natural language.

The system deliberately separates **reasoning**, **authorization**, **execution**, and **verification**. An LLM can request an action, but the application decides whether it may run and whether its result satisfies the expected condition. Failed actions can trigger another agent call informed by the execution evidence.

> [!NOTE]
> This is a **simulated desktop**, not a remote-access tool or an unrestricted operating-system agent. It does not execute host shell commands, access the user's actual filesystem, browse the live internet, or use screenshot-based computer vision. The agent observes structured application state and acts through an allowlisted tool interface.

### What makes the project different?

| Design principle | Implementation |
| --- | --- |
| **Grounded actions** | Structured desktop snapshots and validated tool calls connect the model to the application's actual state. |
| **Human-in-the-loop** | Agent-requested terminal commands require explicit approval before execution. |
| **Evidence before success** | Backend verification checks post-action state instead of trusting the model's generated reply. |
| **Closed-loop recovery** | Failed execution or verification can trigger corrective tool calls and a new execution batch. |
| **Bounded autonomy** | Action, review, and agent-call budgets constrain recovery; rejected actions cannot be silently retried. |
| **Engineering reliability** | Authenticated APIs, ownership checks, audit logs, concurrency controls, automated tests, and continuous integration. |

## Features

### Interactive desktop

- Linux-inspired web desktop with a dock, top bar, application windows, focus and minimization state.
- Simulated file explorer with a structured directory tree and file selection.
- Simulated terminal with a restricted command set and execution history.
- Simulated browser with local demonstration pages.
- AI agent interface with conversation history, activity logs, approval controls, and task outcomes.

### Agentic AI

- Natural-language conversations and task requests through CrewAI and Google Gemini via LiteLLM.
- Context-aware planning from recent conversation history and a structured desktop snapshot.
- Multi-action tool generation within a single agent run.
- Chat/task classification to distinguish conversational responses from actionable requests.
- Ordered model fallback for eligible provider errors, with time budgets and safeguards against reissuing already-queued actions.
- Feedback-driven correction after failed actions, with the original goal, verification messages, and updated desktop state.

### Execution and persistence

- Backend authorization before every agent-driven action; explicit user approval for terminal commands.
- Unique action identifiers, per-task serialization, conditional database updates, and client-side duplicate guards.
- Deterministic verification for window state, folder navigation, file selection, and terminal execution.
- MongoDB persistence for conversations, user accounts, tasks, audit records, execution evidence, and verification outcomes.
- Browser-tab authentication restoration after refresh, including server-side JWT validation, logout, and invalid-session handling.

## Architecture

The system uses three independently running application services with a dedicated database. The browser is the execution environment; the Python service plans actions, while the TypeScript API manages the task lifecycle and security boundary.

```mermaid
flowchart LR
    U[User] --> UI[Next.js desktop UI]
    UI --> SNAP[Structured desktop snapshot]
    SNAP --> API[Express orchestration API]
    UI <-->|Authenticated HTTP| API
    API <-->|Tasks, users, conversations, audit logs| DB[(MongoDB)]
    API <-->|Internal authenticated HTTP| AI[FastAPI agent service]
    AI --> CREW[CrewAI agent]
    CREW <-->|LLM inference| GEM[Google Gemini]
    CREW --> TOOLS[Validated tool requests]
    TOOLS --> AI
    UI --> EXEC[Browser-side executor]
    EXEC --> UI
    API --> VERIFY[Deterministic verifier]
    VERIFY -->|Failed evidence| API
```

| Component | Responsibility | Local address |
| --- | --- | --- |
| [`my-app/`](my-app/) | Desktop simulation, chat, approvals, client-side tool execution, snapshots and authentication UI | `http://localhost:3000` |
| [`server-web/`](server-web/) | Express REST API, authentication, validation, authorization, task state machine, audit logs and verification | `http://localhost:4000` |
| [`server-agent/`](server-agent/) | FastAPI service, CrewAI planning, Gemini inference, tool definitions, classification and correction | `http://localhost:8000` |
| MongoDB | Application persistence through Mongoose | `mongodb://127.0.0.1:27017` |

### Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand, Framer Motion, GSAP, Lucide |
| Orchestration API | Node.js, Express 5, TypeScript, Zod, Mongoose |
| AI service | Python 3.13, FastAPI, Pydantic, CrewAI, LiteLLM, Google Gemini, Uvicorn |
| Database | MongoDB (8.0 in CI) |
| Security | Argon2id, JWT (HS256), Helmet, CORS, express-rate-limit, service authentication |
| Quality and tooling | Node.js test runner, Supertest, Playwright, Chromium, GitHub Actions, npm, uv |

## Execution lifecycle

A request is not treated as complete merely because the AI generated a tool call. The system explicitly tracks the transition from intent to execution evidence.

```mermaid
sequenceDiagram
    actor U as User
    participant F as Next.js desktop
    participant B as Express API
    participant P as FastAPI / CrewAI
    participant D as MongoDB

    U->>F: Natural-language instruction
    F->>B: Message, session ID, desktop snapshot
    B->>D: Load history and create task
    B->>P: Goal, history, current desktop state
    P-->>B: Agent reply and queued tool calls
    B->>D: Validate and persist pending actions
    B-->>F: Reply and action IDs
    loop For authorized actions in the batch
        opt Terminal command
            F-->>U: Request approval
            U->>F: Approve or reject
            F->>B: Record decision
        end
        F->>B: Request action authorization
        B->>D: Claim pending action and increment step
        B-->>F: Authorization decision
        opt Authorized action
            F->>F: Execute in simulated desktop
            F->>B: Result and post-action snapshot
            B->>B: Deterministically verify evidence
            B->>D: Persist result and verification
        end
    end
    alt Batch verified
        B-->>F: Completed with verified summary
    else Failed evidence and budget available
        B->>P: Original goal, failed evidence, latest snapshot
        P-->>B: Corrective tool calls
        B->>D: Create new action batch
        B-->>F: Corrective actions for another execution cycle
    else Rejected, inconclusive or exhausted
        B-->>F: Report accurate task outcome
    end
```

### 1. Observe and plan

The frontend captures application state from Zustand, including open windows, focus, minimized state, the current file-explorer path and contents, selected files, and recent terminal lines. The latest terminal execution includes its action ID, command, outcome, exit code and bounded output.

The Express API forwards the user's message, the latest snapshot and up to 10 previous conversation messages to the Python service. CrewAI combines that context with the simulated filesystem and supported tools. A single CrewAI agent can queue multiple actions in logical order; the Python tool functions do not directly manipulate the desktop.

**Implementation:** [`snapshot.ts`](my-app/src/lib/snapshot.ts) · [`crew.py`](server-agent/crew/crew.py) · [`tasks.py`](server-agent/crew/tasks.py) · [`desktop_tools.py`](server-agent/tools/desktop_tools.py)

### 2. Authorize and execute

The backend validates the model's structured response, creates audit records and returns action IDs. The frontend executes only actions authorized by the backend. `run_command` additionally requires a user approval decision; all actions remain restricted to the simulated environment.

The frontend executor uses the desktop store to perform state changes. It captures a new snapshot after execution and reports the outcome to the API. Client-side sets guard against repeated, concurrent or blocked action IDs; server-side conditional updates prevent a pending action from being claimed twice.

**Implementation:** [`agent.ts`](server-web/src/routes/agent.ts) · [`runToolCalls.ts`](my-app/src/agent/runToolCalls.ts) · [`executor.ts`](my-app/src/agent/executor.ts) · [`ApprovalPanel.tsx`](my-app/src/components/agent/ApprovalPanel.tsx)

### 3. Verify the result

The backend uses explicit state predicates rather than asking another LLM to guess whether a tool succeeded.

| Tool | Verification evidence |
| --- | --- |
| `open_app` | Requested application is present in the desktop window list. |
| `close_app` | Requested application is absent from the window list. |
| `open_folder` | Files is open and its normalized current path matches the requested path. |
| `open_file` | Files is open, the folder matches, the filename exists in the listed contents and it is selected. |
| `run_command` | Terminal is open; execution evidence matches the action ID and command; execution succeeds with exit code zero. For `clear`, terminal history must also be empty. |

Verification has three outcomes: `verified`, `failed`, or `unknown`. Missing or mismatched evidence is not accepted as proof of successful execution. The final summary is built from verified actions; an unverifiable batch is not falsely marked complete.

**Implementation:** [`verifyAction.ts`](server-web/src/services/verifyAction.ts) · [`actionResult.ts`](server-web/src/schemas/actionResult.ts)

### 4. Correct and recover

When a batch contains execution or verification failures, the API conditionally claims the task for review and calls the Python correction endpoint. The correction prompt receives the original goal, prior tool arguments, execution outcomes, verification feedback and the latest desktop state. It instructs the model to focus on incomplete actions rather than repeat successful ones.

Corrective tool calls are persisted in a new batch and returned to the frontend for execution through the same authorization and verification pipeline. If correction is unavailable, produces no actions, exceeds a budget, or cannot establish success, the task is finalized with an appropriate failure or inconclusive outcome. A rejected or blocked batch is not automatically replanned.

**Implementation:** [`requestCorrection.ts`](server-web/src/services/requestCorrection.ts) · [`run_correction()`](server-agent/crew/crew.py) · [`recovery.test.ts`](server-web/src/tests/recovery.test.ts)

> **Recovery is not training.** This loop adapts the current task to execution feedback. It is not fine-tuning, reinforcement learning, or persistent self-learning across tasks.

### Execution budgets and concurrency

| Control | Current code |
| --- | --- |
| Task execution steps | 10 by default |
| Review attempts | 3 by default |
| Agent service calls per task | 3, including the initial call |
| CrewAI iterations per run | 4 |
| Model attempt / total `run_chat` budget | 25 seconds / 80 seconds |
| Node-to-agent HTTP timeout | 90 seconds |

The API serializes action mutations per task inside the Node process, while independent tasks can progress concurrently. Database state transitions additionally prevent duplicate execution claims and stale-batch mutations. These safeguards are designed for the current architecture; they do not amount to a distributed exactly-once execution guarantee. A timed-out Python worker can continue running, so timeout handling is not hard cancellation.

## Supported tools

The AI may use only the following operations in the desktop simulation. The API validates tool names and arguments against its allowlist before exposing them to the browser.

| Tool | Behavior | Example instruction |
| --- | --- | --- |
| `open_app` | Open a supported application | “Open Files.” |
| `close_app` | Close an application window | “Close the browser.” |
| Close All Apps | CrewAI helper that queues `close_app` calls for Files, Browser and Terminal | “Close all apps.” |
| `open_folder` | Navigate to an existing simulated folder | “Open Documents.” |
| `open_file` | Select an existing file inside the file explorer | “Open CV.pdf.” |
| `run_command` | Execute an allowlisted simulated command after approval | “Run whoami in the terminal.” |

Supported application IDs: `files`, `browser`, `terminal`, `agent`.

Supported terminal commands: `help`, `whoami`, `date`, `ls`, `clear`. These are implemented as simulated commands, not arbitrary shell execution.

### Example workflow

Try the following after signing in:

```text
Open my Documents folder and select CV.pdf.
```

The agent can resolve the known path `Home/Documents/CV.pdf`, queue the corresponding action or actions, and receive confirmation from the verifier that the correct file is selected.

```text
Open Files and run whoami in the terminal.
```

The normal file action can execute directly. The terminal action is presented in the approval panel and executes only after the user approves it. Rejecting it prevents execution and may yield a partially completed task if other actions were verified.

```text
Close all applications except the agent.
```

The helper queues close requests for the three non-agent applications; the backend checks their absence from the resulting window state.

These are supported examples, not a guarantee that a live model will choose the ideal plan every time.

## Data model and task state

MongoDB stores the server-side history needed to inspect and manage tasks.

| Model | Responsibility |
| --- | --- |
| [`User`](server-web/src/models/User.ts) | Registered user identity and password hash |
| [`Conversation`](server-web/src/models/Conversation.ts) | Owner/session-scoped user and agent messages |
| [`Task`](server-web/src/models/Task.ts) | Original goal, status, step and review counters, batch number, latest snapshot, result and timestamps |
| [`AuditLog`](server-web/src/models/AuditLog.ts) | Individual tool request, arguments, task/batch linkage, approval, execution status, evidence and verification |
| [`Memory`](server-web/src/models/Memory.ts) | Existing session-key/value schema; not yet a connected long-term learning or retrieval system |

The action lifecycle is `pending → executing → success / failed`, or `pending → blocked`. A task may move through running, waiting for approval and reviewing, before reaching one of the terminal outcomes below.

| Outcome | Meaning |
| --- | --- |
| `completed` | The current batch has been verified successfully. |
| `partially_completed` | Some actions were verified, while others were blocked or rejected. |
| `cancelled` | Required action was rejected and no successful actions justify partial completion. |
| `failed` | The task could not continue or an execution/review budget was exhausted. |
| `inconclusive` | Available evidence is insufficient to establish completion. |

Owner and session identifiers are used together for conversation, task and activity access. Audit entries retain action-level evidence and the task/batch association. This is application-level auditability, not a tamper-proof audit ledger.

## Getting started

### Prerequisites

- Git
- Node.js 24 and npm (matches GitHub Actions)
- Python 3.13 and [uv](https://docs.astral.sh/uv/getting-started/installation/)
- A running MongoDB instance (MongoDB 8.0 is used in CI)
- A valid Google Gemini API key and model access for live AI inference

### 1. Clone the project

```bash
git clone https://github.com/khair-eddine-ladhari/computer_use-ai-agent.git
cd computer_use-ai-agent
```

### 2. Configure environment variables

Create the following three files manually. The values shown are examples, not usable production credentials. Generate distinct high-entropy values for the JWT signing secret and the internal agent token.

Generate a random secret with Node.js (run twice for independent values):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**`server-web/.env`**

```dotenv
PORT=4000
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/computer_use_agent
JWT_SECRET=replace_with_a_random_secret_at_least_32_bytes
AGENT_INTERNAL_TOKEN=replace_with_a_separate_random_token
AGENT_SERVER_URL=http://127.0.0.1:8000
CORS_ORIGINS=http://localhost:3000
TRUST_PROXY_HOPS=0
```

**`server-agent/.env`**

```dotenv
GEMINI_API_KEY=replace_with_your_gemini_api_key
AGENT_INTERNAL_TOKEN=replace_with_the_same_internal_token_as_server_web
# Optional: comma-separated Gemini model IDs available to your API key.
# GEMINI_MODELS=your_primary_model,your_fallback_model
```

**`my-app/.env.local`**

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:4000
```

| Variable | Purpose |
| --- | --- |
| `JWT_SECRET` | Server-only JWT signing and verification secret (minimum 32 bytes) |
| `AGENT_INTERNAL_TOKEN` | Shared server-to-server authentication token; must match in the Node and Python services |
| `MONGODB_URI` | MongoDB connection string |
| `GEMINI_API_KEY` | Server-only Gemini credential |
| `GEMINI_MODELS` | Optional ordered list of provider-supported model IDs for fallback |
| `AGENT_SERVER_URL` | Internal Python agent service URL |
| `CORS_ORIGINS` | Comma-separated allowed frontend origins; required explicitly in production |
| `TRUST_PROXY_HOPS` | Trusted reverse-proxy hops; leave at `0` for direct local development |
| `NEXT_PUBLIC_API_URL` | Public API origin used by the browser; never put secrets in `NEXT_PUBLIC_*` variables |
| `PORT`, `NODE_ENV` | Express port and execution environment |

> [!IMPORTANT]
> Do not commit `.env`, `.env.local`, API keys or signing secrets. Configure a provider-supported model list if the default identifiers in [`llm/client.py`](server-agent/llm/client.py) are unavailable for your account. For local CORS, open the UI using `http://localhost:3000` exactly, or add your alternative origin explicitly.

### 3. Start MongoDB

Use your local MongoDB installation or a dedicated development instance. If Docker is already installed, a local-only MongoDB container is an optional convenience:

```bash
docker run --name computer-agent-mongo -p 127.0.0.1:27017:27017 -d mongo:8.0
```

For a subsequent session, start the existing container with `docker start computer-agent-mongo`. This is a development database example, not application containerization or a hardened production database.

### 4. Start the three services

Run each command block in a **separate terminal** from the repository root.

**Terminal A — Python AI service**

```bash
cd server-agent
uv sync --locked --no-dev
uv run --locked uvicorn main:app --host 127.0.0.1 --port 8000
```

**Terminal B — Express orchestration API**

```bash
cd server-web
npm ci
npm run dev
```

**Terminal C — Next.js desktop**

```bash
cd my-app
npm ci
npm run dev
```

Open **[http://localhost:3000](http://localhost:3000)**. Register an account, then sign in (the backend requires passwords of 15–128 characters). Open the Agent application and try one of the sample instructions above.

### Health checks and troubleshooting

```bash
curl http://localhost:4000/health
curl http://127.0.0.1:8000/health
```

Both endpoints should return `{"status":"ok"}` when their HTTP services are running. Health responses alone do not establish that MongoDB, Gemini inference, or the entire execution workflow is healthy.

| Issue | Check |
| --- | --- |
| Login or registration fails | MongoDB is running, connection URI is correct, password meets the required length and JWT secret is at least 32 bytes. |
| Browser request blocked | Frontend origin is listed in `CORS_ORIGINS`; `NEXT_PUBLIC_API_URL` points to Express. |
| Agent service returns 401 or 503 | Both backend services use the same non-empty `AGENT_INTERNAL_TOKEN`. |
| Gemini request fails | API key, provider quota and configured model IDs; check the Python service logs. |
| UI cannot restore session | Verify the Express service is reachable. An unavailable server preserves the saved session and permits retry. |
| Playwright cannot start the frontend | Build the production frontend before running browser tests. |

## API reference

The browser communicates with Express. The Python service is an internal API and is not intended for direct browser access in normal operation.

### Express API — port 4000

| Method | Endpoint | Access / purpose |
| --- | --- | --- |
| `GET` | `/health` | Public HTTP liveness |
| `POST` | `/api/auth/register` | Public, register user |
| `POST` | `/api/auth/login` | Public, return authentication token |
| `GET` | `/api/auth/me` | Bearer JWT, validate session |
| `POST` | `/api/agent/message` | Bearer JWT, send instruction and desktop snapshot |
| `GET` | `/api/agent/history/:sessionId` | Bearer JWT, retrieve owned conversation |
| `GET` | `/api/agent/activity/:sessionId` | Bearer JWT, retrieve owned activity and associated task context |
| `POST` | `/api/agent/actions/:id/authorize` | Bearer JWT, claim an eligible action for execution |
| `POST` | `/api/agent/actions/:id/approve` | Bearer JWT, approve an eligible pending action |
| `POST` | `/api/agent/actions/:id/reject` | Bearer JWT, block an eligible pending action |
| `POST` | `/api/agent/actions/:id/result` | Bearer JWT, submit result and desktop evidence |
| `GET` | `/api/tasks/:sessionId` | Bearer JWT, list owned tasks |

Task creation and status updates are orchestrated by the agent API. Manual `POST /api/tasks` and `PATCH /api/tasks/:taskId` are intentionally rejected with HTTP 405.

### FastAPI service — port 8000

| Method | Endpoint | Access / purpose |
| --- | --- | --- |
| `GET` | `/health` | Public HTTP liveness |
| `POST` | `/api/agent/message` | `X-Agent-Token`, plan and queue tool calls or return chat |
| `POST` | `/api/agent/correction` | `X-Agent-Token`, generate corrective actions from failed evidence |

FastAPI's generated developer documentation is available locally at `/docs`. Protected agent routes require the service token, independently of frontend JWT authentication.

## Security

The project treats model output as a proposed action, not trusted execution authority. Security controls are applied across the frontend, orchestration API and internal AI service.

| Control | Implementation |
| --- | --- |
| Password protection | Argon2id password hashing; passwords are not stored in plaintext. |
| User authentication | HS256 bearer JWT with issuer/audience checks and a one-hour expiry. |
| Refresh handling | Tab-scoped `sessionStorage` for login state; `/api/auth/me` validates restored sessions; invalid sessions are cleared. |
| Resource ownership | Owner-scoped conversation, task and audit queries; action endpoints check ownership and task/batch eligibility. |
| Service authentication | `X-Agent-Token` verified by FastAPI using a constant-time comparison; missing configuration fails closed. |
| Input validation | Zod schemas for user messages, snapshots, tool calls, agent responses and reported results; Pydantic in the Python API. |
| Capability restrictions | Explicit application and command allowlists, validated path segments, no host filesystem or shell access. |
| HTTP defenses | Helmet, `Cache-Control: no-store`, origin allowlist, strict 32 KB JSON-body limit and production HSTS configuration. |
| Abuse prevention | General, registration, login, authenticated agent and per-user/global AI request rate limits. |
| User oversight | Required approval for agent-requested terminal commands, with server-enforced rejection and authorization. |
| Prompt boundaries | Conversation and observed desktop data are described as untrusted context; tool schemas constrain allowable operations. |

Current rate limits: general API 300/min, registration 5/hour, login 10/15 min, authenticated agent 120/min, AI requests 10/15 min per user and 30/hour globally. These limits apply to the configured middleware; the global AI limiter governs initial message requests, not every internal model invocation.

### Security boundaries and production considerations

This is a security-conscious prototype, not an independently audited production platform. The verifier checks structured state reported by the browser; it does not independently attest to an untrusted client's physical environment. JWTs are accessible to JavaScript in the current storage design, and logout clears local state rather than implementing server-side token revocation. Task locks and default rate-limit stores are process-local. Prompts and allowlists reduce risks but cannot eliminate prompt injection. Use TLS, private backend networking, appropriately protected MongoDB, secret management, shared infrastructure for multi-instance deployments and an independent security review before exposing the project publicly. Avoid logging sensitive prompts or results; review log retention and redaction before production.

## Testing and continuous integration

The repository contains a three-job [GitHub Actions workflow](.github/workflows/tests.yml) triggered on pushes, pull requests and manual dispatch. It is designed to validate backend correctness, browser behavior and basic Python service health and authentication without requiring a live Gemini key in the browser suite.

| Suite | Coverage |
| --- | --- |
| `verifyAction.test.ts` | Deterministic action verification and terminal execution evidence |
| `concurrency.test.ts` | Duplicate claims, independent concurrent tasks, approval, rejection, step limits, authorization before result reporting |
| `agentWorkflow.test.ts` | Verified multi-action completion, terminal approval workflow, conversational responses |
| `recovery.test.ts` | Corrective execution, non-duplication of successful actions, inconclusive results and correction-service failure |
| `authorization.test.ts` | JWT authorization and cross-user resource boundaries |
| `cors.test.ts` | Cross-origin policy |
| `rateLimit.test.ts` | Request throttling |
| `validation.test.ts` | Input and AI-response validation |
| `actionResult.test.ts` | Action-result schema and execution result handling |
| `desktop.spec.ts` | Seven Chromium scenarios: window interactions, file navigation, agent action, terminal approval, refresh persistence, logout and invalid-session handling |
| Python CI check | FastAPI liveness and rejection of an unauthenticated internal agent request |

### Run backend checks

Start an isolated local MongoDB instance on port `27017` before running the integration tests. Tests use dedicated test databases; do not point a test environment at production data.

```bash
cd server-web
npm ci
npm audit --omit=dev --audit-level=high
npx tsc --noEmit
npx tsc
node --test --test-concurrency=1 -r ts-node/register src/services/verifyAction.test.ts src/tests/concurrency.test.ts src/tests/agentWorkflow.test.ts src/tests/recovery.test.ts src/tests/authorization.test.ts src/tests/cors.test.ts src/tests/rateLimit.test.ts src/tests/validation.test.ts src/tests/actionResult.test.ts
```

### Run browser tests

```bash
cd my-app
npm ci
npx playwright install chromium
npm run build
npx playwright test
```

On Linux CI, use `npx playwright install --with-deps chromium` if system dependencies need to be installed. Playwright starts a separate production Next.js server at `http://127.0.0.1:3100`; the suite mocks authentication and agent API calls to exercise the frontend independently of a live LLM. Failure traces and screenshots are retained and uploaded by CI when present.

### Python smoke checks

From `server-agent/`, run `uv sync --locked --no-dev`, then use the following as a local smoke-check script. Set `AGENT_INTERNAL_TOKEN` in the environment or `.env` before testing.

```python
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)
assert client.get("/health").status_code == 200
assert client.post("/api/agent/message", json={}).status_code == 401
print("Python health and internal authentication checks passed")
```

Run it with `uv run --locked python <script-name>.py`.

### CI pipeline

```mermaid
flowchart LR
    A[Push / pull request / manual dispatch] --> B[Backend checks]
    A --> C[Browser checks]
    A --> D[Python checks]
    B --> E[MongoDB, audit, typecheck, build, tests]
    C --> F[Audit, Next.js build, Chromium tests]
    D --> G[Locked uv install, health and auth]
    F -->|On failure| H[Upload Playwright diagnostics]
```

GitHub reported a **successful** `Computer Agent CI` run for the reviewed source commit [`04ad353`](https://github.com/khair-eddine-ladhari/computer_use-ai-agent/commit/04ad353bcf59aeb97dbb8d3da1ed5a96d76a9e77). The badge at the top reflects the current workflow status. This confirms the configured CI run, not a comprehensive live Gemini benchmark, security audit, or production deployment.

## Repository structure

```text
computer_use-ai-agent/
├── .github/workflows/
│   └── tests.yml                 # Three-service continuous integration
├── my-app/                       # Next.js desktop and agent UI
│   ├── src/
│   │   ├── agent/                # Tool contracts, execution and result reporting
│   │   ├── app/                  # Next.js application and auth gate
│   │   ├── components/           # Desktop, windows, apps, approvals and activity
│   │   ├── lib/                  # API client, snapshot, simulated filesystem/terminal
│   │   └── store/                # Zustand desktop, agent and authentication state
│   ├── tests/e2e/                # Playwright browser tests
│   ├── playwright.config.ts
│   └── package.json
├── server-web/                   # Node.js / Express orchestration
│   ├── src/
│   │   ├── db/                   # MongoDB connection
│   │   ├── middleware/           # Auth, CORS, rate limits, security and errors
│   │   ├── models/               # User, Conversation, Task, AuditLog, Memory
│   │   ├── routes/               # Auth, agent and task endpoints
│   │   ├── schemas/              # Zod request and response validation
│   │   ├── services/             # Deterministic verification and correction client
│   │   └── tests/                # Workflow, recovery, concurrency and security tests
│   ├── package.json
│   └── tsconfig.json
├── server-agent/                 # Python AI planning service
│   ├── api/                      # FastAPI routes and Pydantic schemas
│   ├── crew/                     # CrewAI agent, task, router and correction workflow
│   ├── llm/                      # Gemini configuration and model selection
│   ├── tools/                    # Validated desktop tools and virtual file tree
│   ├── main.py
│   ├── pyproject.toml
│   └── uv.lock
└── README.md
```

## Roadmap

| Status | Milestone |
| --- | --- |
| Implemented | Simulated desktop, multi-action AI planning and typed execution |
| Implemented | Backend verification, correction batches and bounded task recovery |
| Implemented | Human approval, task concurrency controls, audit persistence |
| Implemented | User registration/login, JWT authorization and session restoration |
| Implemented | Automated backend, browser and Python CI checks |
| Planned | Durable long-term memory and retrieval of past verified failures and successful strategies, with owner isolation |
| Planned | Expanded evaluation of live-model planning, recovery effectiveness, cost and latency |
| Planned | Dockerfiles and Docker Compose for reproducible multi-service deployment |
| Planned | Continuous deployment, hosting, environment-specific configuration and operational monitoring |
| Planned | Distributed concurrency controls, stronger session handling and production security review |
| Potential extension | Screenshot/vision-based perception or controlled real browser/computer integration with a separate security boundary |

The current project focuses on building a reliable agent execution architecture inside a controlled environment. Persistent self-learning, real browser/OS control, Dockerized application deployment and continuous delivery are not claimed as completed capabilities.

## Author

**Khair Eddine Ladhari** — Computer Science student and AI engineering enthusiast.

[GitHub](https://github.com/khair-eddine-ladhari) · [Project repository](https://github.com/khair-eddine-ladhari/computer_use-ai-agent)

Built as an independent engineering project to explore agentic systems, full-stack development, reliable AI tool execution, security, and automated software quality.

## License

No `LICENSE` file was present in the reviewed repository. Public source visibility does not by itself grant an open-source license. Contact the repository owner for permissions beyond those granted by GitHub's terms or applicable law.

---

<div align="center">

**Plan → Authorize → Execute → Verify → Recover**

An AI agent should not just request an action. It should establish whether the action worked.

</div>
