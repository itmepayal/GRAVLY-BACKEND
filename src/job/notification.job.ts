import crypto from "node:crypto";
import logger from "../config/logger.config.js";
import { Notification } from "../models/notification.model.js";
import { NotificationOutbox } from "../models/notificationOutbox.model.js";
import {
  dispatchNotificationOutbox,
  markOutboxForRetry,
  recoverUnqueuedNotifications,
} from "../service/notification.service.js";

const POLL_INTERVAL_MS = 1_000;
const WORKER_CONCURRENCY = 5;
const MAX_ATTEMPTS = 6;
const LEASE_MS = 5 * 60 * 1000;
const RETENTION_BATCH_SIZE = 250;
let timer: NodeJS.Timeout | undefined;
let activePass: Promise<void> | undefined;
let stopped = true;
let lastRetentionAt = 0;
let lastRecoveryAt = 0;

export const getNotificationRetentionDays = (): number => {
  const raw = Number(process.env.NOTIFICATION_RETENTION_DAYS ?? 180);
  return Number.isInteger(raw) && raw >= 30 && raw <= 730 ? raw : 180;
};

const claimNext = async () => {
  const now = new Date();
  await NotificationOutbox.updateMany(
    { status: "processing", leaseUntil: { $lte: now }, attempts: { $gte: MAX_ATTEMPTS }, sentTokenHashes: { $exists: true, $ne: [] } },
    { $set: { status: "partial", leaseUntil: null, leaseId: null, lastErrorCode: "worker-lease-expired" } },
  );
  await NotificationOutbox.updateMany(
    { status: "processing", leaseUntil: { $lte: now }, attempts: { $gte: MAX_ATTEMPTS }, sentTokenHashes: { $in: [[], null] } },
    { $set: { status: "failed", leaseUntil: null, leaseId: null, lastErrorCode: "worker-lease-expired" } },
  );
  return NotificationOutbox.findOneAndUpdate(
    {
      attempts: { $lt: MAX_ATTEMPTS },
      $or: [
        { status: "pending", nextAttemptAt: { $lte: now } },
        { status: "processing", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: "processing",
        leaseUntil: new Date(Date.now() + LEASE_MS),
        leaseId: crypto.randomUUID(),
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after", sort: { nextAttemptAt: 1, createdAt: 1 } },
  ).select("+leaseId");
};

async function cleanRetainedNotifications(): Promise<void> {
  const cutoff = new Date(Date.now() - getNotificationRetentionDays() * 24 * 60 * 60 * 1000);
  const old = await Notification.find({ createdAt: { $lt: cutoff } })
    .sort({ createdAt: 1, _id: 1 })
    .select("_id")
    .limit(RETENTION_BATCH_SIZE)
    .lean();
  if (!old.length) return;
  const ids = old.map((item) => item._id);
  const active = new Set((await NotificationOutbox.distinct("notificationId", {
    notificationId: { $in: ids },
    status: { $in: ["pending", "processing"] },
  })).map(String));
  const removable = ids.filter((id) => !active.has(String(id)));
  if (!removable.length) return;
  await NotificationOutbox.deleteMany({ notificationId: { $in: removable } });
  await Notification.deleteMany({ _id: { $in: removable } });
}

async function runPass(): Promise<void> {
  if (Date.now() - lastRecoveryAt >= 10_000) {
    lastRecoveryAt = Date.now();
    try {
      await recoverUnqueuedNotifications(100);
    } catch (error) {
      logger.warn("[notification-worker] Outbox recovery scan failed", {
        errorCode: (error as { code?: string })?.code ?? "recovery-failed",
      });
    }
  }

  if (Date.now() - lastRetentionAt > 60 * 60 * 1000) {
    lastRetentionAt = Date.now();
    try {
      await cleanRetainedNotifications();
    } catch (error) {
      logger.warn("[notification-worker] Retention cleanup failed", {
        errorCode: (error as { code?: string })?.code ?? "retention-failed",
      });
    }
  }

  const jobs = [];
  for (let i = 0; i < WORKER_CONCURRENCY; i += 1) {
    const job = await claimNext();
    if (!job) break;
    jobs.push(job);
  }
  await Promise.all(jobs.map(async (job) => {
    try {
      await dispatchNotificationOutbox(job);
    } catch (error) {
      await markOutboxForRetry(job, error, MAX_ATTEMPTS).catch((persistError) => {
        logger.error("[notification-worker] Failed to update delivery retry", {
          outboxId: String(job._id),
          errorCode: (persistError as { code?: string })?.code ?? "retry-state-failed",
        });
      });
      const errorCode = error instanceof Error && "code" in error
        ? String((error as { code?: string }).code)
        : error instanceof Error && error.name === "NotificationDeliveryError"
          ? error.message
          : "delivery-failed";
      logger.warn("[notification-worker] Delivery attempt failed", {
        outboxId: String(job._id),
        channel: job.channel,
        attempt: job.attempts,
        errorCode: errorCode.slice(0, 100),
      });
    }
  }));
}

export const startNotificationWorker = (): void => {
  if (timer) return;
  stopped = false;
  const tick = () => {
    if (stopped || activePass) return;
    activePass = runPass()
      .catch((error) => { logger.error("[notification-worker] Worker pass failed", {
        errorCode: (error as { code?: string })?.code ?? "worker-pass-failed",
      }); })
      .finally(() => { activePass = undefined; });
  };
  tick();
  timer = setInterval(tick, POLL_INTERVAL_MS);
  timer.unref?.();
  logger.info("[notification-worker] Durable notification worker started", {
    pollIntervalMs: POLL_INTERVAL_MS,
    concurrency: WORKER_CONCURRENCY,
    retentionDays: getNotificationRetentionDays(),
  });
};

export const stopNotificationWorker = async (): Promise<void> => {
  stopped = true;
  if (timer) clearInterval(timer);
  timer = undefined;
  if (activePass) await activePass;
};
