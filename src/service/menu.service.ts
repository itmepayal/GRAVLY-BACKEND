import { Types } from "mongoose";

import { Cafe } from "../models/cafe.model.js";
import { MenuItem } from "../models/menuItem.model.js";
import {
  uploadImage,
  deleteFromCloudinary,
  type CloudinaryFile,
} from "../config/cloudinary.config.js";
import { logger } from "../config/logger.config.js";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../utils/errors/app.error.js";
import { invalidatePublicMenuCaches } from "./cafe.service.js";
import { emitCafeMenuUpdatedEvent } from "../socket/index.js";

/* =====================================================
   HELPERS
===================================================== */

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const toBool = (v: unknown, field: string): boolean => {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  throw new BadRequestError(`${field} must be true or false`);
};

const toNumber = (v: unknown, field: string): number => {
  if (typeof v !== "number" && typeof v !== "string") {
    throw new BadRequestError(`${field} must be a valid number`);
  }
  if (typeof v === "string" && !v.trim()) {
    throw new BadRequestError(`${field} must be a valid number`);
  }
  const n = Number(v);
  if (!Number.isFinite(n)) {
    throw new BadRequestError(`${field} must be a valid number`);
  }
  return n;
};

const assertObjectId = (id: string, label: string) => {
  if (!Types.ObjectId.isValid(id)) {
    throw new BadRequestError(`Invalid ${label}`);
  }
};

const ORDERABLE = {
  isAvailable: true,
  $or: [{ trackStock: false }, { stock: { $gt: 0 } }],
};

const getOwnerCafeId = async (ownerId: string): Promise<Types.ObjectId> => {
  assertObjectId(ownerId, "owner ID");

  const cafe = await Cafe.findOne({ owner: ownerId }).select(
    "_id approvalStatus isApproved isActive",
  );

  if (!cafe) throw new NotFoundError("You have not registered a cafe");

  if (
    cafe.approvalStatus !== "approved" ||
    !cafe.isApproved ||
    !cafe.isActive
  ) {
    throw new ConflictError("Your cafe must be approved to manage the menu");
  }

  return cafe._id as Types.ObjectId;
};

const duplicateGuard = (error: unknown): never => {
  if ((error as { code?: number })?.code === 11000) {
    throw new ConflictError("A menu item with this name already exists");
  }
  throw error;
};

const withStatus = <
  T extends { isAvailable: boolean; trackStock: boolean; stock: number },
>(
  item: T,
) => ({
  ...item,
  inStock: !item.trackStock || item.stock > 0,
  orderable: item.isAvailable && (!item.trackStock || item.stock > 0),
});

/* =====================================================
   OWNER: CREATE MENU ITEM
===================================================== */
export const createMenuItemService = async (
  ownerId: string,
  body: unknown,
  file?: CloudinaryFile,
) => {
  const cafeId = await getOwnerCafeId(ownerId);
  const b = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;

  const name = str(b.name);
  if (!name) throw new BadRequestError("Item name is required");
  if (name.length > 150) {
    throw new BadRequestError("Item name must not exceed 150 characters");
  }

  const description = str(b.description);
  if (description.length > 1000) {
    throw new BadRequestError("Description must not exceed 1000 characters");
  }

  const category = str(b.category) || "General";
  if (category.length > 100) {
    throw new BadRequestError("Category must not exceed 100 characters");
  }

  const price = toNumber(b.price, "price");
  if (price < 0) throw new BadRequestError("Price cannot be negative");

  const trackStock =
    b.trackStock === undefined ? false : toBool(b.trackStock, "trackStock");

  let stock = 0;
  if (b.stock !== undefined && b.stock !== "") {
    stock = toNumber(b.stock, "stock");
    if (!Number.isInteger(stock) || stock < 0) {
      throw new BadRequestError("Stock must be a non-negative integer");
    }
  }

  const image = file
    ? await uploadImage(file, `cafes/${ownerId}/menu`, false)
    : undefined;

  try {
    const item = await MenuItem.create({
      cafe: cafeId,
      name,
      description: description || undefined,
      price,
      category,
      isVeg: b.isVeg === undefined ? true : toBool(b.isVeg, "isVeg"),
      isAvailable:
        b.isAvailable === undefined
          ? true
          : toBool(b.isAvailable, "isAvailable"),
      trackStock,
      stock,
      ...(image && { image: { url: image.url, publicId: image.publicId } }),
    });

    await invalidatePublicMenuCaches(String(cafeId));
    emitCafeMenuUpdatedEvent({
      cafeId: String(cafeId),
      menuItemId: String(item._id),
      action: "created",
      isAvailable: item.isAvailable,
      stock: item.stock,
    });
    logger.info("Menu item created", {
      cafeId: String(cafeId),
      itemId: String(item._id),
      price: item.price,
      operation: "MENU_CREATE",
    });
    return withStatus(item.toObject());
  } catch (error) {
    if (image?.publicId) {
      await deleteFromCloudinary(image.publicId, "image", false).catch(
        (cleanupErr: unknown) => {
          logger.warn("Best-effort menu image rollback cleanup failed", {
            publicId: image.publicId,
            error:
              cleanupErr instanceof Error
                ? cleanupErr.message
                : String(cleanupErr),
          });
        },
      );
    }
    return duplicateGuard(error);
  }
};

