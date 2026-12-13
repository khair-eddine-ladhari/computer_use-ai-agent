
import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const secret = process.env.JWT_SECRET;

  if (!secret || Buffer.byteLength(secret) < 32) {
    res.status(503).json({
      error: "Authentication unavailable",
    });
    return;
  }

  const authorization = req.headers.authorization;

  // Check if the request contains a Bearer token
  const match = authorization?.match(/^Bearer (\S+)$/i);

  if (!match) {
    res.status(401).json({
      error: "Authentication required",
    });
    return;
  }

  const token = match[1];

  try {
    // Verify the JWT
    const decoded = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      issuer: "computer-agent-api",
      audience: "computer-agent-frontend",
    });

    // Validate the expected token contents
    if (
      typeof decoded === "string" ||
      typeof decoded.sub !== "string" ||
      !/^[a-f0-9]{24}$/i.test(decoded.sub) ||
      typeof decoded.exp !== "number" ||
      decoded.role !== "user"
    ) {
      res.status(401).json({
        error: "Invalid token",
      });
      return;
    }

    // Store authenticated user identity
    res.locals.auth = {
      userId: decoded.sub,
      role: decoded.role,
    };

  } catch {
    res.status(401).json({
      error: "Invalid or expired token",
    });
    return;
  }

  // Continue to the requested endpoint
  next();
}
