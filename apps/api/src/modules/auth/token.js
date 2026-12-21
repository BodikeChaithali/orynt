import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";

export const COOKIE_NAME = "orynt_token";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** `user` must include id and token_version. The version is what lets us revoke old sessions. */
export function setAuthCookie(res, user) {
  const token = jwt.sign({ tv: user.token_version }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: "7d",
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}