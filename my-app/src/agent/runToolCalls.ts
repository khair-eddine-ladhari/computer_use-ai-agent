
import { executeToolCall } from "@/agent/executor";
import { reportActionResult } from "@/lib/api";
import { useAgentStore } from "@/store/agentStore";
import type { ServerToolCall } from "@/agent/actions";
import { getDesktopSnapshot } from "@/lib/snapshot";

// Prevent duplicate execution within the current page session.
const executedActions = new Set<string>();
const pendingApprovals = new Set<string>();

// ==========================================
// EXECUTE AND REPORT ONE ACTION
// ==========================================

export async function runAndReport(
  call: ServerToolCall
): Promise<void> {
  if (executedActions.has(call.id)) {
    return;
  }

  executedActions.add(call.id);

  let success = false;
  let message = "";

  try {
    // Execute the action with its unique backend ID.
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
  // CAPTURE EXECUTION EVIDENCE
  // ==========================================

  const desktop = getDesktopSnapshot();

  // Report the execution result and desktop evidence.
  const response = await reportActionResult(
    call.id,
    success ? "success" : "failed",
    message,
    desktop
  );

  console.log("[Agent] Task status:", response.status);

  // ==========================================
  // HANDLE FINAL TASK OUTCOME
  // ==========================================

  const status = response.status;

  if (
    response.taskId &&
    (
      status === "completed" ||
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
  // CONTINUE WITH CORRECTIVE ACTIONS
  // ==========================================

  if (response.toolCalls?.length > 0) {
    console.log(
      "[Agent] Received corrective actions:",
      response.toolCalls
    );

    await processToolCalls(response.toolCalls);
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
      !executedActions.has(call.id)
  );

  if (waiting.length > 0) {
    for (const call of waiting) {
      pendingApprovals.add(call.id);
    }

    useAgentStore.getState().addPending(waiting);
  }

  // Execute actions that do not require approval.
  for (const call of calls) {
    if (!call.requiresApproval) {
      await runAndReport(call);
    }
  }
}
