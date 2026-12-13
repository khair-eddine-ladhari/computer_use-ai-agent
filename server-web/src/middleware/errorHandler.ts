
import type {
  Request,
  Response,
  NextFunction,
} from "express";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
) {
  if (res.headersSent) {
    next(err);
    return;
  }

  const error = err as {
    type?: string;
    name?: string;
  } | null;

  // ==========================================
  // INVALID JSON
  // ==========================================

  if (error?.type === "entity.parse.failed") {
    res.status(400).json({
      error: "Invalid JSON body",
    });
    return;
  }

  // ==========================================
  // OVERSIZED PAYLOAD
  // ==========================================

  if (error?.type === "entity.too.large") {
    res.status(413).json({
      error: "Request body is too large",
    });
    return;
  }

  // ==========================================
  // UNSUPPORTED ENCODING
  // ==========================================

  if (
    error?.type === "encoding.unsupported" ||
    error?.type === "charset.unsupported"
  ) {
    res.status(415).json({
      error: "Unsupported request encoding",
    });
    return;
  }

  // ==========================================
  // INVALID REQUEST
  // ==========================================

  if (
    error?.type === "request.aborted" ||
    error?.type === "request.size.invalid"
  ) {
    res.status(400).json({
      error: "Invalid request body",
    });
    return;
  }

  // ==========================================
  // UNEXPECTED SERVER ERROR
  // ==========================================

  // Avoid logging passwords, tokens or raw bodies.

  console.error("Unhandled server error");

  res.status(500).json({
    error: "Something went wrong on the server.",
  });
}
