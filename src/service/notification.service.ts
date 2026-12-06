import crypto from "node:crypto";
import { getMessaging } from "firebase-admin/messaging";
import type { BatchResponse, MulticastMessage } from "firebase-admin/messaging";
import { Types } from "mongoose";
import { getFirebaseApp } from "./auth.service.js";
import { DeviceToken } from "../models/deviceToken.model.js";
import { Notification } from "../models/notification.model.js";
import { NotificationOutbox, type INotificationOutbox } from "../models/notificationOutbox.model.js";
import { User } from "../models/user.model.js";
import logger from "../config/logger.config.js";
import { getSocketServers } from "../socket/services/socketEmitter.service.js";
import { ROOMS } from "../socket/rooms/room.constants.js";
import { SOCKET_EVENTS } from "../socket/socket.events.js";
import type { AppSocketServer } from "../socket/socket.types.js";

const INVALID_TOKEN_CODES = new Set([
  "messaging/invalid-registration-token",
  "messaging/registration-token-not-registered",
]);
const PERMANENT_PROVIDER_CODES = new Set([
  "messaging/invalid-argument",
  "messaging/mismatched-credential",
  "messaging/third-party-auth-error",
]);
const MAX_DELIVERY_ATTEMPTS = 6;
const LEASE_MS = 5 * 60 * 1000;

export interface NotificationInput {
  recipientId: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  eventKey?: string;
}

export const sanitizeNotificationData = (data: Record<string, string> = {}) =>
  Object.fromEntries(
    Object.entries(data)
      .filter(([key, value]) => /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key) && typeof value === "string")
      .map(([key, value]) => [key, value.slice(0, 500)]),
  );

export const hashDeviceToken = (token: string): string =>
  crypto.createHash("sha256").update(token).digest("hex");

export const notificationRetryDelayMs = (attempt: number, random = Math.random()): number => {
  const base = Math.min(60 * 60 * 1000, 5_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (1 + Math.max(0, Math.min(1, random)) * 0.2));
};

export const paymentNotificationContent = (status: string, orderPaymentStatus: string) => {
  if (status === "refunded" || orderPaymentStatus === "refunded") {
    return { type: "payment.refunded", title: "Refund processed", body: "Your payment refund has been processed." };
  }
  if (status === "failed" || orderPaymentStatus === "failed") {
    return { type: "payment.failed", title: "Payment failed", body: "Your payment could not be completed." };
  }
  return { type: "payment.success", title: "Payment successful", body: "Your payment was received." };
};

const isDuplicateKey = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error &&
  (error as { code?: number }).code === 11000;

const tokenQuery = (userId: string, token?: string, installationId?: string) => ({
  userId,
  ...(token ? { token } : {}),
  ...(installationId ? { installationId } : {}),
});

