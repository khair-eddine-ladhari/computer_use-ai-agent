
import { rateLimit } from "express-rate-limit";
import type { Request, Response } from "express";

// ==========================================
// SHARED CONFIGURATION
// ==========================================

const commonOptions = {
  standardHeaders: "draft-8" as const,
  legacyHeaders: false,
};

// ==========================================
// AUTHENTICATED USER IDENTIFIER
// ==========================================

function userKey(
  _req: Request,
  res: Response
): string {
  const userId = res.locals.auth?.userId;

  if (typeof userId !== "string" || !userId) {
    throw new Error(
      "Rate limiter requires authentication"
    );
  }

  return userId;
}

// ==========================================
// GENERAL API RATE LIMIT
// ==========================================

export const apiLimiter = rateLimit({
  ...commonOptions,

  windowMs: 60 * 1000,
  limit: 300,

  message: {
    error: "Too many API requests",
  },
});

// ==========================================
// REGISTRATION RATE LIMIT
// ==========================================

export const registerLimiter = rateLimit({
  ...commonOptions,

  windowMs: 60 * 60 * 1000,
  limit: 5,

  message: {
    error:
      "Too many registration attempts. Try again later.",
  },
});

// ==========================================
// LOGIN RATE LIMIT
// ==========================================

export const loginLimiter = rateLimit({
  ...commonOptions,

  windowMs: 15 * 60 * 1000,
  limit: 10,

  message: {
    error:
      "Too many login attempts. Try again later.",
  },
});

// ==========================================
// GENERAL AUTHENTICATED AGENT LIMIT
// ==========================================

export const agentLimiter = rateLimit({
  ...commonOptions,

  windowMs: 60 * 1000,
  limit: 120,

  keyGenerator: userKey,

  message: {
    error: "Too many agent requests",
  },
});

// ==========================================
// AI LIMIT PER USER
// ==========================================

export const aiLimiter = rateLimit({
  ...commonOptions,

  windowMs: 15 * 60 * 1000,
  limit: 10,

  keyGenerator: userKey,

  message: {
    error:
      "AI request limit reached. Try again later.",
  },
});

// ==========================================
// GLOBAL AI LIMIT
// ==========================================

export const globalAiLimiter = rateLimit({
  ...commonOptions,

  windowMs: 60 * 60 * 1000,
  limit: 30,

  keyGenerator: () => "global-ai-budget",

  message: {
    error:
      "The AI service has reached its request limit. Try again later.",
  },
});
