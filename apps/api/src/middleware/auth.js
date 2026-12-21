import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { COOKIE_NAME } from "../modules/auth/token.js";

const EXPIRED = { error: "Session expired. Please sign in again." };

/**
 * Verifies the cookie AND checks the database, so that:
 *  - deleted accounts are locked out immediately
 *  - changing/resetting a password or "sign out everywhere" revokes older sessions
 *  - req.user.email always reflects the current email
 */
export async function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: "Not authenticated" });

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET);
  } catch {
    return res.status(401).json(EXPIRED);
  }

  try {
    const [user] = await query(`SELECT id, email, token_version FROM users WHERE id = $1`, [payload.sub]);
    if (!user || user.token_version !== payload.tv) return res.status(401).json(EXPIRED);
    req.user = { id: user.id, email: user.email };
    next();
  } catch (err) {
    next(err);
  }
}