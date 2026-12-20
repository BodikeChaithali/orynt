import { Queue } from "bullmq";
import { redisConnection } from "./connection.js";

export const INGEST_QUEUE = "repo-ingest";

export const ingestQueue = new Queue(INGEST_QUEUE, {
  connection: redisConnection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 200 },
});