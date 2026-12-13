import express, { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import mongoose from "mongoose";
import Conversation from "../models/Conversation";
import Task, { type TaskStatus } from "../models/Task";
import AuditLog from "../models/AuditLog";
import { requireAuth } from "../middleware/auth";
import { requireFields } from "../middleware/validation";
import { verifyAction } from "../services/verifyAction";
import { requestCorrection } from "../services/requestCorrection";
import {
  agentMessageSchema,
  agentResponseSchema,
} from "../schemas/agent";
const router = express.Router();
router.use(requireAuth);

const AGENT_SERVER_URL = process.env.AGENT_SERVER_URL || "http://localhost:8000";
const HISTORY_LIMIT = 10;
const AGENT_TIMEOUT_MS = 90_000;
const BUSY_MESSAGE = "The model is busy right now. Please try again in a moment.";
const STEP_LIMIT_MESSAGE = "Maximum execution step limit reached.";
const APPROVAL_TOOLS = new Set(["run_command"]);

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
interface ClientAction {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  requiresApproval: boolean;
}

function validSessionId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function describeCall(call: { tool: string; args: Record<string, unknown> }): string {
  return call.tool === "run_command"
    ? `run "${String(call.args.command)}" in the terminal`
    : call.tool;
}

// Describe only actions that were actually verified in this batch.
function summarizeVerifiedActions(logs: Array<{
  tool: string;
  args: unknown;
  message?: string | null;
}>): string {
  const lines = logs.map(log => {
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

async function saveFinalMessage(ownerId: string, sessionId: string, text: string) {
  await Conversation.updateOne(
    { ownerId, sessionId },
    { $push: { messages: { role: "agent", text, timestamp: Date.now() } } }
  );
}

async function isBatchFinished(ownerId: string, taskId: string, batchNumber: number): Promise<boolean> {
  const filter = { ownerId, taskId, batchNumber };
  const pendingCount = await AuditLog.countDocuments({ ...filter, result: { $in: ["pending", "executing"] } });
  const totalCount = await AuditLog.countDocuments(filter);
  return totalCount > 0 && pendingCount === 0;
}

async function getBatchVerification(ownerId: string, taskId: string, batchNumber: number) {
  const logs = await AuditLog.find({ ownerId, taskId, batchNumber }).sort({ timestamp: 1 }).lean();
  if (!logs.length || logs.some(log => log.result === "pending" || log.result === "executing")) {
    return { status: "pending" as const, logs };
  }
  if (logs.some(log => log.result === "blocked")) return { status: "has_rejection" as const, logs };
  if (logs.some(log => log.result === "failed" || log.verificationStatus === "failed")) {
    return { status: "needs_review" as const, logs };
  }
  if (logs.some(log => log.verificationStatus !== "verified")) return { status: "inconclusive" as const, logs };
  return { status: "verified" as const, logs };
}

// Called under the per-task mutex. Only unclaimed actions are blocked.
async function blockBudgetPendingActions(ownerId: string, taskId: string, batchNumber: number): Promise<string[]> {
  await AuditLog.updateMany(
    { ownerId, taskId, batchNumber, result: "pending" },
    { $set: { result: "blocked", message: STEP_LIMIT_MESSAGE } }
  );
  const blocked = await AuditLog.find({ ownerId, taskId, batchNumber, result: "blocked" }).select("_id").lean();
  return blocked.map(log => String(log._id));
}

// Never replan a rejected batch.
async function settleRejectedBatch(ownerId: string, taskId: string, batchNumber: number) {
  const batch = await getBatchVerification(ownerId, taskId, batchNumber);
  const logs = batch.logs;
  const filter = {
    ownerId, _id: taskId, batchNumber,
    status: { $in: ["running", "waiting_approval"] as TaskStatus[] },
  };
  if (batch.status === "pending") {
    const executing = logs.some(l => l.result === "executing");
    const waiting = logs.some(l => l.result === "pending" && l.requiresApproval && !l.approved);
    await Task.updateOne(filter, { $set: { status: !executing && waiting ? "waiting_approval" : "running" } });
    return;
  }
  if (batch.status !== "has_rejection") return;
  const verified = logs.filter(l => l.result === "success" && l.verificationStatus === "verified");
  const blocked = logs.filter(l => l.result === "blocked");
  const unresolved = logs.filter(l => l.result !== "blocked" && !(l.result === "success" && l.verificationStatus === "verified"));
  const budgetBlocked = blocked.filter(l => l.message === STEP_LIMIT_MESSAGE);
  const rejected = blocked.filter(l => l.message !== STEP_LIMIT_MESSAGE).map(l => describeCall({ tool: l.tool, args: l.args as Record<string, unknown> }));
  const budgetDescriptions = budgetBlocked.map(l => describeCall({ tool: l.tool, args: l.args as Record<string, unknown> }));
  const status: TaskStatus = unresolved.length ? "inconclusive" : verified.length ? "partially_completed" : budgetBlocked.length ? "failed" : "cancelled";
  const result = [
    verified.length ? summarizeVerifiedActions(verified) : "",
    rejected.length ? `Rejected or blocked: ${rejected.join("; ")}.` : "",
    budgetDescriptions.length ? `Blocked by execution limit: ${budgetDescriptions.join("; ")}.` : "",
    unresolved.length ? "Other actions failed or could not be verified. No automatic correction was attempted after blocking." : "",
    status === "cancelled" ? "Task cancelled." : "",
  ].filter(Boolean).join(" ");
  const task = await Task.findOneAndUpdate(filter, {
    $set: { status, result, finishedAt: new Date() },
    $unset: { error: 1 },
  }, { returnDocument: "after", runValidators: true });
  if (task) await saveFinalMessage(ownerId, task.sessionId, result);
}

async function claimTaskForReview(ownerId: string, taskId: string, batchNumber: number): Promise<boolean> {
  const filter = { ownerId, taskId, batchNumber };
  const pendingCount = await AuditLog.countDocuments({ ...filter, result: { $in: ["pending", "executing"] } });
  if (pendingCount !== 0) return false;
  if (await AuditLog.countDocuments(filter) === 0) return false;
  const task = await Task.findOneAndUpdate(
    { ownerId, _id: taskId, status: "running", batchNumber },
    { $set: { status: "reviewing" }, $inc: { reviewCount: 1 } },
    { returnDocument: "after" }
  );
  return task !== null;
}

async function processCorrection(ownerId: string, taskId: string): Promise<ClientAction[]> {
  const filter = { ownerId, _id: taskId, status: "reviewing" as const };
  const task = await Task.findOne(filter);
  if (!task) return [];
  const logs = await AuditLog.find({ ownerId, taskId, batchNumber: task.batchNumber }).sort({ timestamp: 1 });
  if (logs.some(log => log.result === "blocked")) {
    await Task.updateOne(filter, { $set: { status: "failed", error: "An action was rejected or blocked.", finishedAt: new Date() } });
    return [];
  }
  if (task.currentStep >= task.maxSteps || task.reviewCount > task.maxReviews) {
    await Task.updateOne(filter, { $set: { status: "failed", error: "Execution or review limit reached.", finishedAt: new Date() } });
    return [];
  }
  // Reserve one AI call atomically, keeping the original execution budget.
  const reserved = await Task.findOneAndUpdate(
    { ...filter, $expr: { $lt: ["$agentCallCount", "$maxAgentCalls"] } },
    { $inc: { agentCallCount: 1 } },
    { returnDocument: "after" }
  );
  if (!reserved) {
    await Task.updateOne(
      { ...filter, $expr: { $gte: ["$agentCallCount", "$maxAgentCalls"] } },
      { $set: { status: "failed", error: "Maximum CrewAI calls reached.", finishedAt: new Date() } }
    );
    return [];
  }
  try {
    const correction = await requestCorrection(reserved.goal, logs.map(log => ({
      tool: log.tool, args: log.args as Record<string, unknown>, result: log.result,
      verificationStatus: log.verificationStatus, verificationMessage: log.verificationMessage,
      message: log.message,
    })), reserved.latestDesktop ?? null);
    const nextBatch = reserved.batchNumber + 1;
    if (!correction.toolCalls.length) {
      await Task.updateOne(filter, { $set: { status: "inconclusive", result: correction.reply.text, finishedAt: new Date() } });
      return [];
    }
    if (correction.toolCalls.length > reserved.maxSteps - reserved.currentStep) {
      await Task.updateOne(filter, { $set: { status: "failed", error: "Correction exceeds remaining execution budget.", finishedAt: new Date() } });
      return [];
    }
    const actions: ClientAction[] = [];
    for (const call of correction.toolCalls) {
      const requiresApproval = APPROVAL_TOOLS.has(call.tool);
      const log = await AuditLog.create({
        ownerId, sessionId: reserved.sessionId, taskId: String(reserved._id), batchNumber: nextBatch,
        tool: call.tool, args: call.args, result: "pending", requiresApproval, approved: false, timestamp: Date.now(),
      });
      actions.push({ id: String(log._id), tool: call.tool, args: call.args, requiresApproval });
    }
    await Task.updateOne({ ...filter, batchNumber: reserved.batchNumber }, {
      $set: { batchNumber: nextBatch, status: correction.toolCalls.some(call => APPROVAL_TOOLS.has(call.tool)) ? "waiting_approval" : "running" },
    });
    return actions;
  } catch (error) {
    await Task.updateOne(filter, { $set: { status: "failed", error: error instanceof Error ? error.message : "Correction request failed", finishedAt: new Date() } });
    return [];
  }
}

async function readErrorDetail(agentRes: { status: number; text(): Promise<string> }): Promise<string> {
  const fallback = `agent-server responded with ${agentRes.status}`;
  try {
    const body = JSON.parse(await agentRes.text()) as { detail?: unknown };
    return typeof body.detail === "string" ? body.detail : fallback;
  } catch { return fallback; }
}
function isTimeout(err: unknown): boolean {
  const e = err as { name?: string; cause?: { code?: string } } | null;
  return e?.name === "TimeoutError" || e?.name === "AbortError" ||
    e?.cause?.code === "UND_ERR_HEADERS_TIMEOUT" || e?.cause?.code === "UND_ERR_BODY_TIMEOUT";
}

// ==========================================
// MESSAGE — derive ownership from JWT only
// ==========================================
router.post("/message", requireFields(["text", "sessionId"]), async (
  req: Request<{}, {}, AgentMessageBody>, res: Response, next: NextFunction
) => {
  const ownerId: string = res.locals.auth.userId;
  const parsed = agentMessageSchema.safeParse(req.body);

if (!parsed.success) {
  res.status(400).json({
    error: "Invalid agent request",
  });
  return;
}

const { text, sessionId, desktop } = parsed.data;
  if (typeof text !== "string" || !text.trim() || text.length > 2000 || !validSessionId(sessionId)) {
    res.status(400).json({ error: "Invalid text or sessionId" }); return;
  }
  let task = null;
  try {
    let conversation = await Conversation.findOne({ ownerId, sessionId });
    const history = (conversation?.messages ?? []).slice(-HISTORY_LIMIT).map(m => ({ role: m.role, text: m.text }));
    task = await Task.create({ ownerId, sessionId, goal: text, status: "running", startedAt: new Date(), agentCallCount: 1, maxAgentCalls: 3, batchNumber: 0 });
    const agentRes = await fetch(`${AGENT_SERVER_URL}/api/agent/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agent-Token": process.env.AGENT_INTERNAL_TOKEN ?? "" },
      body: JSON.stringify({ text, sessionId, history, desktop: JSON.stringify(desktop ?? {}).length < 4000 ? desktop : undefined }),
      signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
    });
    if (!agentRes.ok) {
      const detail = await readErrorDetail(agentRes);
      console.error(`agent-server responded with ${agentRes.status}: ${detail}`);
      task.status = "failed"; task.error = detail; task.finishedAt = new Date();
      await task.save();
      if (agentRes.status === 503) {
        res.set("Retry-After", "5");
        res.status(503).json({ code: "model_busy", message: detail || BUSY_MESSAGE });
      } else { res.status(502).json({ code: "agent_error", message: detail }); }
      return;
    }
    
const parsedResponse =
  agentResponseSchema.safeParse(
    await agentRes.json().catch(() => null)
  );

if (!parsedResponse.success) {
  task.status = "failed";
  task.error = "Invalid AI response";
  task.finishedAt = new Date();

  await task.save();

  res.status(502).json({
    error: "Invalid AI response",
  });

  return;
}

const agentData = parsedResponse.data;

    const toolCalls = agentData.toolCalls || [];
    if (agentData.messageType !== "task" || toolCalls.length === 0) {
      task.status = "completed"; task.result = agentData.reply.text; task.finishedAt = new Date();
      await task.save();
    }
    if (toolCalls.length > task.maxSteps) {
      task.status = "failed"; task.error = "Initial plan exceeds execution budget."; task.finishedAt = new Date();
      await task.save(); res.status(422).json({ error: task.error }); return;
    }
    const actions: ClientAction[] = [];
    for (const call of toolCalls) {
      const requiresApproval = APPROVAL_TOOLS.has(call.tool);
      const log = await AuditLog.create({ ownerId, sessionId, taskId: String(task._id), tool: call.tool, args: call.args, result: "pending", requiresApproval, approved: false, timestamp: Date.now() });
      actions.push({ id: String(log._id), tool: call.tool, args: call.args, requiresApproval });
    }
    const waiting = actions.filter(a => a.requiresApproval);
    const replyText = waiting.length ? `I need your approval to ${waiting.map(describeCall).join(" and ")}.` : agentData.reply.text;
    const userMessage = { role: "user" as const, text, timestamp: Date.now() };
    const agentMessage = { role: "agent" as const, text: replyText, timestamp: Date.now() };
    if (!conversation) conversation = new Conversation({ ownerId, sessionId, messages: [] });
    conversation.messages.push(userMessage, agentMessage);
    await conversation.save();
    if (task.status !== "completed") {
      task.status = waiting.length > 0 ? "waiting_approval" : "running";
      task.result = undefined; task.finishedAt = undefined;
      await task.save();
    }
    res.json({ reply: { id: crypto.randomUUID(), ...agentMessage }, toolCalls: actions, taskId: String(task._id) });
  } catch (err) {
    if (task) {
      task.status = "failed"; task.error = err instanceof Error ? err.message : "Unknown error"; task.finishedAt = new Date();
      await task.save().catch(() => {});
    }
    console.error("Failed to process agent message:", err);
    if (isTimeout(err)) {
      res.set("Retry-After", "5"); res.status(503).json({ code: "model_busy", message: BUSY_MESSAGE }); return;
    }
    if (err instanceof TypeError && err.message === "fetch failed") {
      res.status(502).json({ code: "agent_unreachable", message: "Couldn't reach the agent server. Is it running?" }); return;
    }
    next(err);
  }
});

// ==========================================
// HISTORY AND ACTIVITY — owner-scoped reads
// ==========================================
router.get("/history/:sessionId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { sessionId } = req.params;
    if (!validSessionId(sessionId)) { res.status(400).json({ error: "Invalid sessionId" }); return; }
    const conversation = await Conversation.findOne({ ownerId, sessionId });
    res.json({ messages: conversation?.messages ?? [] });
  } catch (err) { next(err); }
});
router.get("/activity/:sessionId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { sessionId } = req.params;
    if (!validSessionId(sessionId)) { res.status(400).json({ error: "Invalid sessionId" }); return; }
    const [logs, tasks] = await Promise.all([
      AuditLog.find({ ownerId, sessionId }).sort({ timestamp: -1 }).limit(50).lean(),
      Task.find({ ownerId, sessionId }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    const goals = new Map(tasks.map(t => [String(t._id), t.goal]));
    res.json({ actions: logs.map(l => ({ id: String(l._id), tool: l.tool, args: l.args, result: l.result, message: l.message, timestamp: l.timestamp, goal: l.taskId ? goals.get(l.taskId) ?? null : null })) });
  } catch (err) { next(err); }
});

// ==========================================
// ACTION AUTHORIZATION AND TASK MUTEX
// ==========================================
const taskLocks = new Map<string, Promise<void>>();
function serializeAction<B = unknown>(handler: (req: Request<{id: string}, {}, B>, res: Response, next: NextFunction) => Promise<void>) {
  return async (req: Request<{id: string}, {}, B>, res: Response, next: NextFunction) => {
    let release: (() => void) | undefined;
    let key: string | undefined;
    let tail: Promise<void> | undefined;
    try {
      const ownerId: string = res.locals.auth.userId;
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) { res.status(400).json({ error: "Invalid action id" }); return; }
      const action = await AuditLog.findOne({ _id: id, ownerId }).select("taskId sessionId").lean();
      if (!action?.taskId || !mongoose.isValidObjectId(action.taskId) ||
          !(await Task.exists({ _id: action.taskId, ownerId, sessionId: action.sessionId }))) {
        res.status(404).json({ error: "Action not found" }); return;
      }
      key = action.taskId;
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

router.post("/actions/:id/authorize", serializeAction(async (req: Request<{id: string}>, res: Response, next: NextFunction) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { id } = req.params;
    const action = await AuditLog.findOne({ ownerId, _id: id });
    const task = action?.taskId ? await Task.findOne({ ownerId, _id: action.taskId }) : null;
    if (!action || !task || !["running", "waiting_approval"].includes(task.status) || task.batchNumber !== action.batchNumber) {
      res.status(409).json({ error: "Task is inactive or outdated" }); return;
    }
    if (task.currentStep >= task.maxSteps) {
      const blockedActionIds = await blockBudgetPendingActions(ownerId, String(task._id), task.batchNumber);
      await settleRejectedBatch(ownerId, String(task._id), task.batchNumber);
      const latest = await Task.findOne({ ownerId, _id: task._id }).lean();
      res.status(409).json({ ok: false, error: STEP_LIMIT_MESSAGE, taskId: String(task._id), status: latest?.status ?? null, result: latest?.result ?? null, blockedActionIds, toolCalls: [] }); return;
    }
    const claimed = await AuditLog.findOneAndUpdate(
      { ownerId, _id: id, result: "pending", $or: [{ requiresApproval: false }, { approved: true }] },
      { $set: { result: "executing", executionStartedAt: new Date() } },
      { returnDocument: "after", runValidators: true }
    );
    if (!claimed) { res.status(409).json({ error: "Action cannot be claimed" }); return; }
    await Task.updateOne({ ownerId, _id: task._id }, { $inc: { currentStep: 1 } });
    res.json({ ok: true });
  } catch (err) { next(err); }
}));

router.post("/actions/:id/approve", serializeAction(async (req: Request<{id: string}>, res: Response, next: NextFunction) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { id } = req.params;
    const candidate = await AuditLog.findOne({ ownerId, _id: id });
    const activeTask = candidate?.taskId ? await Task.findOne({ ownerId, _id: candidate.taskId }) : null;
    if (!activeTask || !["running", "waiting_approval"].includes(activeTask.status) || activeTask.batchNumber !== candidate?.batchNumber) {
      res.status(409).json({ error: "Task is no longer active" }); return;
    }
    const log = await AuditLog.findOneAndUpdate(
      { ownerId, _id: id, result: "pending", requiresApproval: true, approved: false },
      { $set: { approved: true } }, { returnDocument: "after" }
    );
    if (!log) { res.status(409).json({ error: "Action is not waiting for approval" }); return; }
    res.json({ ok: true });
  } catch (err) { next(err); }
}));

router.post("/actions/:id/reject", serializeAction(async (req: Request<{id: string}>, res: Response, next: NextFunction) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { id } = req.params;
    const candidate = await AuditLog.findOne({ ownerId, _id: id });
    const activeTask = candidate?.taskId ? await Task.findOne({ ownerId, _id: candidate.taskId }) : null;
    if (!activeTask || !["running", "waiting_approval"].includes(activeTask.status) || activeTask.batchNumber !== candidate?.batchNumber) {
      res.status(409).json({ error: "Task is no longer active" }); return;
    }
    const log = await AuditLog.findOneAndUpdate(
      { ownerId, _id: id, result: "pending", requiresApproval: true, approved: false },
      { $set: { result: "blocked", message: "rejected by user" } }, { returnDocument: "after" }
    );
    if (!log) { res.status(409).json({ error: "Action is not waiting for approval" }); return; }
    const blockedActionIds = [String(log._id)];
    await settleRejectedBatch(ownerId, String(activeTask._id), activeTask.batchNumber);
    const latestTask = log.taskId ? await Task.findOne({ ownerId, _id: log.taskId }).lean() : null;
    res.json({ ok: true, taskId: log.taskId ?? null, status: latestTask?.status ?? null, toolCalls: [], blockedActionIds, result: latestTask?.result ?? null, error: latestTask?.error ?? null });
  } catch (err) { next(err); }
}));

// ==========================================
// REPORT RESULT — owner-scoped verification
// ==========================================
router.post("/actions/:id/result", serializeAction(async (
  req: Request<{id: string}, {}, { result?: string; message?: string; desktop?: unknown }>, res: Response, next: NextFunction
) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { id } = req.params;
    const { result, message, desktop } = req.body ?? {};
    if (result !== "success" && result !== "failed") { res.status(400).json({ error: "result must be 'success' or 'failed'" }); return; }
    const validDesktop = desktop !== null && typeof desktop === "object" && !Array.isArray(desktop) &&
      JSON.stringify(desktop).length <= 4000 && Array.isArray((desktop as Record<string, unknown>).openWindows) &&
      ((desktop as Record<string, unknown>).openWindows as unknown[]).every(w =>
        w !== null && typeof w === "object" && !Array.isArray(w) &&
        typeof (w as Record<string, unknown>).app === "string" &&
        typeof (w as Record<string, unknown>).minimized === "boolean" &&
        typeof (w as Record<string, unknown>).focused === "boolean");
    const log = await AuditLog.findOne({ ownerId, _id: id, result: "executing" });
    if (!log) { res.status(409).json({ error: "Action was not authorized or is already finished" }); return; }
    const verification = validDesktop
      ? verifyAction({ id: String(log._id), tool: log.tool, args: log.args }, desktop as Parameters<typeof verifyAction>[1], result)
      : { status: result === "failed" ? "failed" as const : "unknown" as const, message: "No valid desktop snapshot available." };
    const finalized = await AuditLog.updateOne({ ownerId, _id: id, result: "executing" }, { $set: {
      result, message: typeof message === "string" ? message.slice(0, 300) : undefined,
      ...(validDesktop ? { desktopAfter: desktop } : {}),
      verificationStatus: verification.status, verificationMessage: verification.message.slice(0, 500), executionFinishedAt: new Date(),
    } });
    if (!finalized.matchedCount) { res.status(409).json({ error: "Action already finalized" }); return; }
    let nextActions: ClientAction[] = [];
    let blockedActionIds: string[] = [];
    if (log.taskId) {
      const task = await Task.findOne({ ownerId, _id: log.taskId });
      if (task && task.batchNumber === log.batchNumber && (task.status === "running" || task.status === "waiting_approval")) {
        task.lastActionId = String(log._id);
        task.lastActionResult = result;
        const executionMessage = typeof message === "string" ? message.slice(0, 200) : "";
        task.lastActionMessage = [executionMessage, `Verification: ${verification.status}`, verification.message].filter(Boolean).join(" | ").slice(0, 500);
        if (validDesktop) task.latestDesktop = desktop as Record<string, unknown>;
        task.status = "running";
        const updated = await Task.updateOne({ ownerId, _id: task._id, batchNumber: log.batchNumber, status: { $in: ["running", "waiting_approval"] } }, { $set: {
          lastActionId: task.lastActionId, lastActionResult: task.lastActionResult, lastActionMessage: task.lastActionMessage,
          ...(validDesktop ? { latestDesktop: task.latestDesktop } : {}), status: "running",
        } });
        const taskId = String(task._id);
        if (updated.matchedCount > 0 && task.currentStep >= task.maxSteps) {
          blockedActionIds = await blockBudgetPendingActions(ownerId, taskId, task.batchNumber);
        }
        const finished = updated.matchedCount > 0 && await isBatchFinished(ownerId, taskId, task.batchNumber);
        if (!finished && updated.matchedCount > 0) {
          const blocked = await AuditLog.exists({ ownerId, taskId, batchNumber: task.batchNumber, result: "blocked" });
          if (blocked) await settleRejectedBatch(ownerId, taskId, task.batchNumber);
        }
        if (finished) {
          const batch = await getBatchVerification(ownerId, taskId, task.batchNumber);
          if (batch.status === "has_rejection") {
            await settleRejectedBatch(ownerId, taskId, task.batchNumber);
          } else if (batch.status === "verified") {
            const completed = await Task.findOneAndUpdate({ ownerId, _id: task._id, batchNumber: log.batchNumber, status: "running" }, {
              $set: { status: "completed", result: summarizeVerifiedActions(batch.logs), finishedAt: new Date() },
            }, { returnDocument: "after" });
            if (completed) {
              await saveFinalMessage(ownerId, completed.sessionId, completed.result ?? "Task completed successfully.");
              console.log(`[Agent] Task ${task._id} completed successfully.`);
            }
          } else if (batch.status === "needs_review") {
            const claimed = await claimTaskForReview(ownerId, taskId, task.batchNumber);
            if (claimed) {
              console.log(`[Agent] Requesting CrewAI correction for task ${task._id}`);
              nextActions = await processCorrection(ownerId, taskId);
              const finalTask = await Task.findOne({ ownerId, _id: task._id }).lean();
              if (finalTask?.status === "failed") {
                await saveFinalMessage(ownerId, finalTask.sessionId, `Task failed: ${finalTask.error ?? "Unable to complete the requested task."}`);
              } else if (finalTask?.status === "inconclusive") {
                await saveFinalMessage(ownerId, finalTask.sessionId, `Unable to verify the task: ${finalTask.error ?? "The requested result could not be confirmed."}`);
              }
            }
          } else if (batch.status === "inconclusive") {
            const inconclusive = await Task.findOneAndUpdate({ ownerId, _id: task._id, batchNumber: log.batchNumber, status: "running" }, {
              $set: { status: "inconclusive", result: "Some desktop actions could not be verified.", finishedAt: new Date() },
            }, { returnDocument: "after" });
            if (inconclusive) await saveFinalMessage(ownerId, task.sessionId, "Unable to verify the task: The requested result could not be confirmed.");
            console.log(`[Agent] Task ${task._id} is inconclusive.`);
          }
        }
      }
    }
    const latestTask = log.taskId ? await Task.findOne({ ownerId, _id: log.taskId }).lean() : null;
    res.json({ ok: true, taskId: log.taskId ?? null, status: latestTask?.status ?? null, batchNumber: latestTask?.batchNumber ?? null, agentCallCount: latestTask?.agentCallCount ?? null, maxAgentCalls: latestTask?.maxAgentCalls ?? null, toolCalls: nextActions, blockedActionIds, result: latestTask?.result ?? null, error: latestTask?.error ?? null });
  } catch (err) { next(err); }
}));

export default router;
