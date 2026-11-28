
import { executeToolCall } from "@/agent/executor";
import {
  authorizeAction,
  reportActionResult,
  ApiError,
} from "@/lib/api";

import { useAgentStore } from "@/store/agentStore";
import type { ServerToolCall } from "@/agent/actions";
import { getDesktopSnapshot } from "@/lib/snapshot";

// Local duplicate protection.
const executedActions = new Set<string>();
const pendingApprovals = new Set<string>();
const processingActions = new Set<string>();

// ==========================================
// AUTHORIZE, EXECUTE AND REPORT
// ==========================================

export async function runAndReport(
  call: ServerToolCall
): Promise<void> {

  if (
    executedActions.has(call.id) ||
    processingActions.has(call.id)
  ) {
    return;
  }

  processingActions.add(call.id);

  try {
    // ==========================================
    // REQUEST BACKEND AUTHORIZATION
    // ==========================================

    const authorization = await authorizeAction(call.id);

    if (!authorization.ok) {
      console.warn(
        "[Agent] Execution denied:",
        call.id,
        authorization.error
      );

      throw new ApiError(
        authorization.error ??
        "Action execution was not authorized."
      );
    }

    // Prevent local duplicate execution.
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
    // CAPTURE AND REPORT EXECUTION EVIDENCE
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

    console.log(
      "[Agent] Task status:",
      response.status
    );

    // ==========================================
    // HANDLE FINAL TASK OUTCOME
    // ==========================================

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
      useAgentStore.getState().setTaskOutcome({
        taskId: response.taskId,
        status,
        result: response.result,
        error: response.error,
      });

      console.log("[Agent] Final task outcome:", {
        taskId: response.taskId,
        status,
        result: response.result,
        error: response.error,
      });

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

  // Register actions requiring human approval.
  const waiting = calls.filter(
    (call) =>
      call.requiresApproval &&
      !pendingApprovals.has(call.id) &&
      !executedActions.has(call.id) &&
      !processingActions.has(call.id)
  );

  if (waiting.length > 0) {
    for (const call of waiting) {
      pendingApprovals.add(call.id);
    }

    useAgentStore.getState().addPending(waiting);
  }

  // Execute safe actions sequentially.
  // Every action still requires backend authorization.
  for (const call of calls) {
    if (!call.requiresApproval) {
      await runAndReport(call);
    }
  }
}
