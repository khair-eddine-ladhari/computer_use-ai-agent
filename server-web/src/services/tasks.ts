
import Task from "../models/Task";

export async function listTasks(
  ownerId: string,
  sessionId: string
) {
  return Task.find({
    ownerId,
    sessionId,
  })
    .sort({ createdAt: -1 })
    .limit(50);
}
