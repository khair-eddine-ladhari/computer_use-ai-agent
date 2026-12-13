import express, { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import mongoose from "mongoose";
import Conversation from "../models/Conversation";
import Task, { type TaskStatus } from "../models/Task";
import AuditLog from "../models/AuditLog";
import { requireFields } from "../middleware/validation";
import { verifyAction } from "../services/verifyAction";
import { requestCorrection } from "../services/requestCorrection";
const router = express.Router();


// Describe only actions that were actually verified in this batch.
function summarizeVerifiedActions(logs: Array<{
  tool: string;
  args: unknown;
  message?: string | null;
}>): string {
  const lines = logs.map((log) => {
    const args = (log.args ?? {}) as Record<string, unknown>;
    const app = String(args.appId ?? "application");
    switch (log.tool) {
      case "open_app":
        return `The ${app} is now open.`;
      case "close_app":
        return log.message === `${app} is already closed`
          ? `The ${app} is already closed.`
          : `The ${app} has been closed.`;
      default:
        return log.message ? `${log.message.replace(/[.!?]+$/, "")}.` : "Desktop action verified.";
    }
  });
  return [...new Set(lines)].join(" ") || "All desktop actions verified successfully.";
}

async function saveFinalMessage(sessionId: string, text: string) {
  await Conversation.updateOne(
    { sessionId },
    { $push: { messages: { role: "agent", text, timestamp: Date.now() } } }
  );
}

async function isBatchFinished(
  taskId: string,
  batchNumber: number
): Promise<boolean> {

  const filter = { taskId, batchNumber };

  const pendingCount = await AuditLog.countDocuments({
    ...filter,
    result: { $in: ["pending", "executing"] },
  });

  const totalCount = await AuditLog.countDocuments(filter);

  return totalCount > 0 && pendingCount === 0;
}
async function getBatchVerification(
  taskId: string,
  batchNumber: number
) {
  const logs = await AuditLog.find({
    taskId,
    batchNumber,
  })
    .sort({ timestamp: 1 })
    .lean();

  if (logs.length === 0) {
    return { status: "pending" as const, logs };
  }

  if (logs.some((log) => log.result === "pending" || log.result === "executing")) {
    return { status: "pending" as const, logs };
  }

  if (logs.some((log) => log.result === "blocked")) {
    return { status: "has_rejection" as const, logs };
  }

  if (
    logs.some(
      (log) =>
        log.result === "failed" ||
        log.verificationStatus === "failed"
    )
  ) {
    return { status: "needs_review" as const, logs };
  }

  if (
    logs.some((log) => log.verificationStatus !== "verified")
  ) {
    return { status: "inconclusive" as const, logs };
  }

  return { status: "verified" as const, logs };
}
// Called under the existing per-task mutex. Only unclaimed actions are blocked.
const STEP_LIMIT_MESSAGE = "Maximum execution step limit reached.";

async function blockBudgetPendingActions(taskId: string, batchNumber: number): Promise<string[]> {
  await AuditLog.updateMany(
    { taskId, batchNumber, result: "pending" },
    { $set: { result: "blocked", message: STEP_LIMIT_MESSAGE } }
  );
  const blocked = await AuditLog.find({ taskId, batchNumber, result: "blocked" }).select("_id").lean();
  return blocked.map(log => String(log._id));
}

// Called under the existing per-task mutex. Never replan a blocked batch.
async function settleRejectedBatch(taskId: string, batchNumber: number) {
  const batch = await getBatchVerification(taskId, batchNumber);
  const logs = batch.logs;
  const filter = {
  _id: taskId,
  batchNumber,
  status: {
    $in: ["running", "waiting_approval"] as TaskStatus[],
  },
};

  if (batch.status === "pending") {
    const executing = logs.some(l => l.result === "executing");
    const waiting = logs.some(l => l.result === "pending" && l.requiresApproval && !l.approved);
    await Task.updateOne(filter, { $set: {
      status: !executing && waiting ? "waiting_approval" : "running"
    }});
    return;
  }
  if (batch.status !== "has_rejection") return;

  const verified = logs.filter(l => l.result === "success" && l.verificationStatus === "verified");
  const blocked = logs.filter(l => l.result === "blocked");
  const unresolved = logs.filter(l => l.result !== "blocked" &&
    !(l.result === "success" && l.verificationStatus === "verified"));
  const budgetBlocked = blocked.filter(l => l.message === STEP_LIMIT_MESSAGE);
  const rejected = blocked.filter(l => l.message !== STEP_LIMIT_MESSAGE).map(l => describeCall({tool: l.tool, args: l.args as Record<string, unknown>}));
  const budgetDescriptions = budgetBlocked.map(l => describeCall({tool: l.tool, args: l.args as Record<string, unknown>}));
  const status: TaskStatus = unresolved.length ? "inconclusive" : verified.length ? "partially_completed" : budgetBlocked.length ? "failed" : "cancelled";
  const result = [
    verified.length ? summarizeVerifiedActions(verified) : "",
    rejected.length ? `Rejected or blocked: ${rejected.join("; ")}.` : "",
    budgetDescriptions.length ? `Blocked by execution limit: ${budgetDescriptions.join("; ")}.` : "",
    unresolved.length ? "Other actions failed or could not be verified. No automatic correction was attempted after blocking." : "",
    status === "cancelled" ? "Task cancelled." : ""
  ].filter(Boolean).join(" ");
  const task = await Task.findOneAndUpdate(filter, {
    $set: {status, result, finishedAt: new Date()},
    $unset: {error: 1}
  }, {returnDocument: "after", runValidators: true});
  if (task) await saveFinalMessage(task.sessionId, result);
}

async function claimTaskForReview(
  taskId: string,
  batchNumber: number
): Promise<boolean> {

  const pendingCount = await AuditLog.countDocuments({
    taskId,
    batchNumber,
    result: { $in: ["pending", "executing"] },
  });

  if (pendingCount !== 0) return false;

  const totalCount = await AuditLog.countDocuments({
    taskId,
    batchNumber,
  });

  if (totalCount === 0) return false;

  const task = await Task.findOneAndUpdate(
    {
      _id: taskId,
      status: "running",
      batchNumber,
    },
    {
      $set: { status: "reviewing" },
      $inc: { reviewCount: 1 },
    },
    { returnDocument: "after" }
  );

  return task !== null;
}



async function processCorrection(taskId: string): Promise<ClientAction[]> {
  const task = await Task.findOne({
    _id: taskId,
    status: "reviewing",
  });

  if (!task) return [];

  // Never automatically retry an action rejected by the user.
  const logs = await AuditLog.find({
    taskId,
    batchNumber: task.batchNumber,
  }).sort({ timestamp: 1 });

  if (logs.some((log) => log.result === "blocked")) {
    await Task.updateOne(
      { _id: taskId, status: "reviewing" },
      {
        $set: {
          status: "failed",
          error: "An action was rejected or blocked.",
          finishedAt: new Date(),
        },
      }
    );
    return [];
  }

  if (task.currentStep >= task.maxSteps || task.reviewCount > task.maxReviews) {
    await Task.updateOne({_id: taskId, status: "reviewing"}, {$set: {status: "failed", error: "Execution or review limit reached.", finishedAt: new Date()}});
    return [];
  }
  // Atomically reserve one CrewAI call.
  // Use $expr to compare the two fields in MongoDB.
  const reserved = await Task.findOneAndUpdate(
    {
      _id: taskId,
      status: "reviewing",
      $expr: {
        $lt: ["$agentCallCount", "$maxAgentCalls"],
      },
    },
    {
      $inc: { agentCallCount: 1 },
      
    },
    { returnDocument: "after" }
  );

  if (!reserved) {
    await Task.updateOne(
      {
        _id: taskId,
        status: "reviewing",
        $expr: {
          $gte: ["$agentCallCount", "$maxAgentCalls"],
        },
      },
      {
        $set: {
          status: "failed",
          error: "Maximum CrewAI calls reached.",
          finishedAt: new Date(),
        },
      }
    );
    return [];
  }

  try {
    const correction = await requestCorrection(
      reserved.goal,
      logs.map((log) => ({
        tool: log.tool,
        args: log.args as Record<string, unknown>,
        result: log.result,
        verificationStatus: log.verificationStatus,
        verificationMessage: log.verificationMessage,
        message: log.message,
      })),
      reserved.latestDesktop ?? null
    );

    const nextBatch = reserved.batchNumber + 1;

    if (correction.toolCalls.length === 0) {
      await Task.updateOne(
        { _id: taskId, status: "reviewing" },
        {
          $set: {
            status: "inconclusive",
            result: correction.reply.text,
            finishedAt: new Date(),
          },
        }
      );
      return [];
    }

    if (correction.toolCalls.length > reserved.maxSteps - reserved.currentStep) {
      await Task.updateOne({_id: taskId, status: "reviewing"}, {$set: {status: "failed", error: "Correction exceeds remaining execution budget.", finishedAt: new Date()}});
      return [];
    }
    // Register the new actions.
    const actions: ClientAction[] = [];
    for (const call of correction.toolCalls) {
      const log = await AuditLog.create({
        sessionId: reserved.sessionId,
        taskId: String(reserved._id),
        batchNumber: nextBatch,
        tool: call.tool,
        args: call.args,
        result: "pending",
        requiresApproval: APPROVAL_TOOLS.has(call.tool),
        approved: false,
        timestamp: Date.now(),
      });
      actions.push({
        id: String(log._id),
        tool: call.tool,
        args: call.args,
        requiresApproval: APPROVAL_TOOLS.has(call.tool),
      });
    }

    await Task.updateOne(
      {
        _id: taskId,
        status: "reviewing",
        batchNumber: reserved.batchNumber,
      },
      {
        $set: {
          batchNumber: nextBatch,
          status: correction.toolCalls.some((call) =>
            APPROVAL_TOOLS.has(call.tool)
          )
            ? "waiting_approval"
            : "running",
        },
      }
    );
    return actions;
  } catch (error) {
    await Task.updateOne(
      { _id: taskId, status: "reviewing" },
      {
        $set: {
          status: "failed",
          error:
            error instanceof Error
              ? error.message
              : "Correction request failed",
          finishedAt: new Date(),
        },
      }
    );
    return [];
  }
}



interface AgentMessageBody {
  text: string;
  sessionId: string;
  desktop?: unknown;
}
interface AgentServerResponse {
  reply: { id: string; role: string; text: string; timestamp: number };
  toolCalls: Array<{ tool: string; args: Record<string, unknown> }>;
  messageType: "chat" | "task";
}

// What the browser receives for each action.
interface ClientAction {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  requiresApproval: boolean;
}

const AGENT_SERVER_URL = process.env.AGENT_SERVER_URL || "http://localhost:8000";
const HISTORY_LIMIT = 10;
const AGENT_TIMEOUT_MS = 90_000;
const BUSY_MESSAGE = "The model is busy right now. Please try again in a moment.";

// Tools that need a human's OK before they run.
// Decided here, in code. The model can't change this list.
const APPROVAL_TOOLS = new Set(["run_command"]);

function describeCall(call: { tool: string; args: Record<string, unknown> }): string {
  if (call.tool === "run_command") {
    return `run "${String(call.args.command)}" in the terminal`;
  }
  return call.tool;
}

async function readErrorDetail(agentRes: {
  status: number;
  text(): Promise<string>;
}): Promise<string> {
  const fallback = `agent-server responded with ${agentRes.status}`;
  try {
    const body = JSON.parse(await agentRes.text()) as { detail?: unknown };
    return typeof body.detail === "string" ? body.detail : fallback;
  } catch {
    return fallback;
  }
}

function isTimeout(err: unknown): boolean {
  const e = err as { name?: string; cause?: { code?: string } } | null;
  return (
    e?.name === "TimeoutError" ||
    e?.name === "AbortError" ||
    e?.cause?.code === "UND_ERR_HEADERS_TIMEOUT" ||
    e?.cause?.code === "UND_ERR_BODY_TIMEOUT"
  );
}

router.post(
  "/message",
  requireFields(["text", "sessionId"]),
  async (req: Request<{}, {}, AgentMessageBody>, res: Response, next: NextFunction) => {
    const { text, sessionId, desktop } = req.body;
    let task = null;

    try {
      // 1. Load recent history BEFORE saving the new message.
      let conversation = await Conversation.findOne({ sessionId });
      const history = (conversation?.messages ?? [])
        .slice(-HISTORY_LIMIT)
        .map((m) => ({ role: m.role, text: m.text }));

      // 2. Ask the AI brain.

      task = await Task.create({
  sessionId,
  goal: text,
  status: "running",
  startedAt: new Date(),
  agentCallCount: 1,
  maxAgentCalls: 3,
  batchNumber: 0,
});


      const agentRes = await fetch(`${AGENT_SERVER_URL}/api/agent/message`, {
        method: "POST",
        
headers: {
  "Content-Type": "application/json",
  "X-Agent-Token": process.env.AGENT_INTERNAL_TOKEN ?? "",
},

        body: JSON.stringify({
  text,
  sessionId,
  history,
  desktop: JSON.stringify(desktop ?? {}).length < 4000 ? desktop : undefined,
}),
        signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
      });

      if (!agentRes.ok) {
        const detail = await readErrorDetail(agentRes);
        console.error(`agent-server responded with ${agentRes.status}: ${detail}`);
        task.status = "failed";
        task.error = detail;
        task.finishedAt = new Date();
        await task.save();

        if (agentRes.status === 503) {
          res.set("Retry-After", "5");
          res.status(503).json({ code: "model_busy", message: detail || BUSY_MESSAGE });
        } else {
          res.status(502).json({ code: "agent_error", message: detail });
        }
        return;
      }

      const agentData = (await agentRes.json()) as AgentServerResponse;
      const toolCalls = agentData.toolCalls || [];
      if (agentData.messageType !== "task" || toolCalls.length === 0) {
  task.status = "completed";
  task.result = agentData.reply.text;
  task.finishedAt = new Date();
  await task.save();
}

      if (toolCalls.length > task.maxSteps) {
        task.status = "failed";
        task.error = "Initial plan exceeds execution budget.";
        task.finishedAt = new Date();
        await task.save();
        res.status(422).json({error: task.error});
        return;
      }
      // 3. Only real tasks get a Task document.
      

      // 4. Log each action as "pending". The browser reports the real
      //    outcome later, or a human approves or rejects it first.
      const actions: ClientAction[] = [];
      for (const call of toolCalls) {
        const requiresApproval = APPROVAL_TOOLS.has(call.tool);
        const log = await AuditLog.create({
          sessionId,
          taskId: task?.id,
          tool: call.tool,
          args: call.args,
          result: "pending",
          requiresApproval,
          approved: false,
          timestamp: Date.now(),
        });
        actions.push({
          id: String(log._id),
          tool: call.tool,
          args: call.args,
          requiresApproval,
        });
      }

      // If something is waiting for approval, don't let the reply claim it's done.
      const waiting = actions.filter((a) => a.requiresApproval);
      const replyText = waiting.length
        ? `I need your approval to ${waiting.map(describeCall).join(" and ")}.`
        : agentData.reply.text;

      // 5. Save the new exchange.
      const userMessage = { role: "user" as const, text, timestamp: Date.now() };
      const agentMessage = { role: "agent" as const, text: replyText, timestamp: Date.now() };

      if (!conversation) {
        conversation = new Conversation({ sessionId, messages: [] });
      }
      conversation.messages.push(userMessage, agentMessage);
      await conversation.save();

 if (task && task.status !== "completed") {
  task.status = waiting.length > 0
    ? "waiting_approval"
    : "running";

  task.result = undefined;
  task.finishedAt = undefined;

  await task.save();
}

      res.json({
        reply: { id: crypto.randomUUID(), ...agentMessage },
        toolCalls: actions,
        taskId: String(task._id),
      });
    } catch (err) {
      if (task) {
        task.status = "failed";
        task.error = err instanceof Error ? err.message : "Unknown error";
        task.finishedAt = new Date();
        await task.save().catch(() => {});
      }

      console.error("Failed to process agent message:", err);

      if (isTimeout(err)) {
        res.set("Retry-After", "5");
        res.status(503).json({ code: "model_busy", message: BUSY_MESSAGE });
        return;
      }

      if (err instanceof TypeError && err.message === "fetch failed") {
        res.status(502).json({
          code: "agent_unreachable",
          message: "Couldn't reach the agent server. Is it running?",
        });
        return;
      }

      next(err);
    }
  }
);

router.get("/history/:sessionId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const conversation = await Conversation.findOne({ sessionId: req.params.sessionId });
    res.json({ messages: conversation?.messages ?? [] });
  } catch (err) {
    next(err);
  }
});

