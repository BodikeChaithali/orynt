import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { clearAuthCookie, setAuthCookie } from "./token.js";

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a few minutes." },
});

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(60),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters").max(100),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

// POST /api/auth/register
router.post(
  "/register",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { name, email, password } = registerSchema.parse(req.body);
    const hash = await bcrypt.hash(password, 12);
    try {
      const [user] = await query(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, $2, $3) RETURNING id, name, email`,
        [name, email, hash],
      );
      setAuthCookie(res, user);
      res.status(201).json({ user });
    } catch (err) {
      if (err.code === "23505") throw new HttpError(409, "An account with this email already exists");
      throw err;
    }
  }),
);

// POST /api/auth/login
router.post(
  "/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const [row] = await query(
      `SELECT id, name, email, password_hash FROM users WHERE email = $1`,
      [email],
    );
    // Same error for "no user" and "wrong password" → no account enumeration
    const ok = row ? await bcrypt.compare(password, row.password_hash) : false;
    if (!row || !ok) throw new HttpError(401, "Invalid email or password");

    const user = { id: row.id, name: row.name, email: row.email };
    setAuthCookie(res, user);
    res.json({ user });
  }),
);

// POST /api/auth/logout
router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  res.status(204).end();
});

// GET /api/auth/me
router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const [user] = await query(`SELECT id, name, email FROM users WHERE id = $1`, [req.user.id]);
    if (!user) throw new HttpError(401, "Account no longer exists");
    res.json({ user });
  }),
);

export default router;