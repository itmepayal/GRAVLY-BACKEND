import { Schema, model, Document, Types } from "mongoose";

export type NotificationChannel = "socket" | "fcm";
export type NotificationDeliveryStatus =
  | "pending"
  | "processing"
  | "sent"
  | "partial"
  | "failed"
  | "skipped";

export interface INotificationOutbox extends Document {
  notificationId: Types.ObjectId;
  recipientId: Types.ObjectId;
  channel: NotificationChannel;
  status: NotificationDeliveryStatus;
  attempts: number;
  nextAttemptAt: Date;
  leaseUntil?: Date;
  leaseId?: string;
  sentTokenHashes: string[];
  failedTokenHashes: string[];
  lastErrorCode?: string;
  createdAt: Date;
  updatedAt: Date;
}

const notificationOutboxSchema = new Schema<INotificationOutbox>(
  {
    notificationId: {
      type: Schema.Types.ObjectId,
      ref: "Notification",
      required: true,
    },
    recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    channel: { type: String, enum: ["socket", "fcm"], required: true },
    status: {
      type: String,
      enum: ["pending", "processing", "sent", "partial", "failed", "skipped"],
      default: "pending",
      required: true,
    },
    attempts: { type: Number, default: 0, min: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    leaseUntil: { type: Date },
    leaseId: { type: String, select: false },
    sentTokenHashes: { type: [String], default: [] },
    failedTokenHashes: { type: [String], default: [] },
    lastErrorCode: { type: String, maxlength: 100 },
  },
  { timestamps: true },
);

notificationOutboxSchema.index(
  { notificationId: 1, channel: 1 },
  { unique: true },
);
notificationOutboxSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });
notificationOutboxSchema.index({ status: 1, leaseUntil: 1 });
export const NotificationOutbox = model<INotificationOutbox>(
  "NotificationOutbox",
  notificationOutboxSchema,
);