router.get("/activity/:sessionId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sessionId } = req.params;

    const [logs, tasks] = await Promise.all([
      AuditLog.find({ sessionId }).sort({ timestamp: -1 }).limit(50).lean(),
      Task.find({ sessionId }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const goals = new Map(tasks.map((t) => [String(t._id), t.goal]));

    res.json({
      actions: logs.map((l) => ({
        id: String(l._id),
        tool: l.tool,
        args: l.args,
        result: l.result,
        message: l.message,
        timestamp: l.timestamp,
        goal: l.taskId ? goals.get(l.taskId) ?? null : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Single-process task mutex. All action mutations share this lock.
const taskLocks = new Map<string, Promise<void>>();
function serializeAction<B = unknown>(handler: (req: Request<{id: string}, {}, B>, res: Response, next: NextFunction) => Promise<void>) {
  return async (req: Request<{id: string}, {}, B>, res: Response, next: NextFunction) => {
    let release: (() => void) | undefined;
    let key: string | undefined;
    let tail: Promise<void> | undefined;
    try {
      const action = mongoose.isValidObjectId(req.params.id)
        ? await AuditLog.findById(req.params.id).select("taskId").lean() : null;
      key = action?.taskId ?? req.params.id;
      const previous = taskLocks.get(key) ?? Promise.resolve();
      const gate = new Promise<void>(resolve => { release = resolve; });
      tail = previous.then(() => gate);
      taskLocks.set(key, tail);
      await previous;
      await handler(req, res, next);
    } catch (err) { next(err); }
    finally {
      release?.();
      if (key && tail && taskLocks.get(key) === tail) taskLocks.delete(key);
    }
  };
}

router.post("/actions/:id/authorize", serializeAction(async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id;
    if (!mongoose.isValidObjectId(id)) { res.status(400).json({error: "Invalid action id"}); return; }
    const action = await AuditLog.findById(id);
    const task = action?.taskId ? await Task.findById(action.taskId) : null;
    if (!action || !task || !["running", "waiting_approval"].includes(task.status) || task.batchNumber !== action.batchNumber) {
      res.status(409).json({error: "Task is inactive or outdated"}); return;
    }
    if (task.currentStep >= task.maxSteps) {
      const blockedActionIds = await blockBudgetPendingActions(String(task._id), task.batchNumber);
      await settleRejectedBatch(String(task._id), task.batchNumber);
      const latest = await Task.findById(task._id).lean();
      res.status(409).json({ok: false, error: STEP_LIMIT_MESSAGE,
        taskId: String(task._id), status: latest?.status ?? null,
        result: latest?.result ?? null, blockedActionIds, toolCalls: []});
      return;
    }
    const claimed = await AuditLog.findOneAndUpdate(
      {_id: id, result: "pending", $or: [{requiresApproval: false}, {approved: true}]},
      {$set: {result: "executing", executionStartedAt: new Date()}},
      {returnDocument: "after", runValidators: true}
    );
    if (!claimed) { res.status(409).json({error: "Action cannot be claimed"}); return; }
    await Task.updateOne({_id: task._id}, {$inc: {currentStep: 1}});
    res.json({ok: true});
  } catch (err) { next(err); }
}));

// A human said yes. The browser may now run the action.
router.post(
  "/actions/:id/approve",
  serializeAction(async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        res.status(400).json({ error: "Invalid action id" });
        return;
      }

      const candidate = await AuditLog.findById(id);
      const activeTask = candidate?.taskId ? await Task.findById(candidate.taskId) : null;
      if (!activeTask || !["running", "waiting_approval"].includes(activeTask.status) || activeTask.batchNumber !== candidate?.batchNumber) {
        res.status(409).json({error: "Task is no longer active"}); return;
      }
      const log = await AuditLog.findOneAndUpdate(
        { _id: id, result: "pending", requiresApproval: true, approved: false },
        { approved: true },
        { returnDocument: "after" }
      );
      if (!log) {
        res.status(409).json({ error: "Action is not waiting for approval" });
        return;
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  })
);

// A human said no to one action. Leave other actions available.
router.post(
  "/actions/:id/reject",
  serializeAction(async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        res.status(400).json({ error: "Invalid action id" });
        return;
      }

      const candidate = await AuditLog.findById(id);
      const activeTask = candidate?.taskId ? await Task.findById(candidate.taskId) : null;
      if (!activeTask || !["running", "waiting_approval"].includes(activeTask.status) || activeTask.batchNumber !== candidate?.batchNumber) {
        res.status(409).json({error: "Task is no longer active"}); return;
      }
      const log = await AuditLog.findOneAndUpdate(
        { _id: id, result: "pending", requiresApproval: true, approved: false },
        { $set: { result: "blocked", message: "rejected by user" } },
        { returnDocument: "after" }
      );
      if (!log) {
        res.status(409).json({ error: "Action is not waiting for approval" });
        return;
      }

      const blockedActionIds = [String(log._id)];
      await settleRejectedBatch(String(activeTask._id), activeTask.batchNumber);

      const latestTask = log.taskId ? await Task.findById(log.taskId).lean() : null;
      res.json({
        ok: true,
        taskId: log.taskId ?? null,
        status: latestTask?.status ?? null,
        toolCalls: [],
        blockedActionIds,
        result: latestTask?.result ?? null,
        error: latestTask?.error ?? null,
      });
    } catch (err) {
      next(err);
    }
  })
);

// The browser reports what actually happened when it ran the action.
router.post(
  "/actions/:id/result",
  serializeAction(async (
    req: Request<
  { id: string },
  {},
  {
    result?: string;
    message?: string;
    desktop?: unknown;
  }
>,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const { id } = req.params;
      const { result, message, desktop } = req.body;

      if (!mongoose.isValidObjectId(id)) {
        res.status(400).json({ error: "Invalid action id" });
        return;
      }
      if (result !== "success" && result !== "failed") {
        res.status(400).json({ error: "result must be 'success' or 'failed'" });
        return;
      }


      const validDesktop =
  desktop !== null &&
  typeof desktop === "object" &&
  !Array.isArray(desktop) &&
  JSON.stringify(desktop).length <= 4000 &&
  Array.isArray(
    (desktop as Record<string, unknown>).openWindows
  ) &&
  (
    (desktop as Record<string, unknown>).openWindows as unknown[]
  ).every(
    (w) =>
      w !== null &&
      typeof w === "object" &&
      !Array.isArray(w) &&
      typeof (w as Record<string, unknown>).app === "string" &&
      typeof (w as Record<string, unknown>).minimized === "boolean" &&
      typeof (w as Record<string, unknown>).focused === "boolean"
  );

      const log = await AuditLog.findOne({_id: id, result: "executing"});
      if (!log) { res.status(409).json({error: "Action was not authorized or is already finished"}); return; }
      const verification = validDesktop
        ? verifyAction({id: String(log._id), tool: log.tool, args: log.args}, desktop as Parameters<typeof verifyAction>[1], result)
        : {status: result === "failed" ? "failed" as const : "unknown" as const, message: "No valid desktop snapshot available."};
      const finalized = await AuditLog.updateOne({_id: id, result: "executing"}, {$set: {
        result, message: typeof message === "string" ? message.slice(0, 300) : undefined,
        ...(validDesktop ? {desktopAfter: desktop} : {}),
        verificationStatus: verification.status, verificationMessage: verification.message.slice(0, 500), executionFinishedAt: new Date()
      }});
      if (!finalized.matchedCount) { res.status(409).json({error: "Action already finalized"}); return; }

let nextActions: ClientAction[] = [];
let blockedActionIds: string[] = [];

// Update the task associated with this action.
if (log.taskId) {
  const task = await Task.findById(log.taskId);

  if (task && task.batchNumber === log.batchNumber &&
      (task.status === "running" || task.status === "waiting_approval")) {

    task.lastActionId = String(log._id);
    task.lastActionResult = result;
   const executionMessage =
  typeof message === "string"
    ? message.slice(0, 200)
    : "";

task.lastActionMessage = [
  executionMessage,
  `Verification: ${verification.status}`,
  verification.message,
]
  .filter(Boolean)
  .join(" | ")
  .slice(0, 500);

    if (validDesktop) {
      task.latestDesktop =
        desktop as Record<string, unknown>;
    }

    task.status = "running";

    const updated = await Task.updateOne(
      { _id: task._id, batchNumber: log.batchNumber,
        status: { $in: ["running", "waiting_approval"] } },
      { $set: {
        lastActionId: task.lastActionId,
        lastActionResult: task.lastActionResult,
        lastActionMessage: task.lastActionMessage,
        ...(validDesktop ? { latestDesktop: task.latestDesktop } : {}),
        status: "running",
      } }
    );

// Exhausted budget: block pending actions before checking batch completion.
// Already executing actions remain untouched and can report normally.
if (updated.matchedCount > 0 && task.currentStep >= task.maxSteps) {
  blockedActionIds = await blockBudgetPendingActions(String(task._id), task.batchNumber);
}

const finished = updated.matchedCount > 0 && await isBatchFinished(
  String(task._id),
  task.batchNumber
);

if (!finished && updated.matchedCount > 0) {
  const blocked = await AuditLog.exists({taskId: String(task._id), batchNumber: task.batchNumber, result: "blocked"});
  if (blocked) await settleRejectedBatch(String(task._id), task.batchNumber);
}

if (finished) {
  const batch = await getBatchVerification(
  String(task._id),
  task.batchNumber
);

  if (batch.status === "has_rejection") {
    await settleRejectedBatch(String(task._id), task.batchNumber);
  } else if (batch.status === "verified") {
    // All actions were successfully verified.
    const completed = await Task.findOneAndUpdate(
      {
        _id: task._id,
        batchNumber: log.batchNumber,
        status: "running",
      },
      {
        $set: {
          status: "completed",
          result: summarizeVerifiedActions(batch.logs),
          finishedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    if (completed) {
      await saveFinalMessage(completed.sessionId, completed.result ?? "Task completed successfully.");
      console.log(
        `[Agent] Task ${task._id} completed successfully.`
      );
    }
  } else if (batch.status === "needs_review") {
    // A failed action requires correction.
    const claimed = await claimTaskForReview(
  String(task._id),
  task.batchNumber
);

    if (claimed) {
  console.log(
    `[Agent] Requesting CrewAI correction for task ${task._id}`
  );

  nextActions = await processCorrection(String(task._id));
  const finalTask = await Task.findById(task._id).lean();
  if (finalTask?.status === "failed") {
    await saveFinalMessage(finalTask.sessionId, `Task failed: ${finalTask.error ?? "Unable to complete the requested task."}`);
  } else if (finalTask?.status === "inconclusive") {
    await saveFinalMessage(finalTask.sessionId, `Unable to verify the task: ${finalTask.error ?? "The requested result could not be confirmed."}`);
  }
}
  } else if (batch.status === "inconclusive") {
    // Do not claim success without sufficient evidence.
    const inconclusive = await Task.findOneAndUpdate(
      {
        _id: task._id,
        batchNumber: log.batchNumber,
        status: "running",
      },
      {
        $set: {
          status: "inconclusive",
          result: "Some desktop actions could not be verified.",
          finishedAt: new Date(),
        },
      }
    );

    if (inconclusive) {
      await saveFinalMessage(task.sessionId, "Unable to verify the task: The requested result could not be confirmed.");
    }
    console.log(
      `[Agent] Task ${task._id} is inconclusive.`
    );
  }
}

  }
}

const latestTask = log.taskId ? await Task.findById(log.taskId).lean() : null;
res.json({
  ok: true,
  taskId: log.taskId ?? null,
  status: latestTask?.status ?? null,
  batchNumber: latestTask?.batchNumber ?? null,
  agentCallCount: latestTask?.agentCallCount ?? null,
  maxAgentCalls: latestTask?.maxAgentCalls ?? null,
  toolCalls: nextActions,
  blockedActionIds,
  result: latestTask?.result ?? null,
  error: latestTask?.error ?? null,
});
    } catch (err) {
      next(err);
    }
  }
));

export default router;