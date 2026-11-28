
"use client";

import { useState, useRef } from "react";
import { ShieldAlert } from "lucide-react";

import { useAgentStore } from "@/store/agentStore";
import { approveAction, rejectAction } from "@/lib/api";
import { runAndReport } from "@/agent/runToolCalls";
import { describeToolCall } from "@/agent/describe";
import type { ServerToolCall } from "@/agent/actions";

function ApprovalCard({ call }: { call: ServerToolCall }) {
  const removePending = useAgentStore(
    (state) => state.removePending
  );

  const removePendingActions = useAgentStore(
    (state) => state.removePendingActions
  );

  const setTaskOutcome = useAgentStore(
    (state) => state.setTaskOutcome
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);

  const processingRef = useRef(false);

  // ==========================================
  // APPROVE ACTION
  // ==========================================

  async function handleApprove() {
    if (processingRef.current || approved) return;

    processingRef.current = true;
    setBusy(true);
    setError(null);

    try {
      const ok = await approveAction(call.id);

      if (!ok) {
        setError(
          "Couldn't confirm approval. Please try again."
        );
        return;
      }

      setApproved(true);

      // Request execution authorization,
      // execute and report the result.
      await runAndReport(call);

      removePending(call.id);

    } catch (err) {
      console.error("[Agent] Approved action error:", err);

      setError(
        "Execution or reporting could not be confirmed. Check the activity log."
      );

    } finally {
      processingRef.current = false;
      setBusy(false);
    }
  }

  // ==========================================
  // REJECT INDIVIDUAL ACTION
  // ==========================================

  async function handleReject() {
    if (processingRef.current || approved) return;

    processingRef.current = true;
    setBusy(true);
    setError(null);

    try {
      const response = await rejectAction(call.id);

      if (!response.ok) {
        setError(
          response.error ??
          "Couldn't confirm action rejection."
        );
        return;
      }

      // Remove only actions confirmed as blocked
      // by the backend.
      // Independent actions remain available.
      removePendingActions([
        call.id,
        ...(response.blockedActionIds ?? []),
      ]);

      const status = response.status;

      // Publish an outcome only when the task
      // has reached a terminal state.
      if (
        response.taskId &&
        (
          status === "cancelled" ||
          status === "failed" ||
          status === "completed" ||
          status === "partially_completed" ||
          status === "inconclusive"
        )
      ) {
        setTaskOutcome({
          taskId: response.taskId,
          status,
          result: response.result,
          error: response.error,
        });
      }

      console.log(
        "[Agent] Rejection response:",
        response
      );

    } catch (err) {
      console.error("[Agent] Rejection error:", err);

      setError(
        err instanceof Error
          ? err.message
          : "Unable to confirm rejection with the server."
      );

    } finally {
      processingRef.current = false;
      setBusy(false);
    }
  }

  // ==========================================
  // APPROVAL CARD
  // ==========================================

  return (
    <div className="rounded-lg border border-amber-500/40 bg-panel-light p-3 text-xs">

      <div className="flex items-start gap-2">
        <ShieldAlert
          size={14}
          className="mt-0.5 shrink-0 text-amber-400"
        />

        <div className="min-w-0">
          <div className="text-ink-muted">
            {approved
              ? "Action approved:"
              : "The agent wants to:"}
          </div>

          <div className="break-words font-medium text-ink">
            {describeToolCall(call)}
          </div>
        </div>
      </div>

      {error && (
        <div className="mt-2 text-red-400">
          {error}
        </div>
      )}

      {busy && (
        <div className="mt-2 text-ink-muted">
          {approved
            ? "Executing and verifying action..."
            : "Waiting for server confirmation..."}
        </div>
      )}

      <div className="mt-3 flex gap-2">

        <button
          onClick={handleApprove}
          disabled={busy || approved}
          className="rounded-md bg-accent px-3 py-1.5 text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {approved ? "Approved" : "Approve"}
        </button>

        <button
          onClick={handleReject}
          disabled={busy || approved}
          className="rounded-md border border-panel-border px-3 py-1.5 text-ink hover:bg-panel disabled:cursor-not-allowed disabled:opacity-50"
        >
          Reject
        </button>

      </div>
    </div>
  );
}

// ==========================================
// APPROVAL PANEL
// ==========================================

export default function ApprovalPanel() {
  const pending = useAgentStore(
    (state) => state.pending
  );

  if (pending.length === 0) return null;

  return (
    <div className="shrink-0 space-y-2 border-b border-panel-border bg-amber-500/5 p-3">
      {pending.map((call) => (
        <ApprovalCard
          key={call.id}
          call={call}
        />
      ))}
    </div>
  );
}
