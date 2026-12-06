import type { Request, Response, NextFunction } from "express";
import { Types } from "mongoose";
import { randomUUID } from "node:crypto";
import { serverConfig } from "../config/index.js";
import { BadRequestError, NotFoundError } from "../utils/errors/app.error.js";
import { enqueueDemoNotification } from "../service/notification.service.js";
export const isValidFcmToken = (token: unknown): token is string =>
  typeof token === "string" &&
  token.trim().length >= 20 &&
  token.length <= 4096 &&
  !/\s/.test(token) &&
  !/^(ExpoPushToken|ExponentPushToken)\[/.test(token);
import {
  listDevices,
  markAllNotificationsRead,
  markNotificationRead,
  listNotifications,
  registerDevice,
  unregisterDevice,
  unreadCount,
} from "../service/notification.service.js";

const userId = (req: Request) => String(req.user!._id);

const run =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (e) {
      next(e);
    }
  };

export const registerNotificationDevice = run(async (req, res) => {
  const { token, platform, deviceName } = req.body ?? {};
  if (!isValidFcmToken(token))
    throw new BadRequestError("A valid FCM token is required");
  if (platform !== undefined && !["android", "ios", "web"].includes(platform))
    throw new BadRequestError("platform must be android, ios, or web");
  if (
    deviceName !== undefined &&
    (typeof deviceName !== "string" || deviceName.trim().length > 100)
  )
    throw new BadRequestError("deviceName must be 100 characters or fewer");
  const installationId = req.body?.installationId;
  if (
    installationId !== undefined &&
    (typeof installationId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(installationId))
  ) throw new BadRequestError("installationId must be 8 to 128 safe characters");
  await registerDevice(userId(req), token.trim(), platform, deviceName?.trim(), installationId);
  res.status(200).json({ success: true, message: "Device registered" });
});
export const unregisterNotificationDevice = run(async (req, res) => {
  const { token, installationId } = req.body ?? {};
  if (token !== undefined && !isValidFcmToken(token))
    throw new BadRequestError("A valid FCM token is required");
  if (
    installationId !== undefined &&
    (typeof installationId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(installationId))
  ) throw new BadRequestError("installationId must be 8 to 128 safe characters");
  if (token === undefined && installationId === undefined)
    throw new BadRequestError("token or installationId is required");
  await unregisterDevice(userId(req), token?.trim(), installationId);
  res.status(200).json({ success: true, message: "Device unregistered" });
});
export const getNotificationDevices = run(async (req, res) => {
  res.status(200).json({ success: true, data: await listDevices(userId(req)) });
});
export const sendDemoNotification = run(async (req, res) => {
  if (!serverConfig.DEMO_NOTIFICATIONS_ENABLED) {
    throw new NotFoundError("Demo notifications are disabled");
  }

  const body = req.body;
  if (
    body !== undefined &&
    (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).length > 0)
  ) {
    throw new BadRequestError("Demo notification does not accept a request body");
  }

  const suppliedKey = req.get("Idempotency-Key");
  if (suppliedKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(suppliedKey)) {
    throw new BadRequestError("Idempotency-Key must be 8 to 128 safe characters");
  }

  const result = await enqueueDemoNotification(
    userId(req),
    suppliedKey ?? randomUUID(),
  );
  res.status(result.created ? 202 : 200).json({
    success: true,
    message: result.created
      ? "Demo notification created and queued for delivery"
      : "This demo notification request was already processed",
    data: {
      notificationId: result.id,
      created: result.created,
      delivery: {
        socket: result.socket,
        push: result.push,
        pushMessage:
          result.push === "queued"
            ? "Push delivery is queued; this response does not confirm Firebase delivery"
            : "No registered FCM device token is available for this account",
      },
    },
  });
});
export const getNotifications = run(async (req, res) => {
  const page = Number(req.query.page ?? 1),
    limit = Number(req.query.limit ?? 20);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 || page > 10_000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1
  )
    throw new BadRequestError("Invalid pagination");
  const type = req.query.type;
  if (
    type !== undefined &&
    (typeof type !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(type))
  ) throw new BadRequestError("Invalid notification type");
  const cursor = req.query.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !Types.ObjectId.isValid(cursor)))
    throw new BadRequestError("Invalid notification cursor");
  res.status(200).json({
    success: true,
    data: await listNotifications(userId(req), page, Math.min(limit, 50), cursor, type),
  });
});
export const getUnreadNotificationCount = run(async (req, res) => {
  res
    .status(200)
    .json({ success: true, data: { count: await unreadCount(userId(req)) } });
});
export const markNotificationAsRead = run(async (req, res) => {
  if (!Types.ObjectId.isValid(req.params.id))
    throw new BadRequestError("Invalid notification ID");
  const notification = await markNotificationRead(userId(req), req.params.id);
  if (!notification) {
    res.status(404).json({ success: false, message: "Notification not found" });
    return;
  }
  res.status(200).json({ success: true, data: notification });
});
export const markAllNotificationsAsRead = run(async (req, res) => {
  res
    .status(200)
    .json({ success: true, data: await markAllNotificationsRead(userId(req)) });
});
