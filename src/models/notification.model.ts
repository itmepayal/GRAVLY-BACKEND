import { Schema, model, Document, Types } from "mongoose";

export interface INotification extends Document {
  recipientId: Types.ObjectId;
  type: string;
  title: string;
  body: string;
  data: Record<string, string>;
  eventKey?: string;
  isRead: boolean;
  deliveryQueued: boolean;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, required: true, maxlength: 80 },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 300 },
    data: { type: Map, of: String, default: {} },
    eventKey: { type: String, maxlength: 200 },
    isRead: { type: Boolean, default: false },
    deliveryQueued: { type: Boolean, default: false, select: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
notificationSchema.index({ recipientId: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1, _id: 1 });
notificationSchema.index(
  { recipientId: 1, eventKey: 1 },
  { unique: true, partialFilterExpression: { eventKey: { $type: "string" } } },
);
export const Notification = model<INotification>(
  "Notification",
  notificationSchema,
);
