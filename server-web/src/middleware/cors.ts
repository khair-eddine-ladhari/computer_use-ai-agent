
import cors from "cors";
import type { RequestHandler } from "express";

export function createCorsMiddleware(
  allowedOrigins: string[]
): RequestHandler {
  const origins = new Set(allowedOrigins);

  const corsHandler = cors({
    origin: allowedOrigins,

    methods: [
      "GET",
      "POST",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",
    ],

    credentials: false,
    maxAge: 600,
  });

  return (req, res, next) => {
    const origin = req.headers.origin;

    // Allow direct requests from tools such as
    // PowerShell, Postman and other servers.
    if (!origin) {
      next();
      return;
    }

    // Reject unapproved browser origins.
    if (!origins.has(origin)) {
      res.status(403).json({
        error: "Origin not allowed",
      });
      return;
    }

    corsHandler(req, res, next);
  };
}
