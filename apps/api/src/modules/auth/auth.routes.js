import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { clearAuthCookie, setAuthCookie } from "./token.js";
import { consumeVerification, issueVerification } from "./verification.js";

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

const emailSchema = z.object({ email: z.string().trim().toLowerCase().email() });
const tokenSchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid token") });

// Compared against when the email is unknown, so response time doesn't reveal which emails exist
const DUMMY_HASH = bcrypt.hashSync("orynt-dummy-password", 12);

// POST /api/auth/register → creates the account (NOT logged in) and emails a verification link
router.post(
  "/register",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { name, email, password } = registerSchema.parse(req.body);
    const hash = await bcrypt.hash(password, 12);

    // New email → insert. Existing UNVERIFIED email → overwrite name/password (whoever completes
    // verification owns the inbox). Existing VERIFIED email → no row comes back → 409.
    const [user] = await query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE
         SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash
         WHERE users.email_verified_at IS NULL
       RETURNING id, name, email`,
      [name, email, hash],
    );
    if (!user) throw new HttpError(409, "An account with this email already exists");

    try {
      await issueVerification(user);
    } catch (err) {
      // The account exists; the person can use "resend" if the email didn't go out
      console.error("Verification email failed:", err.message);
    }
    res.status(201).json({ needsVerification: true, email: user.email });
  }),
);

// POST /api/auth/verify-email { token } → spends the token, verifies, logs the user in
router.post(
  "/verify-email",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token } = tokenSchema.parse(req.body);
    const user = await consumeVerification(token);
    if (!user) {
      throw new HttpError(400, "This verification link is invalid or has expired. Sign in to request a new one.");
    }
    setAuthCookie(res, user);
    res.json({ user });
  }),
);

// POST /api/auth/resend-verification { email } → always answers the same, 60s cooldown per account
router.post(
  "/resend-verification",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email } = emailSchema.parse(req.body);
    const [user] = await query(
      `SELECT id, name, email, email_verified_at FROM users WHERE email = $1`,
      [email],
    );

    if (user && !user.email_verified_at) {
      const [recent] = await query(
        `SELECT 1 FROM email_verification_tokens
         WHERE user_id = $1 AND created_at > now() - interval '60 seconds'`,
        [user.id],
      );
      if (!recent) {
        try {
          await issueVerification(user);
        } catch (err) {
          console.error("Verification email failed:", err.message);
        }
      }
    }
    res.json({ ok: true }); // same answer whether or not the account exists
  }),
);

// POST /api/auth/login
router.post(
  "/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const [row] = await query(
      `SELECT id, name, email, password_hash, email_verified_at FROM users WHERE email = $1`,
      [email],
    );
    const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, "Invalid email or password");

    // Checked only after the password is correct, so it can't be used to probe for accounts
    if (!row.email_verified_at) {
      throw new HttpError(403, "Please verify your email before signing in.", "EMAIL_NOT_VERIFIED");
    }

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