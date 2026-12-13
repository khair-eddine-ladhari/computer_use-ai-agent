
import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { listTasks } from "../services/tasks";

const router = Router();

// Require JWT authentication
router.use(requireAuth);

// ==========================================
// GET USER'S TASKS
// ==========================================

router.get("/:sessionId", async (req, res, next) => {
  try {
    const ownerId: string = res.locals.auth.userId;
    const { sessionId } = req.params;

    if (
      typeof sessionId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)
    ) {
      res.status(400).json({
        error: "Invalid sessionId",
      });
      return;
    }

    const tasks = await listTasks(
      ownerId,
      sessionId
    );

    res.json(tasks);

  } catch (error) {
    next(error);
  }
});

// ==========================================
// PREVENT MANUAL TASK CREATION
// ==========================================

router.post("/", (_req, res) => {
  res.status(405).json({
    error: "Tasks are created through the agent",
  });
});

// ==========================================
// PREVENT TASK STATUS MANIPULATION
// ==========================================

router.patch("/:taskId", (_req, res) => {
  res.status(405).json({
    error: "Task state is managed by the agent",
  });
});

export default router;
