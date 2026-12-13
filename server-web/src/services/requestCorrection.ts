
import {
  agentResponseSchema,
  type AgentResponse,
} from "../schemas/agent";

interface CorrectionAction {
  tool: string;
  args: Record<string, unknown>;
  result: string;

  verificationStatus?: string;
  verificationMessage?: string;
  message?: string;
}

export async function requestCorrection(
  originalGoal: string,
  actionResults: CorrectionAction[],
  desktop: Record<string, unknown> | null
): Promise<AgentResponse> {
  const AGENT_SERVER_URL =
    process.env.AGENT_SERVER_URL ??
    "http://localhost:8000";

  const res = await fetch(
    `${AGENT_SERVER_URL}/api/agent/correction`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",

        "X-Agent-Token":
          process.env.AGENT_INTERNAL_TOKEN ?? "",
      },

      body: JSON.stringify({
        originalGoal,
        actionResults,
        desktop,
      }),

      signal: AbortSignal.timeout(90_000),
    }
  );

  if (!res.ok) {
    throw new Error(
      `CrewAI correction failed: HTTP ${res.status}`
    );
  }

  const parsed =
    agentResponseSchema.safeParse(
      await res.json().catch(() => null)
    );

  if (!parsed.success) {
    throw new Error(
      "Invalid AI correction response"
    );
  }

  return parsed.data;
}
