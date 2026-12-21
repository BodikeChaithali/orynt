import { createHash, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { query } from "../../db/pool.js";
import { HttpError } from "../../middleware/error.js";
import { sendEmailChangeEmail, sendPasswordResetEmail } from "../mail/mailer.js";

// Only hashes are stored, so a database leak can't be used to reset passwords or hijack emails
const sha256 = (v) => createHash("sha256").update(v).digest("hex");
const newToken = () => randomBytes(32).toString("hex");

/* ── password reset (valid 1 hour, single use) ── */

export async function issuePasswordReset(user) {
  await query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [user.id]);
  const token = newToken();
  await query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '1 hour')`,
    [user.id, sha256(token)],
  );
  await sendPasswordResetEmail({
    to: user.email,
    name: user.name,
    link: `${env.CLIENT_URL}/reset-password?token=${token}`,
  });
}

/** Spends the token atomically. Returns the user id, or null if invalid/expired. */
export async function consumePasswordReset(token) {
  const [row] = await query(
    `DELETE FROM password_reset_tokens WHERE token_hash = $1 AND expires_at > now() RETURNING user_id`,
    [sha256(token)],
  );
  return row?.user_id ?? null;
}

/* ── email change (valid 24 hours, single use, sent to the NEW address) ── */

export async function issueEmailChange(user, newEmail) {
  await query(`DELETE FROM email_change_tokens WHERE user_id = $1`, [user.id]);
  const token = newToken();
  await query(
    `INSERT INTO email_change_tokens (user_id, new_email, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + interval '24 hours')`,
    [user.id, newEmail, sha256(token)],
  );
  await sendEmailChangeEmail({
    to: newEmail,
    name: user.name,
    link: `${env.CLIENT_URL}/confirm-email-change?token=${token}`,
  });
}

/** Spends the token and applies the new email. Returns the user, or null if invalid/expired. */
export async function consumeEmailChange(token) {
  const [row] = await query(
    `DELETE FROM email_change_tokens WHERE token_hash = $1 AND expires_at > now() RETURNING user_id, new_email`,
    [sha256(token)],
  );
  if (!row) return null;

  // Someone may have registered this address without ever verifying it. The person who just
  // proved they own the inbox wins, so that unverified claim is removed.
  await query(`DELETE FROM users WHERE email = $1 AND email_verified_at IS NULL AND id <> $2`, [
    row.new_email,
    row.user_id,
  ]);

  try {
    const [user] = await query(
      `UPDATE users SET email = $2, email_verified_at = now() WHERE id = $1 RETURNING id, name, email`,
      [row.user_id, row.new_email],
    );
    return user ?? null;
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "That email address is already used by another account.");
    throw err;
  }
}