
"use client";

import { useState, useRef, useEffect } from "react";
import { motion } from "framer-motion";
import { Send } from "lucide-react";

import type { ChatMessage } from "@/agent/types";
import {
  sendMessageToAgent,
  loadHistory,
  ApiError,
} from "@/lib/api";

import { processToolCalls } from "@/agent/runToolCalls";
import { useAgentStore } from "@/store/agentStore";
import type { TaskOutcome } from "@/store/agentStore";

// ==========================================
// FORMAT FINAL TASK OUTCOME
// ==========================================

function formatTaskOutcome(outcome: TaskOutcome): string {
  switch (outcome.status) {
    case "completed":
      return (
        outcome.result ??
        "Task completed successfully."
      );

    case "partially_completed":
      return (
        outcome.result ??
        "Task partially completed. Some actions were rejected."
      );

    case "failed":
      return `Task failed: ${
        outcome.error ??
        "Unable to complete the requested task."
      }`;

    case "inconclusive":
      return `Unable to verify the task: ${
        outcome.error ??
        "The requested result could not be confirmed."
      }`;

    case "cancelled":
      return outcome.result ?? "Task cancelled.";
  }
}

export default function AgentApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "agent-greeting",
      role: "agent",
      text: "Hi, I'm your computer agent. What would you like me to do?",
      timestamp: Date.now(),
    },
  ]);

  const [input, setInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  // Subscribe to verified task outcomes.
  const outcomes = useAgentStore((state) => state.outcomes);

  const removeTaskOutcome = useAgentStore(
    (state) => state.removeTaskOutcome
  );

  // ==========================================
  // AUTO SCROLL
  // ==========================================

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, isThinking]);

  // ==========================================
  // LOAD CONVERSATION HISTORY
  // ==========================================

  useEffect(() => {
    loadHistory()
      .then((saved) => {
        setMessages((current) =>
          current.length <= 1
            ? [current[0], ...saved]
            : current
        );
      })
      .catch(() => {});
  }, []);

  // ==========================================
  // DISPLAY FINAL VERIFIED TASK OUTCOMES
  // ==========================================

  useEffect(() => {
    if (outcomes.length === 0) return;

    const finalMessages: ChatMessage[] = outcomes.map(
      (outcome) => ({
        id: `task-outcome-${outcome.taskId}`,
        role: "agent",
        text: formatTaskOutcome(outcome),
        timestamp: Date.now(),
      })
    );

    setMessages((current) => {
      const existingIds = new Set(
        current.map((message) => message.id)
      );

      const newMessages = finalMessages.filter(
        (message) => !existingIds.has(message.id)
      );

      return [...current, ...newMessages];
    });

    // Remove consumed outcomes from Zustand.
    for (const outcome of outcomes) {
      removeTaskOutcome(outcome.taskId);
    }
  }, [outcomes, removeTaskOutcome]);

  // ==========================================
  // SEND USER MESSAGE
  // ==========================================

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (!input.trim() || isThinking) return;

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: input.trim(),
      timestamp: Date.now(),
    };

    setMessages((current) => [
      ...current,
      userMessage,
    ]);

    setInput("");
    setIsThinking(true);

    try {
      const { reply, toolCalls } =
  await sendMessageToAgent(userMessage.text);

const requiresApproval = toolCalls.some(
  (call) => call.requiresApproval
);

// Display conversational replies and approval requests.
if (toolCalls.length === 0 || requiresApproval) {
  setMessages((current) => [
    ...current,
    reply,
  ]);
}

// Execute actions and wait for the verified outcome.
if (toolCalls.length > 0) {
  await processToolCalls(toolCalls);
}
    } catch (err) {
      const timedOut =
        err instanceof DOMException &&
        err.name === "AbortError";

      const text = timedOut
        ? "The request timed out. Some actions may already have been executed."
        : err instanceof ApiError
          ? err.message.replace(/^\w+Error:\s*/, "")
          : "Couldn't reach the agent server. Is it running?";

      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "agent",
          text,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsThinking(false);
    }
  }

  // ==========================================
  // USER INTERFACE
  // ==========================================

  return (
    <div className="flex h-full flex-col">
      <div
        ref={scrollRef}
        className="themed-scroll flex-1 space-y-3 overflow-auto p-3"
      >
        {messages.map((msg, index) => (
          <motion.div
            key={`${msg.id}-${index}`}
            initial={{
              opacity: 0,
              y: 8,
              scale: 0.98,
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
            }}
            transition={{
              duration: 0.2,
              ease: "easeOut",
            }}
            className={`flex ${
              msg.role === "user"
                ? "justify-end"
                : "justify-start"
            }`}
          >
            <div
              className={`max-w-[85%] rounded-xl px-3 py-2.5 text-xs leading-relaxed ${
                msg.role === "user"
                  ? "bg-accent text-white"
                  : "bg-panel-light text-ink"
              }`}
            >
              {msg.text}
            </div>
          </motion.div>
        ))}

        {isThinking && (
          <motion.div
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex justify-start"
          >
            <motion.div
              className="rounded-xl bg-panel-light px-3 py-2 text-xs text-ink-muted"
              animate={{ opacity: [0.65, 1, 0.65] }}
              transition={{
                duration: 1.5,
                repeat: Infinity,
                ease: "easeInOut",
              }}
            >
              Thinking…
            </motion.div>
          </motion.div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-panel-border bg-panel px-3 py-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask the agent to do something..."
          disabled={isThinking}
          className="flex-1 rounded-lg border border-panel-border bg-panel-light px-3 py-2.5 text-xs text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-accent disabled:opacity-50"
        />

        <button
          type="submit"
          disabled={isThinking}
          aria-label="Send message"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