/* =====================================================
   OWNER: LIST MY MENU
===================================================== */
export const listMyMenuService = async (
  ownerId: string,
  query: {
    category?: string;
    availability?: "available" | "unavailable" | "out_of_stock";
    search?: string;
  },
) => {
  const cafeId = await getOwnerCafeId(ownerId);

  const filter: Record<string, unknown> = { cafe: cafeId };

  if (query.category) filter.category = query.category;

  if (query.search) {
    const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.name = new RegExp(escaped, "i");
  }

  if (query.availability === "available") {
    Object.assign(filter, ORDERABLE);
  } else if (query.availability === "unavailable") {
    filter.isAvailable = false;
  } else if (query.availability === "out_of_stock") {
    filter.trackStock = true;
    filter.stock = 0;
  }

  const items = await MenuItem.find(filter)
    .sort({ category: 1, name: 1 })
    .limit(500)
    .lean();

  return items.map(withStatus);
};

/* =====================================================
   OWNER: UPDATE MENU ITEM (details)
===================================================== */
export const updateMenuItemService = async (
  ownerId: string,
  itemId: string,
  body: unknown,
  file?: CloudinaryFile,
) => {
  assertObjectId(itemId, "item ID");
  const cafeId = await getOwnerCafeId(ownerId);
  const b = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;

  const update: Record<string, unknown> = {};

  if (b.name !== undefined) {
    const name = str(b.name);
    if (!name) throw new BadRequestError("Item name cannot be empty");
    if (name.length > 150) {
      throw new BadRequestError("Item name must not exceed 150 characters");
    }
    update.name = name;
  }
  if (b.description !== undefined) {
    const description = str(b.description);
    if (description.length > 1000) {
      throw new BadRequestError("Description must not exceed 1000 characters");
    }
    update.description = description;
  }
  if (b.category !== undefined) {
    const category = str(b.category) || "General";
    if (category.length > 100) {
      throw new BadRequestError("Category must not exceed 100 characters");
    }
    update.category = category;
  }
  if (b.price !== undefined) {
    const price = toNumber(b.price, "price");
    if (price < 0) throw new BadRequestError("Price cannot be negative");
    update.price = price;
  }
  if (b.isVeg !== undefined) update.isVeg = toBool(b.isVeg, "isVeg");
  if (b.trackStock !== undefined) {
    update.trackStock = toBool(b.trackStock, "trackStock");
  }

  let uploadedImagePublicId: string | undefined;
  let existingOldImagePublicId: string | undefined;

  if (file) {
    const existingItem = await MenuItem.findOne({ _id: itemId, cafe: cafeId })
      .select("image.publicId")
      .lean();
    if (!existingItem) {
      throw new NotFoundError("Menu item not found");
    }
    existingOldImagePublicId = existingItem.image?.publicId;

    const img = await uploadImage(file, `cafes/${ownerId}/menu`, false);
    uploadedImagePublicId = img.publicId;
    update.image = { url: img.url, publicId: img.publicId };
  }

  if (Object.keys(update).length === 0) {
    throw new BadRequestError("No valid fields to update");
  }

  try {
    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, cafe: cafeId },
      { $set: update },
      { returnDocument: "after", runValidators: true },
    ).lean();

    if (!item) throw new NotFoundError("Menu item not found");

    if (
      uploadedImagePublicId &&
      existingOldImagePublicId &&
      existingOldImagePublicId !== uploadedImagePublicId
    ) {
      await deleteFromCloudinary(
        existingOldImagePublicId,
        "image",
        false,
      ).catch((cleanupErr: unknown) => {
        logger.warn("Best-effort old menu image cleanup failed", {
          publicId: existingOldImagePublicId,
          error:
            cleanupErr instanceof Error
              ? cleanupErr.message
              : String(cleanupErr),
        });
      });
    }

    await invalidatePublicMenuCaches(String(cafeId));
    emitCafeMenuUpdatedEvent({
      cafeId: String(cafeId),
      menuItemId: String(item._id),
      action: "updated",
      isAvailable: item.isAvailable,
      stock: item.stock,
    });
    logger.info("Menu item updated", {
      cafeId: String(cafeId),
      itemId: String(item._id),
      updatedFields: Object.keys(update),
      operation: "MENU_UPDATE",
    });
    return withStatus(item);
  } catch (error) {
    if (uploadedImagePublicId) {
      await deleteFromCloudinary(uploadedImagePublicId, "image", false).catch(
        (cleanupErr: unknown) => {
          logger.warn("Best-effort new menu image rollback cleanup failed", {
            publicId: uploadedImagePublicId,
            error:
              cleanupErr instanceof Error
                ? cleanupErr.message
                : String(cleanupErr),
          });
        },
      );
    }
    if (error instanceof NotFoundError) throw error;
    return duplicateGuard(error);
  }
};

