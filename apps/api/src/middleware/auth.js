import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { COOKIE_NAME } from "../modules/auth/token.js";

export function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: "Not authenticated" });
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    req.user = { id: payload.sub, email: payload.email };
    next();
  } catch {
    res.status(401).json({ error: "Session expired. Please sign in again." });
  }
}