import { Router } from "express";
import express from "express";
import multer from "multer";
import { z } from "zod";
import * as pushService from "../services/pushNotificationService";
import { requireAdminAuth } from "../middleware/requireAdminAuth";
import { requireRole } from "../middleware/requireRole";
import { auditAction } from "../middleware/auditAction";
import { getRouteParam } from "../lib/params";
import { getPublicObjectUrl, isR2Configured, putObjectBuffer } from "../lib/r2";

const router = Router();

const pushRoles = ["super_admin", "admin", "marketing"] as const;

router.use(requireAdminAuth, requireRole(...pushRoles));

const MAX_IMAGE_BYTES = 1 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const createCampaignSchema = z.object({
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(500),
  audience: z.enum(["all", "new_users", "active_users"]),
  imageUrl: z.string().url().optional(),
});

const registerTokenSchema = z.object({
  userId: z.string().min(1),
  token: z.string().min(1),
  platform: z.enum(["ios", "android", "web"]),
});

const uploadImageJsonSchema = z.object({
  contentType: z.enum(ALLOWED_IMAGE_TYPES),
  dataBase64: z.string().min(32).max(1_500_000),
});

const imageJsonParser = express.json({ limit: "2mb" });
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
});

function extensionForContentType(contentType: string): string {
  switch (contentType) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
}

function sniffImageContentType(buffer: Buffer): (typeof ALLOWED_IMAGE_TYPES)[number] | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function decodeBase64Image(raw: string): Buffer {
  const comma = raw.indexOf(",");
  const data = raw.startsWith("data:") && comma >= 0 ? raw.slice(comma + 1) : raw;
  return Buffer.from(data, "base64");
}

router.get("/stats", async (_req, res) => {
  const stats = await pushService.getPushStats();
  res.json({ data: stats });
});

router.get("/campaigns", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 20));
  const result = await pushService.listPushCampaigns(page, pageSize);
  res.json(result);
});

router.get("/campaigns/:id/recipients", async (req, res) => {
  const id = getRouteParam(req.params.id);
  const filterRaw = String(req.query.filter ?? "all");
  const allowed = ["all", "viewed", "not_viewed", "failed", "no_token"] as const;
  const filter = (allowed as readonly string[]).includes(filterRaw)
    ? (filterRaw as (typeof allowed)[number])
    : "all";
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 20));
  const result = await pushService.listPushCampaignRecipients(id, filter, page, pageSize);
  if (!result) {
    res.status(404).json({ message: "Campaign not found" });
    return;
  }
  res.json(result);
});

router.get("/campaigns/:id", async (req, res) => {
  const id = getRouteParam(req.params.id);
  const campaign = await pushService.getPushCampaign(id);
  if (!campaign) {
    res.status(404).json({ message: "Campaign not found" });
    return;
  }
  res.json({ data: campaign });
});

router.post(
  "/image",
  (req, res, next) => {
    const contentType = req.headers["content-type"] ?? "";
    if (contentType.includes("multipart/form-data")) {
      imageUpload.single("image")(req, res, next);
      return;
    }
    imageJsonParser(req, res, next);
  },
  auditAction("push.image.upload", "push_campaign", () => "image"),
  async (req, res) => {
    if (!isR2Configured()) {
      res.status(503).json({
        message: "Image storage is not configured. Set R2_* variables on the admin API.",
      });
      return;
    }

    let buffer: Buffer | null = null;
    let declaredType: string | undefined;

    const uploadedFile = (
      req as typeof req & { file?: { buffer: Buffer; mimetype: string } }
    ).file;
    if (uploadedFile) {
      buffer = uploadedFile.buffer;
      declaredType = uploadedFile.mimetype;
    } else {
      const parsed = uploadImageJsonSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ message: "Invalid image payload. Send multipart image or JSON base64." });
        return;
      }
      declaredType = parsed.data.contentType;
      try {
        buffer = decodeBase64Image(parsed.data.dataBase64);
      } catch {
        res.status(400).json({ message: "Invalid image data" });
        return;
      }
    }

    if (!buffer || buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      res.status(400).json({ message: "Image must be a JPEG, PNG, or WebP under 1 MB" });
      return;
    }

    const sniffed = sniffImageContentType(buffer);
    if (!sniffed || (declaredType && declaredType !== sniffed && declaredType !== "application/octet-stream")) {
      res.status(400).json({ message: "File must be a valid JPEG, PNG, or WebP image" });
      return;
    }

    const adminId = req.admin!.id;
    const ext = extensionForContentType(sniffed);
    const objectKey = `push-campaigns/${adminId}/${Date.now()}.${ext}`;

    try {
      await putObjectBuffer(objectKey, buffer, sniffed);
      const imageUrl = await getPublicObjectUrl(objectKey);
      res.status(201).json({ data: { imageUrl, objectKey } });
    } catch (err) {
      console.error("push image upload failed:", err instanceof Error ? err.message : err);
      res.status(500).json({ message: "Failed to upload image" });
    }
  },
);

router.post(
  "/campaigns",
  auditAction("push.send", "push_campaign", (req) => req.body.title ?? "campaign"),
  async (req, res) => {
    const parsed = createCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid campaign payload" });
      return;
    }

    const result = await pushService.createAndSendCampaign({
      ...parsed.data,
      createdById: req.admin!.id,
    });

    const { serializeAdminRef } = await import("../lib/adminPhotos");

    res.status(201).json({
      data: {
        id: result.campaign.id,
        title: result.campaign.title,
        body: result.campaign.body,
        imageUrl: result.campaign.imageUrl,
        audience: result.campaign.audience,
        status: result.campaign.status,
        sentCount: result.campaign.sentCount,
        failedCount: result.campaign.failedCount,
        targetCount: result.campaign.targetCount,
        sentAt: result.campaign.sentAt?.toISOString() ?? null,
        createdAt: result.campaign.createdAt.toISOString(),
        createdBy: await serializeAdminRef(result.campaign.createdBy),
      },
      message: result.message,
      dryRun: result.dryRun,
    });
  },
);

router.post("/tokens", async (req, res) => {
  const parsed = registerTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Invalid token payload" });
    return;
  }

  const token = await pushService.registerDeviceToken(parsed.data);
  res.status(201).json({ data: token });
});

router.get("/tokens/:userId", async (req, res) => {
  const userId = getRouteParam(req.params.userId);
  const tokens = await pushService.listTokensForUser(userId);
  res.json({ data: tokens });
});

export default router;
