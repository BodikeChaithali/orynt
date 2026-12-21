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

export async function sendVerificationEmail({ to, name, link }) {
  const first = esc(String(name).split(" ")[0]);

  const html = `
  <div style="background:#080B18;padding:32px 16px;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:480px;margin:0 auto;background:#141a33;border:1px solid #2a3260;border-radius:16px;padding:32px">
      <h1 style="margin:0 0 4px;color:#F8FAFC;font-size:24px">Orynt <span style="color:#22D3EE">🧭</span></h1>
      <p style="margin:0 0 24px;color:#94a3b8;font-size:13px">Never lose your way in a codebase.</p>
      <p style="color:#F8FAFC;font-size:16px;margin:0 0 8px">Hi ${first},</p>
      <p style="color:#cbd5e1;font-size:15px;line-height:1.6;margin:0 0 24px">
        Confirm your email address to finish creating your Orynt account.
      </p>
      <a href="${link}" style="display:inline-block;background:#8B5CF6;color:#F8FAFC;text-decoration:none;
         font-weight:bold;padding:12px 28px;border-radius:10px">Verify my email</a>
      <p style="color:#94a3b8;font-size:12px;line-height:1.6;margin:24px 0 0">
        This link expires in 24 hours. If the button doesn't work, paste this into your browser:<br>
        <span style="color:#22D3EE;word-break:break-all">${link}</span>
      </p>
      <p style="color:#64748b;font-size:12px;margin:20px 0 0">
        Didn't create an account? You can ignore this email.
      </p>
    </div>
  </div>`;

  const text =
    `Hi ${String(name).split(" ")[0]},\n\nConfirm your email to finish creating your Orynt account:\n${link}\n\n` +
    `This link expires in 24 hours. If you didn't create an account, ignore this email.`;

  await transporter.sendMail({
    from: env.MAIL_FROM,
    to,
    subject: "Verify your email for Orynt",
    text,
    html,
  });
}