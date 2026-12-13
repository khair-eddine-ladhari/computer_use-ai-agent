
import express, {
  type RequestHandler,
} from "express";

import helmet from "helmet";

// ==========================================
// SECURITY HEADERS
// ==========================================

const helmetMiddleware = helmet({
  strictTransportSecurity:
    process.env.NODE_ENV === "production"
      ? { maxAge: 31536000 }
      : false,
});

export const securityHeaders: RequestHandler = (
  req,
  res,
  next
) => {
  // Prevent caching of private API responses.
  res.set("Cache-Control", "no-store");

  helmetMiddleware(req, res, next);
};

// ==========================================
// JSON PAYLOAD PROTECTION
// ==========================================

export const jsonBody = express.json({
  limit: "32kb",
  strict: true,
  inflate: false,
});
