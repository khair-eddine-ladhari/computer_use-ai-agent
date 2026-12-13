
import "dotenv/config";
import express from "express";
import cors from "cors";

import agentRoutes from "./routes/agent";
import tasksRoutes from "./routes/tasks";
import authRoutes from "./routes/auth";

import { connectDB } from "./db/mongodb";
import { errorHandler } from "./middleware/errorHandler";
import { requireAuth } from "./middleware/auth";

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

// PUBLIC HEALTH CHECK
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// AUTHENTICATION ROUTES
app.use("/api/auth", authRoutes);

// PROTECTED ROUTES
app.use("/api/agent", agentRoutes);
app.use("/api/tasks", tasksRoutes);

// ERROR HANDLER
app.use(errorHandler);

// START SERVER
connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
});
