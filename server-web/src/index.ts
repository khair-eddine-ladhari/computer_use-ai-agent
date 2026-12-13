
import "dotenv/config";
import express from "express";

import agentRoutes from "./routes/agent";
import tasksRoutes from "./routes/tasks";
import authRoutes from "./routes/auth";

import { connectDB } from "./db/mongodb";
import { errorHandler } from "./middleware/errorHandler";
import { createCorsMiddleware } from "./middleware/cors";

const app = express();

const PORT = process.env.PORT || 4000;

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

app.use(express.json());

// ==========================================
// PUBLIC HEALTH CHECK
// ==========================================

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
  });
});

// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

app.use("/api/auth", authRoutes);

// ==========================================
// PROTECTED ROUTES
// ==========================================

app.use("/api/agent", agentRoutes);
app.use("/api/tasks", tasksRoutes);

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
