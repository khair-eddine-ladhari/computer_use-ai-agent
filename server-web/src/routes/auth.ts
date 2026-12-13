
import { Router } from "express";
import argon2 from "argon2";
import jwt from "jsonwebtoken";
import User from "../models/User";
import { requireAuth } from "../middleware/auth";
const router = Router();

const hashOptions = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

function validEmail(email: unknown): email is string {
  return (
    typeof email === "string" &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  );
}

function validPassword(password: unknown): password is string {
  return (
    typeof password === "string" &&
    password.length >= 15 &&
    password.length <= 128
  );
}

// ==========================================
// REGISTER
// ==========================================

router.post("/register", async (req, res, next) => {
  try {
    const { name, email, password } = req.body ?? {};

    // 1. Validate input
    if (
      typeof name !== "string" ||
      name.trim().length < 2 ||
      name.trim().length > 80 ||
      !validEmail(email) ||
      !validPassword(password)
    ) {
      res.status(400).json({
        error: "Invalid name, email or password",
      });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();

    // 2. Check whether the user already exists
    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      res.status(409).json({
        error: "Unable to register this account",
      });
      return;
    }

    // 3. Hash the password
    const passwordHash = await argon2.hash(
      password,
      hashOptions
    );

    // 4. Save the user
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
    });

    // 5. Return safe user information
    res.status(201).json({
      message: "Registration successful",
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
      },
    });

  } catch (error) {
    // Handle simultaneous duplicate registrations
    if ((error as { code?: number })?.code === 11000) {
      res.status(409).json({
        error: "Unable to register this account",
      });
      return;
    }

    next(error);
  }
});

// ==========================================
// LOGIN
// ==========================================

router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body ?? {};

    // 1. Validate input
    if (!validEmail(email) || !validPassword(password)) {
      res.status(400).json({
        error: "Invalid credentials",
      });
      return;
    }

    // 2. Find the user and retrieve password hash
    const user = await User.findOne({
      email: email.trim().toLowerCase(),
    }).select("+passwordHash");

    if (!user) {
      res.status(401).json({
        error: "Invalid email or password",
      });
      return;
    }

    // 3. Verify password
    const valid = await argon2.verify(
      user.passwordHash,
      password
    );

    if (!valid) {
      res.status(401).json({
        error: "Invalid email or password",
      });
      return;
    }

    // 4. Retrieve the backend JWT secret
    const secret = process.env.JWT_SECRET;

    if (!secret || Buffer.byteLength(secret) < 32) {
      res.status(503).json({
        error: "Authentication unavailable",
      });
      return;
    }

    // 5. Generate the JWT
    const token = jwt.sign(
      {
        role: "user",
      },
      secret,
      {
        algorithm: "HS256",
        subject: String(user._id),
        issuer: "computer-agent-api",
        audience: "computer-agent-frontend",
        expiresIn: "1h",
      }
    );

    // 6. Return the token
    res.set("Cache-Control", "no-store");

    res.json({
      message: "Login successful",
      token,
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
      },
    });

  } catch (error) {
    next(error);
  }
});



router.get("/me", requireAuth, (req, res) => {
  res.json({
    authenticated: true,
    userId: res.locals.auth.userId,
    role: res.locals.auth.role,
  });
});


export default router;
