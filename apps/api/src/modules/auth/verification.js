import { createHash, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { query } from "../../db/pool.js";
import { sendVerificationEmail } from "../mail/mailer.js";

// Only the hash is stored, so a database leak cannot be used to verify accounts
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/** Creates a fresh single-use token (replacing any old one) and emails the link. */
export async function issueVerification(user) {
  await query(`DELETE FROM email_verification_tokens WHERE user_id = $1`, [user.id]);

  const token = randomBytes(32).toString("hex"); // 64 hex chars
  await query(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '24 hours')`,
    [user.id, sha256(token)],
  );

  const link = `${env.CLIENT_URL}/verify-email?token=${token}`;
  await sendVerificationEmail({ to: user.email, name: user.name, link });
}

/** Atomically spends a token (single use) and marks the email verified. Returns the user or null. */
export async function consumeVerification(token) {
  const [row] = await query(
    `DELETE FROM email_verification_tokens
     WHERE token_hash = $1 AND expires_at > now()
     RETURNING user_id`,
    [sha256(token)],
  );
  if (!row) return null;

  const [user] = await query(
    `UPDATE users SET email_verified_at = now() WHERE id = $1 RETURNING id, name, email, token_version`,
    [row.user_id],
  );
  return user ?? null;
}