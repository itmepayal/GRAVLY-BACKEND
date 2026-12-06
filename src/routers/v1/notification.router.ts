import { Router } from "express";
import { authenticate } from "../../middlewares/authenticate.middleware.js";
import { notificationLimiter } from "../../middlewares/rateLimiter.middleware.js";
import { getNotificationDevices, getNotifications, getUnreadNotificationCount, markAllNotificationsAsRead, markNotificationAsRead, registerNotificationDevice, sendDemoNotification, unregisterNotificationDevice } from "../../controllers/notification.controller.js";
import { demoNotificationLimiter } from "../../middlewares/rateLimiter.middleware.js";
const router = Router();
router.use(authenticate, notificationLimiter);

/**
 * @openapi
 * /notifications/test:
 *   post:
 *     tags: [Notifications]
 *     operationId: sendDemoNotification
 *     summary: Create and queue a demo notification for the authenticated user
 *     description: Enabled automatically outside production. Production requires ENABLE_DEMO_NOTIFICATIONS=true. The notification is persisted and enqueued for the existing Socket.IO and FCM worker; queued does not mean delivered. No recipient can be supplied. Limited to 3 requests per user per minute in addition to the general notification limiter.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: header
 *         name: Idempotency-Key
 *         required: false
 *         description: Safe retry key. Reusing the key for the same authenticated user returns the existing notification.
 *         schema:
 *           type: string
 *           minLength: 8
 *           maxLength: 128
 *           pattern: '^[A-Za-z0-9._:-]+$'
 *         example: demo-1767268800000-abc123xyz
 *     requestBody:
 *       required: false
 *       description: The endpoint accepts no fields; omit the body or send an empty JSON object.
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             maxProperties: 0
 *           example: {}
 *     responses:
 *       '202':
 *         description: Notification created and queued.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/DemoNotificationResponse' }
 *       '200':
 *         description: Idempotent retry; the existing notification is returned by ID and is not duplicated.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/DemoNotificationResponse' }
 *       '400': { $ref: '#/components/responses/BadRequest' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '404': { $ref: '#/components/responses/NotFound' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.post("/test", demoNotificationLimiter, sendDemoNotification);

/**
 * @openapi
 * /notifications/register-device:
 *   post:
 *     tags: [Notifications]
 *     operationId: registerNotificationDevice
 *     summary: Register or rotate the authenticated user's FCM device token
 *     description: The token is never returned by device-list APIs. Expo push tokens are not accepted. An installationId identifies a stable installation and is optional.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/DeviceTokenRegistrationRequest' }
 *           example:
 *             token: fcm-registration-token-example-1234567890
 *             installationId: install_12345678
 *             platform: android
 *             deviceName: Pixel 8
 *     responses:
 *       '200':
 *         description: Device token registered.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/NotificationMessageResponse' }
 *             example: { success: true, message: Device registered }
 *       '400': { $ref: '#/components/responses/BadRequest' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.post("/register-device", registerNotificationDevice);

/**
 * @openapi
 * /notifications/unregister-device:
 *   delete:
 *     tags: [Notifications]
 *     operationId: unregisterNotificationDevice
 *     summary: Unregister the authenticated user's device token
 *     description: At least one of token or installationId is required. Any supplied identifier is scoped to the authenticated user; another user's device cannot be removed.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/DeviceTokenUnregistrationRequest' }
 *           examples:
 *             byInstallation:
 *               value: { installationId: install_12345678 }
 *             byToken:
 *               value: { token: fcm-registration-token-example-1234567890 }
 *     responses:
 *       '200':
 *         description: Device unregistered (also returned when no matching caller-owned device exists).
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/NotificationMessageResponse' }
 *             example: { success: true, message: Device unregistered }
 *       '400': { $ref: '#/components/responses/BadRequest' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.delete("/unregister-device", unregisterNotificationDevice);

/**
 * @openapi
 * /notifications/devices:
 *   get:
 *     tags: [Notifications]
 *     operationId: getNotificationDevices
 *     summary: List registered devices for the authenticated user
 *     description: Returns device metadata and only a masked token suffix. Legacy user tokens are represented with a legacy-N ID and null timestamps.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Registered device metadata; raw FCM tokens are not exposed.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/DeviceTokenListResponse' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.get("/devices", getNotificationDevices);

/**
 * @openapi
 * /notifications:
 *   get:
 *     tags: [Notifications]
 *     operationId: getNotifications
 *     summary: Get the authenticated user's notification history
 *     description: Items are sorted newest first. When cursor is supplied, it anchors the next page and takes precedence over page offset; the cursor must identify a notification owned by the caller.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, maximum: 10000, default: 1 }
 *         description: One-based page number used when cursor is omitted.
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
 *         description: Page size; values above 50 are capped to 50 by the server.
 *       - in: query
 *         name: cursor
 *         schema: { type: string, pattern: '^[a-fA-F0-9]{24}$' }
 *         description: MongoDB ObjectId cursor from the previous response's nextCursor.
 *       - in: query
 *         name: type
 *         schema: { type: string, minLength: 1, maxLength: 80, pattern: '^[a-zA-Z][a-zA-Z0-9._-]*$' }
 *         description: Exact notification type filter.
 *         example: order.ready
 *     responses:
 *       '200':
 *         description: Notification records and pagination metadata.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/NotificationHistoryResponse' }
 *       '400': { $ref: '#/components/responses/BadRequest' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.get("/", getNotifications);

/**
 * @openapi
 * /notifications/unread-count:
 *   get:
 *     tags: [Notifications]
 *     operationId: getUnreadNotificationCount
 *     summary: Get the authenticated user's unread notification count
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Unread notification count.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/NotificationUnreadCountResponse' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.get("/unread-count", getUnreadNotificationCount);

/**
 * @openapi
 * /notifications/read-all:
 *   patch:
 *     tags: [Notifications]
 *     operationId: markAllNotificationsAsRead
 *     summary: Mark all notifications read for the authenticated user
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: MongoDB update result.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/NotificationMarkAllReadResponse' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.patch("/read-all", markAllNotificationsAsRead);

/**
 * @openapi
 * /notifications/{id}/read:
 *   patch:
 *     tags: [Notifications]
 *     operationId: markNotificationAsRead
 *     summary: Mark one caller-owned notification as read
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, pattern: '^[a-fA-F0-9]{24}$' }
 *         description: Notification MongoDB ObjectId.
 *     responses:
 *       '200':
 *         description: Updated notification.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/NotificationMarkReadResponse' }
 *       '400': { $ref: '#/components/responses/BadRequest' }
 *       '401': { $ref: '#/components/responses/Unauthorized' }
 *       '403': { $ref: '#/components/responses/Forbidden' }
 *       '404': { $ref: '#/components/responses/NotFound' }
 *       '429': { $ref: '#/components/responses/TooManyRequests' }
 *       '500': { $ref: '#/components/responses/InternalServerError' }
 *       '503': { $ref: '#/components/responses/ServiceUnavailable' }
 */
router.patch("/:id/read", markNotificationAsRead);
export default router;