/* =====================================================
   OWNER: TOGGLE AVAILABILITY 
===================================================== */
export const setMenuAvailabilityService = async (
  ownerId: string,
  itemId: string,
  isAvailable: boolean,
) => {
  assertObjectId(itemId, "item ID");
  const cafeId = await getOwnerCafeId(ownerId);

  const item = await MenuItem.findOneAndUpdate(
    { _id: itemId, cafe: cafeId },
    { $set: { isAvailable } },
    { returnDocument: "after" },
  ).lean();

  if (!item) throw new NotFoundError("Menu item not found");
  await invalidatePublicMenuCaches(String(cafeId));
  emitCafeMenuUpdatedEvent({
    cafeId: String(cafeId),
    menuItemId: itemId,
    action: "availability_toggled",
    isAvailable: item.isAvailable,
    stock: item.stock,
  });
  logger.info("Menu item availability updated", {
    cafeId: String(cafeId),
    itemId,
    isAvailable,
    operation: "MENU_AVAILABILITY",
  });
  return withStatus(item);
};

/* =====================================================
   OWNER: UPDATE STOCK
===================================================== */
export const updateMenuStockService = async (
  ownerId: string,
  itemId: string,
  body: unknown,
) => {
  assertObjectId(itemId, "item ID");
  const cafeId = await getOwnerCafeId(ownerId);
  const b = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;

  const hasStock = b.stock !== undefined;
  const hasAdjust = b.adjust !== undefined;

  if (hasStock === hasAdjust) {
    throw new BadRequestError("Provide either 'stock' or 'adjust'");
  }

  const query: Record<string, unknown> = { _id: itemId, cafe: cafeId };
  const update: Record<string, unknown> = {};
  const $set: Record<string, unknown> = {};

  if (b.trackStock !== undefined) {
    $set.trackStock = toBool(b.trackStock, "trackStock");
  }

  if (hasStock) {
    const stock = toNumber(b.stock, "stock");
    if (!Number.isInteger(stock) || stock < 0) {
      throw new BadRequestError("Stock must be a non-negative integer");
    }
    $set.stock = stock;
  } else {
    const adjust = toNumber(b.adjust, "adjust");
    if (!Number.isInteger(adjust) || adjust === 0) {
      throw new BadRequestError("Adjust must be a non-zero integer");
    }
    if (adjust < 0) query.stock = { $gte: -adjust };
    update.$inc = { stock: adjust };
  }

  if (Object.keys($set).length) update.$set = $set;

  const item = await MenuItem.findOneAndUpdate(query, update, {
    returnDocument: "after",
    runValidators: true,
  }).lean();

  if (!item) {
    const exists = await MenuItem.exists({ _id: itemId, cafe: cafeId });
    if (!exists) throw new NotFoundError("Menu item not found");
    throw new ConflictError("Not enough stock for this adjustment");
  }

  await invalidatePublicMenuCaches(String(cafeId));
  emitCafeMenuUpdatedEvent({
    cafeId: String(cafeId),
    menuItemId: itemId,
    action: "stock_updated",
    isAvailable: item.isAvailable,
    stock: item.stock,
  });
  logger.info("Menu item stock updated", {
    cafeId: String(cafeId),
    itemId,
    stock: item.stock,
    trackStock: item.trackStock,
    operation: "MENU_STOCK_UPDATE",
  });
  return withStatus(item);
};

