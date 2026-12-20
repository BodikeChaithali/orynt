import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";

export const COOKIE_NAME = "orynt_token";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function setAuthCookie(res, user) {
  const token = jwt.sign({ email: user.email }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: "7d",
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true, // browser JS can't read it, so XSS can't steal it
    sameSite: "lax", // blocks cross-site POSTs (CSRF protection)
    secure: env.NODE_ENV === "production",
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}