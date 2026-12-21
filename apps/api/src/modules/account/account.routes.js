import bcrypt from "bcryptjs";
import fs from "node:fs/promises";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { repoPath } from "../../config/storage.js";
import { query } from "../../db/pool.js";
import { requireAuth } from "../../middleware/auth.js";
import { asyncHandler, HttpError } from "../../middleware/error.js";
import { issueEmailChange } from "../auth/account-tokens.js";
import { clearAuthCookie, setAuthCookie } from "../auth/token.js";
import { sendNotice } from "../mail/mailer.js";

const router = Router();
router.use(requireAuth);

// Endpoints that check a password are limited per user, so a stolen session can't brute-force it
const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: "Too many attempts. Try again in a few minutes." },
});

const passwordSchema = z.string().min(8, "Password must be at least 8 characters").max(100);
const logMailError = (what) => (err) => console.error(`${what} email failed:`, err.message);

async function requirePassword(userId, password) {
  const [row] = await query(`SELECT password_hash FROM users WHERE id = $1`, [userId]);
  if (!row || !(await bcrypt.compare(password, row.password_hash))) {
    throw new HttpError(403, "Incorrect password");
  }
}

// GET /api/account → profile, repo count and any pending email change
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const [user] = await query(
      `SELECT id, name, email, created_at AS "createdAt" FROM users WHERE id = $1`,
      [req.user.id],
    );
    if (!user) throw new HttpError(401, "Account no longer exists");
    const [{ count }] = await query(`SELECT count(*)::int AS count FROM repositories WHERE user_id = $1`, [req.user.id]);
    const [pending] = await query(
      `SELECT new_email AS "pendingEmail" FROM email_change_tokens WHERE user_id = $1 AND expires_at > now()`,
      [req.user.id],
    );
    res.json({ user: { ...user, repoCount: count, pendingEmail: pending?.pendingEmail ?? null } });
  }),
);

// PATCH /api/account { name } → update profile
router.patch(
  "/",
  asyncHandler(async (req, res) => {
    const { name } = z
      .object({ name: z.string().trim().min(2, "Name must be at least 2 characters").max(60) })
      .parse(req.body);
    const [user] = await query(`UPDATE users SET name = $2 WHERE id = $1 RETURNING id, name, email`, [req.user.id, name]);
    res.json({ user });
  }),
);

// POST /api/account/password { currentPassword, newPassword } → change password, sign out other devices
router.post(
  "/password",
  sensitiveLimiter,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = z
      .object({ currentPassword: z.string().min(1, "Enter your current password"), newPassword: passwordSchema })
      .parse(req.body);
    if (currentPassword === newPassword) throw new HttpError(400, "New password must be different from the current one");

    await requirePassword(req.user.id, currentPassword);
    const hash = await bcrypt.hash(newPassword, 12);
    const [user] = await query(
      `UPDATE users SET password_hash = $2, token_version = token_version + 1
       WHERE id = $1 RETURNING id, name, email, token_version`,
      [req.user.id, hash],
    );
    setAuthCookie(res, user); // this device stays signed in; every other one is revoked

    sendNotice({
      to: user.email,
      name: user.name,
      subject: "Your Orynt password was changed",
      lines: ["The password for your Orynt account was just changed. Other devices were signed out."],
    }).catch(logMailError("Notice"));

    res.json({ ok: true });
  }),
);

// POST /api/account/email { newEmail, password } → sends a confirmation link to the NEW address
router.post(
  "/email",
  sensitiveLimiter,
  asyncHandler(async (req, res) => {
    const { newEmail, password } = z
      .object({
        newEmail: z.string().trim().toLowerCase().email("Enter a valid email"),
        password: z.string().min(1, "Enter your password to confirm"),
      })
      .parse(req.body);

    if (newEmail === req.user.email) throw new HttpError(400, "That is already your email address");
    await requirePassword(req.user.id, password);

    const [taken] = await query(`SELECT 1 FROM users WHERE email = $1 AND email_verified_at IS NOT NULL`, [newEmail]);
    if (taken) throw new HttpError(409, "That email address is already used by another account");

    const [recent] = await query(
      `SELECT 1 FROM email_change_tokens WHERE user_id = $1 AND created_at > now() - interval '60 seconds'`,
      [req.user.id],
    );
    if (recent) throw new HttpError(429, "Please wait a minute before requesting another email change");

    const [user] = await query(`SELECT id, name, email FROM users WHERE id = $1`, [req.user.id]);
    try {
      await issueEmailChange(user, newEmail);
    } catch (err) {
      console.error("Email change mail failed:", err.message);
      throw new HttpError(502, "We couldn't send the confirmation email. Please try again.");
    }

    // Warn the CURRENT address too: if someone else is doing this, the real owner finds out
    sendNotice({
      to: user.email,
      name: user.name,
      subject: "Email change requested for your Orynt account",
      lines: [`A request was made to change your Orynt email to ${newEmail}.`, "Nothing changes until that address is confirmed."],
    }).catch(logMailError("Notice"));

    res.status(202).json({ ok: true, pendingEmail: newEmail });
  }),
);

// POST /api/account/logout-all → revoke every session, keep this one
router.post(
  "/logout-all",
  asyncHandler(async (req, res) => {
    const [user] = await query(
      `UPDATE users SET token_version = token_version + 1 WHERE id = $1 RETURNING id, token_version`,
      [req.user.id],
    );
    setAuthCookie(res, user);
    res.json({ ok: true });
  }),
);

// POST /api/account/delete { password } → permanently delete the account, its repos and files
// (POST rather than DELETE-with-body: some proxies drop bodies on DELETE)
router.post(
  "/delete",
  sensitiveLimiter,
  asyncHandler(async (req, res) => {
    const { password } = z.object({ password: z.string().min(1, "Enter your password to confirm") }).parse(req.body);
    await requirePassword(req.user.id, password);

    const repos = await query(`SELECT id, upload_path FROM repositories WHERE user_id = $1`, [req.user.id]);
    await query(`DELETE FROM users WHERE id = $1`, [req.user.id]); // cascades to repos, files and tokens

    for (const r of repos) {
      await fs.rm(repoPath(r.id), { recursive: true, force: true });
      if (r.upload_path) await fs.rm(r.upload_path, { force: true });
    }
    clearAuthCookie(res);
    res.status(204).end();
  }),
);

export default router;