export async function registerDevice(
  userId: string,
  token: string,
  platform?: "android" | "ios" | "web",
  deviceName?: string,
  installationId?: string,
): Promise<void> {
  const userObjectId = new Types.ObjectId(userId);
  const [byInstallation, byToken] = await Promise.all([
    installationId ? DeviceToken.findOne({ installationId }).select("+token userId") : null,
    DeviceToken.findOne({ token }).select("+token userId installationId"),
  ]);
  const existing = byInstallation ?? byToken;

  // A token is a single-account endpoint. Remove legacy copies globally before
  // assigning it, including copies that predate the DeviceToken collection.
  await User.updateMany(
    { _id: { $ne: userObjectId }, fcmTokens: token },
    { $pull: { fcmTokens: token } },
  );
  if (existing && String(existing.userId) !== userId) {
    await User.updateOne({ _id: existing.userId }, { $pull: { fcmTokens: existing.token } });
  }
  if (existing?.token && existing.token !== token) {
    await User.updateMany(
      { _id: { $ne: userObjectId }, fcmTokens: existing.token },
      { $pull: { fcmTokens: existing.token } },
    );
    await User.updateOne({ _id: userObjectId }, { $pull: { fcmTokens: existing.token } });
  }
  if (byInstallation && byToken && String(byInstallation._id) !== String(byToken._id)) {
    await User.updateOne({ _id: byToken.userId }, { $pull: { fcmTokens: token } });
    await DeviceToken.deleteOne({ _id: byToken._id });
  }

  const filter = existing
    ? { _id: existing._id }
    : installationId
      ? { installationId }
      : { token };
  const set: Record<string, unknown> = { userId: userObjectId, token };
  if (installationId) set.installationId = installationId;
  if (platform) set.platform = platform;
  if (deviceName) set.deviceName = deviceName;

  try {
    await DeviceToken.findOneAndUpdate(filter, { $set: set }, {
      upsert: true,
      returnDocument: "after",
      setDefaultsOnInsert: true,
      runValidators: true,
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    // Resolve concurrent registration by the unique token/installation indexes.
    const raced = await DeviceToken.findOne({
      $or: [
        { token },
        ...(installationId ? [{ installationId }] : []),
      ],
    }).select("_id").lean();
    if (!raced) throw error;
    await DeviceToken.updateOne({ _id: raced._id }, { $set: set }, { runValidators: true });
  }
  await User.updateOne({ _id: userObjectId }, { $addToSet: { fcmTokens: token } });
}

export async function unregisterDevice(
  userId: string,
  token?: string,
  installationId?: string,
): Promise<void> {
  let record = token || installationId
    ? await DeviceToken.findOne(tokenQuery(userId, token, installationId)).select("+token")
    : null;
  if (record) {
    await DeviceToken.deleteOne({ _id: record._id, userId });
    await User.updateOne({ _id: userId }, { $pull: { fcmTokens: record.token } });
  }
  if (token) {
    // Legacy tokens are removed only from the authenticated caller's account.
    await DeviceToken.deleteOne({ userId, token });
    await User.updateOne({ _id: userId }, { $pull: { fcmTokens: token } });
  }
}

export async function listDevices(userId: string) {
  const records = await DeviceToken.find({ userId })
    .sort({ createdAt: -1 })
    .select("+token installationId platform deviceName createdAt updatedAt")
    .lean();
  const legacy = await User.findById(userId).select("fcmTokens").lean();
  const knownTokens = new Set(records.map((record) => record.token));
  return [
    ...records.map((record) => ({
      id: String(record._id),
      installationId: record.installationId ?? null,
      platform: record.platform ?? null,
      deviceName: record.deviceName ?? null,
      tokenMasked: `…${record.token.slice(-4)}`,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })),
    ...(legacy?.fcmTokens ?? [])
      .filter((legacyToken) => legacyToken && !knownTokens.has(legacyToken))
      .map((legacyToken, i) => ({
        id: `legacy-${i}`,
        installationId: null,
        platform: null,
        deviceName: null,
        tokenMasked: `…${legacyToken.slice(-4)}`,
        createdAt: null,
        updatedAt: null,
      })),
  ];
}

async function ensureOutbox(notification: { _id: unknown; recipientId: unknown }): Promise<void> {
  const notificationId = new Types.ObjectId(String(notification._id));
  const recipientId = new Types.ObjectId(String(notification.recipientId));
  for (const channel of ["socket", "fcm"] as const) {
    try {
      await NotificationOutbox.updateOne(
        { notificationId, channel },
        { $setOnInsert: { notificationId, recipientId, channel, status: "pending", attempts: 0, nextAttemptAt: new Date() } },
        { upsert: true },
      );
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }
  await Notification.updateOne({ _id: notificationId }, { $set: { deliveryQueued: true } });
}

export async function enqueueNotification(input: NotificationInput): Promise<void> {
  const data = sanitizeNotificationData(input.data);
  let notification;
  try {
    notification = await Notification.create({
      recipientId: input.recipientId,
      type: input.type,
      title: input.title,
      body: input.body,
      data,
      eventKey: input.eventKey,
      isRead: false,
      deliveryQueued: false,
    });
  } catch (error) {
    if (isDuplicateKey(error) && input.eventKey) {
      try {
        notification = await Notification.findOne({ recipientId: input.recipientId, eventKey: input.eventKey });
      } catch (lookupError) {
        logger.warn("[notification] Idempotency lookup failed", {
          recipientId: input.recipientId,
          type: input.type,
          errorCode: (lookupError as { code?: string })?.code ?? "lookup-failed",
        });
        return;
      }
      if (!notification) return;
    } else {
      logger.warn("[notification] Persistence failed", {
        recipientId: input.recipientId,
        type: input.type,
        errorCode: (error as { code?: string })?.code,
      });
      return;
    }
  }

  try {
    await ensureOutbox(notification);
  } catch (error) {
    logger.warn("[notification] Outbox enqueue failed; recovery scan will retry", {
      notificationId: String(notification._id),
      errorCode: (error as { code?: string })?.code,
    });
  }
}

export interface DemoNotificationResult {
  id: string;
  created: boolean;
  socket: "queued" | "unavailable";
  push: "queued" | "unavailable";
}

/** Persist a self-addressed demo notification and enqueue it on the same outbox. */
export async function enqueueDemoNotification(
  recipientId: string,
  idempotencyKey: string,
): Promise<DemoNotificationResult> {
  const eventKey = `demo:${idempotencyKey}`;
  let notification = await Notification.findOne({ recipientId, eventKey });
  let created = !notification;

  if (!notification) {
    try {
      notification = await Notification.create({
        recipientId,
        type: "system",
        title: "Demo Notification",
        body: "Your notification system is working successfully!",
        data: { source: "demo-test" },
        eventKey,
        isRead: false,
        deliveryQueued: false,
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      notification = await Notification.findOne({ recipientId, eventKey });
      if (!notification) throw error;
      created = false;
    }
  }

  await ensureOutbox(notification);
  const [deviceCount, user] = await Promise.all([
    DeviceToken.countDocuments({ userId: recipientId }),
    User.findById(recipientId).select("fcmTokens").lean(),
  ]);
  const hasPushToken = deviceCount > 0 || Boolean(user?.fcmTokens?.length);

  return {
    id: String(notification._id),
    created,
    socket: getSocketServers().length > 0 ? "queued" : "unavailable",
    push: hasPushToken ? "queued" : "unavailable",
  };
}

export async function recoverUnqueuedNotifications(batchSize = 100): Promise<number> {
  const notifications = await Notification.find({ deliveryQueued: false })
    .select("+deliveryQueued recipientId")
    .sort({ createdAt: 1, _id: 1 })
    .limit(Math.min(Math.max(batchSize, 1), 500));
  for (const notification of notifications) await ensureOutbox(notification);
  return notifications.length;
}

export class NotificationDeliveryError extends Error {
  constructor(public readonly code: string, public readonly retryable: boolean) {
    super(code);
    this.name = "NotificationDeliveryError";
  }
}

export interface NotificationDispatchAdapters {
  sendEachForMulticast?: (message: MulticastMessage) => Promise<BatchResponse>;
  socketServers?: AppSocketServer[];
}

const terminalDeliveryError = (code: string): boolean =>
  INVALID_TOKEN_CODES.has(code) || PERMANENT_PROVIDER_CODES.has(code);

async function markTokenHashes(
  outboxId: Types.ObjectId,
  leaseId: string | undefined,
  sent: string[],
  failed: string[],
): Promise<void> {
  const update: Record<string, unknown> = {};
  if (sent.length) update.sentTokenHashes = { $each: sent };
  if (failed.length) update.failedTokenHashes = { $each: failed };
  if (Object.keys(update).length) {
    await NotificationOutbox.updateOne({ _id: outboxId, leaseId }, { $addToSet: update });
  }
}

async function cleanupInvalidTokens(tokens: string[]): Promise<void> {
  if (!tokens.length) return;
  await Promise.all([
    DeviceToken.deleteMany({ token: { $in: tokens } }),
    User.updateMany({ fcmTokens: { $in: tokens } }, { $pull: { fcmTokens: { $in: tokens } } }),
  ]);
}

export async function dispatchNotificationOutbox(
  outbox: INotificationOutbox,
  adapters: NotificationDispatchAdapters = {},
): Promise<void> {
  const notification = await Notification.findById(outbox.notificationId).select("+deliveryQueued");
  if (!notification) {
    await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, { $set: { status: "failed", lastErrorCode: "notification-missing", leaseUntil: null, leaseId: null } });
    return;
  }

  if (outbox.channel === "socket") {
    const servers = adapters.socketServers ?? getSocketServers();
    if (!servers.length) {
      await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, { $set: { status: "skipped", leaseUntil: null, leaseId: null, lastErrorCode: "no-socket-server" } });
      return;
    }
    const data = notification.data instanceof Map
      ? Object.fromEntries(notification.data.entries()) as Record<string, string>
      : notification.data;
    const payload = {
      id: String(notification._id),
      type: notification.type,
      title: notification.title,
      body: notification.body,
      data,
      isRead: notification.isRead,
      createdAt: notification.createdAt,
    };
    try {
      for (const io of servers) io.to(ROOMS.user(String(notification.recipientId))).emit(SOCKET_EVENTS.NOTIFICATION_NEW, payload);
    } catch {
      throw new NotificationDeliveryError("socket-emission-failed", true);
    }
    await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, { $set: { status: "sent", leaseUntil: null, leaseId: null, lastErrorCode: null } });
    return;
  }

  const [records, user] = await Promise.all([
    DeviceToken.find({ userId: notification.recipientId }).select("+token"),
    User.findById(notification.recipientId).select("fcmTokens"),
  ]);
  const tokens = [...new Set([...records.map((record) => record.token), ...(user?.fcmTokens ?? [])])];
  if (!tokens.length) {
    const latest = await NotificationOutbox.findById(outbox._id).lean();
    const sent = latest?.sentTokenHashes.length ?? 0;
    const failed = latest?.failedTokenHashes.length ?? 0;
    await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, { $set: { status: sent > 0 ? (failed > 0 ? "partial" : "sent") : failed > 0 ? "failed" : "skipped", leaseUntil: null, leaseId: null, lastErrorCode: "no-device-tokens" } });
    return;
  }

  const completed = new Set([...outbox.sentTokenHashes, ...outbox.failedTokenHashes]);
  const pendingTokens = tokens.filter((token) => !completed.has(hashDeviceToken(token)));
  const retryTokens: string[] = [];
  const invalidTokens: string[] = [];
  const data = notification.data instanceof Map
    ? Object.fromEntries(notification.data.entries()) as Record<string, string>
    : notification.data;
  const pushData = { ...data, notificationId: String(notification._id) };
  const sendMulticast = adapters.sendEachForMulticast ?? ((message: MulticastMessage) =>
    getMessaging(getFirebaseApp()).sendEachForMulticast(message));

  for (let start = 0; start < pendingTokens.length; start += 500) {
    const batch = pendingTokens.slice(start, start + 500);
    let response;
    try {
      response = await sendMulticast({
        tokens: batch,
        notification: { title: notification.title, body: notification.body },
        data: pushData,
        android: { priority: "high", notification: { channelId: "default", tag: String(notification._id) } },
        apns: { headers: { "apns-collapse-id": String(notification._id).slice(-64) }, payload: { aps: { sound: "default", "thread-id": String(notification._id) } } },
      });
    } catch (error) {
      const code = String((error as { code?: string })?.code ?? "fcm-request-failed");
      if (terminalDeliveryError(code)) {
        const latest = await NotificationOutbox.findById(outbox._id).lean();
        await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, { $set: { status: latest?.sentTokenHashes.length ? "partial" : "failed", leaseUntil: null, leaseId: null, lastErrorCode: code } });
        return;
      }
      throw new NotificationDeliveryError(code, true);
    }

    const sentHashes: string[] = [];
    const failedHashes: string[] = [];
    response.responses.forEach((result, index) => {
      const token = batch[index]!;
      if (result.success) {
        sentHashes.push(hashDeviceToken(token));
        return;
      }
      const code = result.error?.code ?? "fcm-unknown-error";
      if (INVALID_TOKEN_CODES.has(code)) {
        invalidTokens.push(token);
        failedHashes.push(hashDeviceToken(token));
      } else if (PERMANENT_PROVIDER_CODES.has(code)) {
        failedHashes.push(hashDeviceToken(token));
      } else {
        retryTokens.push(token);
      }
    });
    await markTokenHashes(outbox._id, outbox.leaseId, sentHashes, failedHashes);
    await cleanupInvalidTokens(invalidTokens.splice(0));
  }

  if (retryTokens.length) {
    throw new NotificationDeliveryError("fcm-transient-failure", true);
  }
  const refreshed = await NotificationOutbox.findById(outbox._id).lean();
  const sent = refreshed?.sentTokenHashes.length ?? 0;
  const failed = refreshed?.failedTokenHashes.length ?? 0;
  await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, {
    $set: {
      status: failed === 0 ? "sent" : sent > 0 ? "partial" : "failed",
      leaseUntil: null,
      leaseId: null,
      lastErrorCode: failed > 0 ? "permanent-device-failure" : null,
    },
  });
}

