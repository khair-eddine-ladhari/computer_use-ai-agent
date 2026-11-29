
import { executeToolCall } from "@/agent/executor";
import {
  authorizeAction,
  reportActionResult,
  ApiError,
} from "@/lib/api";

import { useAgentStore } from "@/store/agentStore";
import type { TaskOutcome } from "@/store/agentStore";
import type { ServerToolCall } from "@/agent/actions";
import { getDesktopSnapshot } from "@/lib/snapshot";

// Local execution protection.
const executedActions = new Set<string>();
const pendingApprovals = new Set<string>();
const processingActions = new Set<string>();
const blockedActions = new Set<string>();

// ==========================================
// REGISTER BLOCKED ACTIONS
// ==========================================

function registerBlockedActions(ids: string[] = []) {
  if (ids.length === 0) return;

  for (const id of ids) {
    blockedActions.add(id);
    pendingApprovals.delete(id);
  }

  useAgentStore.getState().removePendingActions(ids);

  console.log("[Agent] Blocked actions:", ids);
}

// ==========================================
// HANDLE FINAL TASK OUTCOME
// ==========================================

function publishTaskOutcome(response: {
  taskId?: string | null;
  status?: string | null;
  result?: string | null;
  error?: string | null;
}): boolean {
  const status = response.status;

  if (
    response.taskId &&
    (
      status === "completed" ||
      status === "partially_completed" ||
      status === "failed" ||
      status === "inconclusive" ||
      status === "cancelled"
    )
  ) {
    const outcome: TaskOutcome = {
      taskId: response.taskId,
      status,
      result: response.result ?? null,
      error: response.error ?? null,
    };

    useAgentStore.getState().setTaskOutcome(outcome);

    console.log("[Agent] Final task outcome:", outcome);

    return true;
  }

  return false;
}

// ==========================================
// AUTHORIZE, EXECUTE AND REPORT
// ==========================================

export async function runAndReport(
  call: ServerToolCall
): Promise<void> {

  if (
    executedActions.has(call.id) ||
    processingActions.has(call.id) ||
    blockedActions.has(call.id)
  ) {
    return;
  }

  processingActions.add(call.id);

  try {
    // ==========================================
    // REQUEST BACKEND AUTHORIZATION
    // ==========================================

    const authorization = await authorizeAction(call.id);

    registerBlockedActions(
      authorization.blockedActionIds
    );

    if (!authorization.ok) {
      console.warn(
        "[Agent] Execution denied:",
        call.id,
        authorization.error
      );

      const finished = publishTaskOutcome(authorization);

      // A confirmed blocked action must not execute.
      if (blockedActions.has(call.id) || finished) {
        return;
      }

      throw new ApiError(
        authorization.error ??
        "Action execution was not authorized."
      );
    }

    executedActions.add(call.id);

    // ==========================================
    // EXECUTE AUTHORIZED ACTION
    // ==========================================

    let success = false;
    let message = "";

    try {
      const result = executeToolCall(call, call.id);

      success = result.success;
      message = result.message;

    } catch (err) {
      message =
        err instanceof Error
          ? err.message
          : "Unknown execution error";
    }

    // ==========================================
    // REPORT EXECUTION EVIDENCE
    // ==========================================

    const desktop = getDesktopSnapshot();

    const response = await reportActionResult(
      call.id,
      success ? "success" : "failed",
      message,
      desktop
    );

    if (!response.ok) {
      throw new ApiError(
        response.error ??
        "Execution result was not accepted."
      );
    }

    // Remove actions blocked by the backend,
    // including actions exceeding the step limit.
    registerBlockedActions(
      response.blockedActionIds
    );

    console.log(
      "[Agent] Task status:",
      response.status
    );

    // ==========================================
    // HANDLE FINAL TASK OUTCOME
    // ==========================================

    if (publishTaskOutcome(response)) {
      return;
    }

    // ==========================================
    // EXECUTE CORRECTIVE ACTIONS
    // ==========================================

    if (response.toolCalls?.length > 0) {
      console.log(
        "[Agent] Received corrective actions:",
        response.toolCalls
      );

      await processToolCalls(response.toolCalls);
    }

  } finally {
    processingActions.delete(call.id);
  }
}

// ==========================================
// PROCESS ACTION BATCH
// ==========================================

export async function processToolCalls(
  calls: ServerToolCall[]
): Promise<void> {

  const waiting = calls.filter(
    (call) =>
      call.requiresApproval &&
      !pendingApprovals.has(call.id) &&
      !executedActions.has(call.id) &&
      !processingActions.has(call.id) &&
      !blockedActions.has(call.id)
  );

  if (waiting.length > 0) {
    for (const call of waiting) {
      pendingApprovals.add(call.id);
    }

    useAgentStore.getState().addPending(waiting);
  }

  // Execute only actions that are not blocked.
  for (const call of calls) {
    if (
      !call.requiresApproval &&
      !blockedActions.has(call.id)
    ) {
      await runAndReport(call);
    }
  }
}
