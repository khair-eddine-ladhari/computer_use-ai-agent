
import { create } from "zustand";
import type { ServerToolCall } from "@/agent/actions";

// ==========================================
// FINAL TASK OUTCOME
// ==========================================

export interface TaskOutcome {
  taskId: string;

  status:
    | "completed"
    | "partially_completed"
    | "failed"
    | "inconclusive"
    | "cancelled";

  result: string | null;
  error: string | null;
}

// ==========================================
// AGENT STATE
// ==========================================

interface AgentState {
  pending: ServerToolCall[];
  outcomes: TaskOutcome[];

  addPending: (calls: ServerToolCall[]) => void;

  removePending: (id: string) => void;

  removePendingActions: (ids: string[]) => void;

  setTaskOutcome: (outcome: TaskOutcome) => void;

  removeTaskOutcome: (taskId: string) => void;
}

// ==========================================
// ZUSTAND AGENT STORE
// ==========================================

export const useAgentStore = create<AgentState>((set) => ({
  pending: [],
  outcomes: [],

  // ==========================================
  // ADD PENDING APPROVALS
  // ==========================================

  addPending: (calls) => {
    set((state) => {
      const existingIds = new Set(
        state.pending.map((call) => call.id)
      );

      const newCalls = calls.filter((call) => {
        if (existingIds.has(call.id)) {
          return false;
        }

        existingIds.add(call.id);
        return true;
      });

      return {
        pending: [...state.pending, ...newCalls],
      };
    });
  },

  // ==========================================
  // REMOVE ONE PENDING ACTION
  // ==========================================

  removePending: (id) => {
    set((state) => ({
      pending: state.pending.filter(
        (call) => call.id !== id
      ),
    }));
  },

  // ==========================================
  // REMOVE MULTIPLE BLOCKED ACTIONS
  // ==========================================

  removePendingActions: (ids) => {
    const blockedIds = new Set(ids);

    set((state) => ({
      pending: state.pending.filter(
        (call) => !blockedIds.has(call.id)
      ),
    }));
  },

  // ==========================================
  // STORE FINAL TASK OUTCOME
  // ==========================================

  setTaskOutcome: (outcome) => {
    set((state) => ({
      outcomes: [
        ...state.outcomes.filter(
          (existing) =>
            existing.taskId !== outcome.taskId
        ),
        outcome,
      ],
    }));
  },

  // ==========================================
  // REMOVE DISPLAYED OUTCOME
  // ==========================================

  removeTaskOutcome: (taskId) => {
    set((state) => ({
      outcomes: state.outcomes.filter(
        (outcome) => outcome.taskId !== taskId
      ),
    }));
  },
}));
