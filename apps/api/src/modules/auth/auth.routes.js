import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { sendNotice } from "../mail/mailer.js";
import { consumeEmailChange, consumePasswordReset, issuePasswordReset } from "./account-tokens.js";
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

const passwordSchema = z.string().min(8, "Password must be at least 8 characters").max(100);
const tokenField = z.string().regex(/^[a-f0-9]{64}$/, "Invalid token");

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(60),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: passwordSchema,
});
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});
const emailSchema = z.object({ email: z.string().trim().toLowerCase().email() });
const tokenSchema = z.object({ token: tokenField });
const resetSchema = z.object({ token: tokenField, password: passwordSchema });

// Compared against when the email is unknown, so response time doesn't reveal which emails exist
const DUMMY_HASH = bcrypt.hashSync("orynt-dummy-password", 12);

const logMailError = (what) => (err) => console.error(`${what} email failed:`, err.message);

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
      console.error("Verification email failed:", err.message); // person can use "resend"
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
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  }),
);

// POST /api/auth/resend-verification { email } → same answer always, 60s cooldown per account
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
      if (!recent) issueVerification(user).catch(logMailError("Verification")); // not awaited: equal timing
    }
    res.json({ ok: true });
  }),
);

// POST /api/auth/login
router.post(
  "/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const [row] = await query(
      `SELECT id, name, email, password_hash, email_verified_at, token_version FROM users WHERE email = $1`,
      [email],
    );
    const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, "Invalid email or password");

    if (!row.email_verified_at) {
      throw new HttpError(403, "Please verify your email before signing in.", "EMAIL_NOT_VERIFIED");
    }

    setAuthCookie(res, row);
    res.json({ user: { id: row.id, name: row.name, email: row.email } });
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

// POST /api/auth/forgot-password { email } → always the same answer; only verified accounts get a link
router.post(
  "/forgot-password",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email } = emailSchema.parse(req.body);
    const [user] = await query(
      `SELECT id, name, email FROM users WHERE email = $1 AND email_verified_at IS NOT NULL`,
      [email],
    );
    if (user) {
      const [recent] = await query(
        `SELECT 1 FROM password_reset_tokens WHERE user_id = $1 AND created_at > now() - interval '60 seconds'`,
        [user.id],
      );
      if (!recent) issuePasswordReset(user).catch(logMailError("Password reset"));
    }
    res.json({ ok: true });
  }),
);

// POST /api/auth/reset-password { token, password } → sets a new password and signs out every device
router.post(
  "/reset-password",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token, password } = resetSchema.parse(req.body);
    const userId = await consumePasswordReset(token);
    if (!userId) {
      throw new HttpError(400, "This reset link is invalid or has expired. Request a new one.");
    }
    const hash = await bcrypt.hash(password, 12);
    const [user] = await query(
      `UPDATE users SET password_hash = $2, token_version = token_version + 1
       WHERE id = $1 RETURNING name, email`,
      [userId, hash],
    );
    if (user) {
      sendNotice({
        to: user.email,
        name: user.name,
        subject: "Your Orynt password was changed",
        lines: ["The password for your Orynt account was just reset. Every device was signed out."],
      }).catch(logMailError("Notice"));
    }
    res.json({ ok: true });
  }),
);

// POST /api/auth/confirm-email-change { token } → applies the new email (the emailed token is the proof)
router.post(
  "/confirm-email-change",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token } = tokenSchema.parse(req.body);
    const user = await consumeEmailChange(token);
    if (!user) {
      throw new HttpError(400, "This confirmation link is invalid or has expired. Request the change again from Settings.");
    }
    res.json({ ok: true, email: user.email });
  }),
);

export default router;