
import "dotenv/config";
import express from "express";

import agentRoutes from "./routes/agent";
import tasksRoutes from "./routes/tasks";
import authRoutes from "./routes/auth";

import { connectDB } from "./db/mongodb";

import { errorHandler } from "./middleware/errorHandler";
import { requireAuth } from "./middleware/auth";
import { createCorsMiddleware } from "./middleware/cors";

import {
  securityHeaders,
  jsonBody,
} from "./middleware/security";

import {
  apiLimiter,
  registerLimiter,
  loginLimiter,
  agentLimiter,
  aiLimiter,
  globalAiLimiter,
} from "./middleware/rateLimit";

const app = express();

const PORT = process.env.PORT || 4000;

// ==========================================
// PROXY CONFIGURATION
// ==========================================

const proxyHops = Number(
  process.env.TRUST_PROXY_HOPS ?? "0"
);

if (
  !Number.isInteger(proxyHops) ||
  proxyHops < 0
) {
  throw new Error(
    "Invalid TRUST_PROXY_HOPS"
  );
}

app.set("trust proxy", proxyHops);

// ==========================================
// SECURITY HEADERS
// ==========================================

app.disable("x-powered-by");

app.use(securityHeaders);

// ==========================================
// CORS CONFIGURATION
// ==========================================

const allowedOrigins = (
  process.env.CORS_ORIGINS ??
  (process.env.NODE_ENV === "production"
    ? ""
    : "http://localhost:3000")
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (allowedOrigins.length === 0) {
  throw new Error(
    "CORS_ORIGINS must be configured"
  );
}

app.use(
  createCorsMiddleware(allowedOrigins)
);

// ==========================================
// PUBLIC HEALTH CHECK
// ==========================================

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
  });
});

// ==========================================
// GENERAL RATE LIMIT
// ==========================================

app.use("/api", apiLimiter);

// ==========================================
// AUTHENTICATION RATE LIMITS
// ==========================================

app.post(
  "/api/auth/register",
  registerLimiter
);

app.post(
  "/api/auth/login",
  loginLimiter
);

// ==========================================
// JSON PAYLOAD PROTECTION
// ==========================================

app.use(jsonBody);

// ==========================================
// PUBLIC AUTHENTICATION ROUTES
// ==========================================

app.use("/api/auth", authRoutes);

// ==========================================
// AUTHENTICATED AGENT RATE LIMIT
// ==========================================

app.use(
  "/api/agent",
  requireAuth,
  agentLimiter
);

// ==========================================
// AI REQUEST LIMITS
// ==========================================

app.post(
  "/api/agent/message",
  aiLimiter,
  globalAiLimiter
);

// ==========================================
// PROTECTED ROUTES
// ==========================================

app.use("/api/agent", agentRoutes);
app.use("/api/tasks", tasksRoutes);

// ==========================================
// UNKNOWN ENDPOINTS
// ==========================================

app.use((_req, res) => {
  res.status(404).json({
    error: "Endpoint not found",
  });
});

// ==========================================
// ERROR HANDLER
// ==========================================

app.use(errorHandler);

// ==========================================
// START SERVER
// ==========================================

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(
      `Server running on http://localhost:${PORT}`
    );
  });
});
