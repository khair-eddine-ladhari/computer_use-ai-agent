
import { randomBytes } from "node:crypto";
import type { Express } from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

// Test user identity
export const TEST_OWNER =
  "507f1f77bcf86cd799439099";

// Generate a separate secret for testing
const TEST_SECRET =
  randomBytes(32).toString("hex");

process.env.JWT_SECRET = TEST_SECRET;

// Generate a valid test JWT
export function createTestToken() {
  return jwt.sign(
    { role: "user" },
    TEST_SECRET,
    {
      algorithm: "HS256",
      subject: TEST_OWNER,
      issuer: "computer-agent-api",
      audience: "computer-agent-frontend",
      expiresIn: "1h",
    }
  );
}

// Send authenticated test requests
export function authenticatedRequest(
  app: Express
) {
  return {
    post: (url: string) =>
      request(app)
        .post(url)
        .set(
          "Authorization",
          `Bearer ${createTestToken()}`
        ),
  };
}