export async function markOutboxForRetry(
  outbox: INotificationOutbox,
  error: unknown,
  maxAttempts = MAX_DELIVERY_ATTEMPTS,
): Promise<void> {
  const code = error instanceof NotificationDeliveryError
    ? error.code
    : String((error as { code?: string })?.code ?? "delivery-failed");
  const retryable = error instanceof NotificationDeliveryError ? error.retryable : true;
  const latest = await NotificationOutbox.findById(outbox._id).lean();
  const sent = latest?.sentTokenHashes.length ?? outbox.sentTokenHashes.length;
  const exhausted = !retryable || outbox.attempts >= maxAttempts;
  if (exhausted) {
    await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, {
      $set: {
        status: sent > 0 ? "partial" : "failed",
        leaseUntil: null,
        leaseId: null,
        lastErrorCode: code.slice(0, 100),
      },
    });
    return;
  }
  const delay = notificationRetryDelayMs(outbox.attempts);
  await NotificationOutbox.updateOne({ _id: outbox._id, leaseId: outbox.leaseId }, {
    $set: {
      status: "pending",
      nextAttemptAt: new Date(Date.now() + delay),
      leaseUntil: null,
      leaseId: null,
      lastErrorCode: code.slice(0, 100),
    },
  });
}

export async function listNotifications(
  userId: string,
  page = 1,
  limit = 20,
  cursor?: string,
  type?: string,
) {
  const baseFilter: Record<string, unknown> = { recipientId: userId };
  if (type) baseFilter.type = type;
  let cursorFilter: Record<string, unknown> = {};
  if (cursor) {
    const anchor = await Notification.findOne({ _id: cursor, recipientId: userId })
      .select("createdAt")
      .lean();
    if (!anchor) return { items: [], page, limit, total: 0, pages: 0, nextCursor: null };
    cursorFilter = {
      $or: [
        { createdAt: { $lt: anchor.createdAt } },
        { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
      ],
    };
  }
  const query = { ...baseFilter, ...cursorFilter };
  const [rows, total] = await Promise.all([
    Notification.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip(cursor ? 0 : (page - 1) * limit)
      .limit(limit + 1)
      .lean(),
    Notification.countDocuments(baseFilter),
  ]);
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return {
    items,
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
    nextCursor: hasMore && last ? String(last._id) : null,
  };
}

export const unreadCount = (userId: string) =>
  Notification.countDocuments({ recipientId: userId, isRead: false });

export const markNotificationRead = (userId: string, id: string) =>
  Notification.findOneAndUpdate(
    { _id: id, recipientId: userId },
    { $set: { isRead: true } },
    { returnDocument: "after" },
  );

export const markAllNotificationsRead = (userId: string) =>
  Notification.updateMany(
    { recipientId: userId, isRead: false },
    { $set: { isRead: true } },
  );
