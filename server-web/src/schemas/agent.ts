
import { z } from "zod";

// ==========================================
// SUPPORTED APPLICATIONS
// ==========================================

export const appIdSchema = z.enum([
  "files",
  "browser",
  "terminal",
  "agent",
]);

// ==========================================
// SUPPORTED TERMINAL COMMANDS
// ==========================================

export const commandSchema = z.enum([
  "help",
  "whoami",
  "date",
  "ls",
  "clear",
]);

// ==========================================
// SESSION IDENTIFIER
// ==========================================

export const sessionIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/);

// ==========================================
// FILE AND FOLDER VALIDATION
// ==========================================

const pathSegmentSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (value) =>
      value !== "." &&
      value !== ".." &&
      !/[\\/:\x00-\x1F]/.test(value),
    {
      message: "Invalid path segment",
    }
  );

const pathSchema = z
  .array(pathSegmentSchema)
  .min(1)
  .max(10);

// ==========================================
// DESKTOP SNAPSHOT
// ==========================================

export const desktopSchema = z.strictObject({
  openWindows: z.array(
    z.strictObject({
      app: appIdSchema,
      minimized: z.boolean(),
      focused: z.boolean(),
    })
  ).max(20),

  files: z.strictObject({
    path: z.string().max(500),

    contents: z.array(
      z.string().max(255)
    ).max(50),

    selectedFile: z
      .string()
      .max(255)
      .nullable(),
  }).nullable(),

  terminal: z.strictObject({
    lastLines: z.array(
      z.string().max(200)
    ).max(8),

    lastExecution: z.strictObject({
      actionId: z
        .string()
        .max(128)
        .nullable(),

      command: z.string().max(500),

      success: z.boolean(),
      exitCode: z.number().int(),

      output: z.string().max(500),

      clear: z.boolean(),
      timestamp: z.number().int().nonnegative(),
    }).nullable().optional(),
  }).nullable(),
});

// ==========================================
// USER MESSAGE
// ==========================================

export const agentMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),

  sessionId: sessionIdSchema,

  desktop: desktopSchema
    .nullable()
    .optional(),
});

// ==========================================
// AI TOOL CALL VALIDATION
// ==========================================

export const toolCallSchema =
  z.discriminatedUnion("tool", [
    z.strictObject({
      tool: z.literal("open_app"),

      args: z.strictObject({
        appId: appIdSchema,
      }),
    }),

    z.strictObject({
      tool: z.literal("close_app"),

      args: z.strictObject({
        appId: appIdSchema,
      }),
    }),

    z.strictObject({
      tool: z.literal("open_folder"),

      args: z.strictObject({
        path: pathSchema,
      }),
    }),

    z.strictObject({
      tool: z.literal("open_file"),

      args: z.strictObject({
        path: pathSchema,
        fileName: pathSegmentSchema,
      }),
    }),

    z.strictObject({
      tool: z.literal("run_command"),

      args: z.strictObject({
        command: commandSchema,
      }),
    }),
  ]);

// ==========================================
// PYTHON AGENT RESPONSE
// ==========================================

export const agentResponseSchema = z
  .strictObject({
    reply: z.strictObject({
      id: z.string().min(1).max(128),
      role: z.literal("agent"),
      text: z.string().max(10000),
      timestamp: z.number().int().nonnegative(),
    }),

    toolCalls: z
      .array(toolCallSchema)
      .max(50),

    messageType: z.enum([
      "chat",
      "task",
    ]),
  })
  .refine(
    (data) =>
      data.messageType !== "chat" ||
      data.toolCalls.length === 0,
    {
      message: "Chat responses cannot contain executable actions",
    }
  );

// ==========================================
// TYPESCRIPT TYPES FROM ZOD
// ==========================================

export type AgentMessage =
  z.infer<typeof agentMessageSchema>;

export type ValidatedToolCall =
  z.infer<typeof toolCallSchema>;

export type AgentResponse =
  z.infer<typeof agentResponseSchema>;
