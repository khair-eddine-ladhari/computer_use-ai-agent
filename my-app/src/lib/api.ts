
import type { ChatMessage } from "@/agent/types";
import type { ServerToolCall } from "@/agent/actions";
import { getDesktopSnapshot } from "@/lib/snapshot";
import type { DesktopSnapshot } from "@/lib/snapshot";
import { useAuthStore } from "@/store/authStore";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// ==========================================
// API ERROR
// ==========================================

export class ApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiError";
  }
}

// ==========================================
// AUTHENTICATED FETCH
// ==========================================

async function authenticatedFetch(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const token = useAuthStore.getState().token;

  if (!token) {
    throw new ApiError("Authentication required");
  }

  const headers = new Headers(options.headers);

  headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(url, {
    ...options,
    headers,
    cache: "no-store",
  });

  // Invalid or expired JWT
  if (response.status === 401) {
    if (useAuthStore.getState().token === token) {
      useAuthStore.getState().logout();
    }

    throw new ApiError(
      "Session expired. Please sign in again."
    );
  }

  return response;
}

// ==========================================
// SESSION MANAGEMENT
// ==========================================

function getSessionId(): string {
  const key = "computer-agent-session-id";

  let sessionId = localStorage.getItem(key);

  if (!sessionId) {
    sessionId = crypto.randomUUID();
    localStorage.setItem(key, sessionId);
  }

  return sessionId;
}

// ==========================================
// RESPONSE INTERFACES
// ==========================================

export interface AgentResponse {
  reply: ChatMessage;
  toolCalls: ServerToolCall[];
  taskId?: string;
}

export interface ActionResultResponse {
  ok: boolean;
  taskId: string | null;
  status: string | null;
  toolCalls: ServerToolCall[];
  result: string | null;
  error: string | null;

  blockedActionIds?: string[];
}

export interface RejectionResponse
  extends ActionResultResponse {
  blockedActionIds: string[];
}

export interface AuthorizationResponse {
  ok: boolean;
  error?: string | null;

  taskId?: string | null;
  status?: string | null;
  result?: string | null;

  blockedActionIds?: string[];
}

export interface ActivityEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;

  result:
    | "pending"
    | "executing"
    | "success"
    | "failed"
    | "blocked";

  message?: string;
  timestamp: number;
  goal: string | null;
}

// ==========================================
// SEND MESSAGE
// ==========================================

export async function sendMessageToAgent(
  text: string
): Promise<AgentResponse> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    100_000
  );

  try {
    const res = await authenticatedFetch(
      `${API_BASE_URL}/api/agent/message`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text,
          sessionId: getSessionId(),
          desktop: getDesktopSnapshot(),
        }),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new ApiError(
        `Agent request failed: ${res.status} ${res.statusText}`
      );
    }

    return (await res.json()) as AgentResponse;

  } finally {
    clearTimeout(timeout);
  }
}

// ==========================================
// CONVERSATION HISTORY
// ==========================================

export async function loadHistory(): Promise<ChatMessage[]> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/agent/history/${getSessionId()}`
  );

  if (!res.ok) return [];

  const data = (await res.json()) as {
    messages: Array<{
      role: "user" | "agent";
      text: string;
      timestamp: number;
    }>;
  };

  return data.messages.slice(-50).map((m) => ({
    id: crypto.randomUUID(),
    role: m.role,
    text: m.text,
    timestamp: m.timestamp,
  }));
}

// ==========================================
// ACTIVITY LOG
// ==========================================

export async function loadActivity(): Promise<ActivityEntry[]> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/agent/activity/${getSessionId()}`
  );

  if (!res.ok) return [];

  const data = (await res.json()) as {
    actions: ActivityEntry[];
  };

  return data.actions;
}

// ==========================================
// AUTHORIZE ACTION EXECUTION
// ==========================================

export async function authorizeAction(
  id: string
): Promise<AuthorizationResponse> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    15_000
  );

  try {
    const res = await authenticatedFetch(
      `${API_BASE_URL}/api/agent/actions/${id}/authorize`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
        signal: controller.signal,
      }
    );

    const data =
      (await res.json()) as Partial<AuthorizationResponse>;

    const blockedActionIds = Array.isArray(
      data.blockedActionIds
    )
      ? data.blockedActionIds.filter(
          (id): id is string => typeof id === "string"
        )
      : [];

    // Preserve backend information even when
    // execution authorization is denied.
    if (!res.ok || data.ok !== true) {
      return {
        ok: false,

        taskId: data.taskId ?? null,
        status: data.status ?? null,
        result: data.result ?? null,

        blockedActionIds,

        error:
          data.error ??
          `Execution authorization denied: ${res.status}`,
      };
    }

    return {
      ok: true,

      taskId: data.taskId ?? null,
      status: data.status ?? null,
      result: data.result ?? null,
      error: data.error ?? null,

      blockedActionIds,
    };

  } finally {
    clearTimeout(timeout);
  }
}

// ==========================================
// HUMAN APPROVAL
// ==========================================

export async function approveAction(
  id: string
): Promise<boolean> {
  try {
    const res = await authenticatedFetch(
      `${API_BASE_URL}/api/agent/actions/${id}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      }
    );

    return res.ok;

  } catch {
    return false;
  }
}

// ==========================================
// REJECT INDIVIDUAL ACTION
// ==========================================

export async function rejectAction(
  id: string
): Promise<RejectionResponse> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    15_000
  );

  try {
    const res = await authenticatedFetch(
      `${API_BASE_URL}/api/agent/actions/${id}/reject`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new ApiError(
        `Action rejection failed: ${res.status} ${res.statusText}`
      );
    }

    const response =
      (await res.json()) as RejectionResponse;

    if (!response.ok) {
      throw new ApiError(
        response.error ??
          "Action rejection was not confirmed."
      );
    }

    return response;

  } finally {
    clearTimeout(timeout);
  }
}

// ==========================================
// REPORT EXECUTION RESULT
// ==========================================

export async function reportActionResult(
  id: string,
  result: "success" | "failed",
  message?: string,
  desktop?: DesktopSnapshot
): Promise<ActionResultResponse> {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    100_000
  );

  try {
    const res = await authenticatedFetch(
      `${API_BASE_URL}/api/agent/actions/${id}/result`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          result,
          message,
          desktop,
        }),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new ApiError(
        `Action report failed: ${res.status} ${res.statusText}`
      );
    }

    return (await res.json()) as ActionResultResponse;

  } finally {
    clearTimeout(timeout);
  }
}