/* =====================================================
   OWNER: DELETE MENU ITEM
===================================================== */
export const deleteMenuItemService = async (
  ownerId: string,
  itemId: string,
) => {
  assertObjectId(itemId, "item ID");
  const cafeId = await getOwnerCafeId(ownerId);

  const item = await MenuItem.findOneAndDelete({ _id: itemId, cafe: cafeId });
  if (!item) throw new NotFoundError("Menu item not found");

  if (item.image?.publicId) {
    await deleteFromCloudinary(item.image.publicId, "image", false).catch(
      (cleanupErr: unknown) => {
        logger.warn("Best-effort deleted menu image cleanup failed", {
          publicId: item.image?.publicId,
          error:
            cleanupErr instanceof Error
              ? cleanupErr.message
              : String(cleanupErr),
        });
      },
    );
  }

  await invalidatePublicMenuCaches(String(cafeId));
  emitCafeMenuUpdatedEvent({
    cafeId: String(cafeId),
    menuItemId: itemId,
    action: "deleted",
  });
  logger.info("Menu item deleted", {
    cafeId: String(cafeId),
    itemId,
    operation: "MENU_DELETE",
  });
  return { _id: item._id, name: item.name };
};

/* =====================================================
   OWNER: IN STOCK / OUT OF STOCK TOGGLE
===================================================== */
export const setMenuStockStatusService = async (
  ownerId: string,
  itemId: string,
  inStock: boolean,
  stock?: number,
) => {
  assertObjectId(itemId, "item ID");
  if (stock !== undefined) {
    if (!inStock) {
      throw new BadRequestError("stock can only be sent when inStock is true");
    }
    if (!Number.isInteger(stock) || stock < 1) {
      throw new BadRequestError("stock must be a positive integer");
    }
  }
  const cafeId = await getOwnerCafeId(ownerId);

  const current = await MenuItem.findOne({ _id: itemId, cafe: cafeId }).lean();
  if (!current) throw new NotFoundError("Menu item not found");

  const isOutNow = current.trackStock && current.stock === 0;

  let update: Record<string, unknown>;

  if (!inStock) {
    if (isOutNow) return withStatus(current);
    update = { $set: { trackStock: true, stock: 0 } };
  } else if (stock !== undefined) {
    update = { $set: { trackStock: true, stock } };
  } else if (isOutNow) {
    update = { $set: { trackStock: false } };
  } else {
    return withStatus(current);
  }

  const item = await MenuItem.findOneAndUpdate(
    { _id: itemId, cafe: cafeId },
    update,
    { returnDocument: "after", runValidators: true },
  ).lean();

  if (!item) throw new NotFoundError("Menu item not found");

  await invalidatePublicMenuCaches(String(cafeId));
  emitCafeMenuUpdatedEvent({
    cafeId: String(cafeId),
    menuItemId: itemId,
    action: "stock_updated",
    isAvailable: item.isAvailable,
    stock: item.stock,
  });
  logger.info("Menu item stock updated", {
    cafeId: String(cafeId),
    itemId,
    stock: item.stock,
    trackStock: item.trackStock,
    operation: "MENU_STOCK_UPDATE",
  });
  return withStatus(item);
};
