import nodemailer from "nodemailer";
import { env } from "../../config/env.js";

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE === "true",
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  connectionTimeout: 10_000,
  socketTimeout: 15_000,
});

// User-supplied text must never be dropped raw into HTML
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One branded template for every email Orynt sends. */
async function send({ to, name, subject, lines, cta, link, footnote }) {
  const first = String(name).split(" ")[0];
  const body = lines
    .map((l) => `<p style="color:#cbd5e1;font-size:15px;line-height:1.6;margin:0 0 16px">${esc(l)}</p>`)
    .join("");
  const action = link
    ? `<a href="${esc(link)}" style="display:inline-block;background:#8B5CF6;color:#F8FAFC;text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:10px">${esc(cta)}</a>
       <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:24px 0 0">If the button doesn't work, paste this into your browser:<br>
       <span style="color:#22D3EE;word-break:break-all">${esc(link)}</span></p>`
    : "";

  const html = `
  <div style="background:#080B18;padding:32px 16px;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:480px;margin:0 auto;background:#141a33;border:1px solid #2a3260;border-radius:16px;padding:32px">
      <h1 style="margin:0 0 4px;color:#F8FAFC;font-size:24px">Orynt <span style="color:#22D3EE">🧭</span></h1>
      <p style="margin:0 0 24px;color:#94a3b8;font-size:13px">Never lose your way in a codebase.</p>
      <p style="color:#F8FAFC;font-size:16px;margin:0 0 12px">Hi ${esc(first)},</p>
      ${body}${action}
      <p style="color:#64748b;font-size:12px;line-height:1.6;margin:20px 0 0">${esc(footnote)}</p>
    </div>
  </div>`;

  const text =
    `Hi ${first},\n\n${lines.join("\n\n")}` +
    (link ? `\n\n${cta}: ${link}` : "") +
    `\n\n${footnote}`;

  await transporter.sendMail({ from: env.MAIL_FROM, to, subject, text, html });
}

export const sendVerificationEmail = ({ to, name, link }) =>
  send({
    to, name, link,
    subject: "Verify your email for Orynt",
    lines: ["Confirm your email address to finish creating your Orynt account."],
    cta: "Verify my email",
    footnote: "This link expires in 24 hours. Didn't create an account? You can ignore this email.",
  });

export const sendPasswordResetEmail = ({ to, name, link }) =>
  send({
    to, name, link,
    subject: "Reset your Orynt password",
    lines: ["We received a request to reset your password. Use the button below to choose a new one."],
    cta: "Reset password",
    footnote: "This link expires in 1 hour. Didn't ask for this? You can ignore this email and your password stays the same.",
  });

export const sendEmailChangeEmail = ({ to, name, link }) =>
  send({
    to, name, link,
    subject: "Confirm your new email for Orynt",
    lines: ["Confirm this address to use it for your Orynt account. Your sign-in email changes after you click the button."],
    cta: "Confirm new email",
    footnote: "This link expires in 24 hours. Didn't request this? You can ignore this email.",
  });

/** Security notice with no link: "your password changed", "email change requested", etc. */
export const sendNotice = ({ to, name, subject, lines }) =>
  send({
    to, name, subject, lines,
    footnote: "If this wasn't you, reset your password right away from the sign-in page.",
  });