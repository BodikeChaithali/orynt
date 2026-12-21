import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  CLIENT_URL: z.string().default("http://localhost:5173"),
  AI_SERVICE_URL: z.string().default("http://localhost:8000"),
  STORAGE_DIR: z.string().default("./storage"),
  MAX_UPLOAD_MB: z.coerce.number().default(100),
  MAX_UNPACKED_MB: z.coerce.number().default(500),
  MAX_REPO_FILES: z.coerce.number().default(20000),

  // Email (defaults point at the local Mailpit inbox)
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().default(1025),
  SMTP_SECURE: z.enum(["true", "false"]).default("false"), // "true" for port 465
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  MAIL_FROM: z.string().default("Orynt <no-reply@orynt.local>"),
});

export const env = schema.parse(process.env);

if (/replace-me/i.test(env.JWT_SECRET)) {
  throw new Error("JWT_SECRET is still the placeholder. Generate a real one.");
}