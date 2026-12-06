import { Schema, model, Document, Types } from "mongoose";

export interface IDeviceToken extends Document {
  userId: Types.ObjectId;
  token: string;
  installationId?: string;
  platform?: "android" | "ios" | "web";
  deviceName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const deviceTokenSchema = new Schema<IDeviceToken>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  token: { type: String, required: true, select: false },
  installationId: { type: String, trim: true, maxlength: 128 },
  platform: { type: String, enum: ["android", "ios", "web"] },
  deviceName: { type: String, trim: true, maxlength: 100 },
}, { timestamps: true });

deviceTokenSchema.index({ token: 1 }, { unique: true });
deviceTokenSchema.index({ installationId: 1 }, { unique: true, partialFilterExpression: { installationId: { $type: "string" } } });
deviceTokenSchema.index({ userId: 1, createdAt: -1 });
export const DeviceToken = model<IDeviceToken>("DeviceToken", deviceTokenSchema);
