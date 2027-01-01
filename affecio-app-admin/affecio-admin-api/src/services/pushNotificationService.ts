import type { Prisma, PushAudience } from "@prisma/client";
import { adminRefSelect, serializeAdminRef } from "../lib/adminPhotos";
import { prisma } from "../lib/prisma";
import { ensurePlatformEndpoint, isSnsConfigured, publishFcmV1 } from "../lib/snsPush";

const INBOX_CATEGORY = "admin_broadcast";
const INBOX_CHUNK = 500;

export type PushDeliveryStatus = "sent" | "failed" | "skipped" | "no_token" | "dry_run";
export type RecipientFilter = "all" | "viewed" | "not_viewed" | "failed" | "no_token";

type DeviceTarget = {
  id: string;
  userId: string;
  token: string;
  endpointArn: string | null;
  source: "pushToken" | "legacy";
};

type RecipientWrite = {
  userId: string;
  inboxId: string | null;
  deliveryStatus: PushDeliveryStatus;
  error: string | null;
};

async function resolveAudienceUserIds(audience: PushAudience): Promise<string[]> {
  const now = new Date();

  if (audience === "new_users") {
    const since = new Date(now);
    since.setDate(since.getDate() - 7);
    const users = await prisma.user.findMany({
      where: { createdAt: { gte: since } },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  if (audience === "active_users") {
    const since = new Date(now);
    since.setDate(since.getDate() - 30);
    const users = await prisma.user.findMany({
      where: { updatedAt: { gte: since } },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  const users = await prisma.user.findMany({ select: { id: true } });
  return users.map((u) => u.id);
}

async function loadPushTokensForUsers(userIds: string[]): Promise<DeviceTarget[]> {
  if (userIds.length === 0) return [];

  try {
    const tokens = await prisma.pushToken.findMany({
      where: { userId: { in: userIds } },
      select: { id: true, userId: true, token: true, endpointArn: true },
    });
    if (tokens.length > 0) {
      return tokens.map((t) => ({
        id: t.id,
        userId: t.userId,
        token: t.token,
        endpointArn: t.endpointArn,
        source: "pushToken" as const,
      }));
    }
  } catch {
    // Shared PushToken table may not exist yet; fall back to legacy rows.
  }

  const legacy = await prisma.pushDeviceToken.findMany({
    where: { userId: { in: userIds } },
    select: { id: true, userId: true, token: true },
  });
  return legacy.map((t) => ({
    id: t.id,
    userId: t.userId,
    token: t.token,
    endpointArn: null,
    source: "legacy" as const,
  }));
}

async function insertInboxNotifications(input: {
  userIds: string[];
  title: string;
  body: string;
  imageUrl?: string | null;
  campaignId: string;
}): Promise<Map<string, string>> {
  const inboxByUser = new Map<string, string>();
  if (input.userIds.length === 0) return inboxByUser;

  const data = {
    type: INBOX_CATEGORY,
    category: INBOX_CATEGORY,
    notificationId: input.campaignId,
    campaignId: input.campaignId,
    ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
  };

  for (let i = 0; i < input.userIds.length; i += INBOX_CHUNK) {
    const chunk = input.userIds.slice(i, i + INBOX_CHUNK);
    await prisma.userInboxNotification.createMany({
      data: chunk.map((userId) => ({
        userId,
        campaignId: input.campaignId,
        title: input.title,
        body: input.body,
        imageUrl: input.imageUrl ?? null,
        category: INBOX_CATEGORY,
        data,
      })),
    });

    const rows = await prisma.userInboxNotification.findMany({
      where: { campaignId: input.campaignId, userId: { in: chunk } },
      select: { id: true, userId: true },
    });
    for (const row of rows) {
      if (!inboxByUser.has(row.userId)) inboxByUser.set(row.userId, row.id);
    }
  }

  return inboxByUser;
}

async function sendViaSns(
  targets: DeviceTarget[],
  payload: { title: string; body: string; imageUrl?: string | null; notificationId: string },
) {
  let sent = 0;
  let failed = 0;
  const byUser = new Map<string, { sent: number; failed: number; error: string | null }>();

  for (const target of targets) {
    const current = byUser.get(target.userId) ?? { sent: 0, failed: 0, error: null };
    try {
      const endpointArn = await ensurePlatformEndpoint(target.token, target.endpointArn);
      if (target.source === "pushToken" && endpointArn !== target.endpointArn) {
        await prisma.pushToken.update({
          where: { id: target.id },
          data: { endpointArn },
        });
      }
      await publishFcmV1(endpointArn, payload);
      sent += 1;
      current.sent += 1;
    } catch (err) {
      failed += 1;
      current.failed += 1;
      current.error = err instanceof Error ? err.message : "SNS push failed";
      console.error("SNS push failed for a device token:", current.error);
    }
    byUser.set(target.userId, current);
  }

  return { sent, failed, byUser };
}

function tokensByUser(targets: DeviceTarget[]): Map<string, DeviceTarget[]> {
  const map = new Map<string, DeviceTarget[]>();
  for (const target of targets) {
    const list = map.get(target.userId) ?? [];
    list.push(target);
    map.set(target.userId, list);
  }
  return map;
}

function buildRecipientRows(input: {
  userIds: string[];
  inboxByUser: Map<string, string>;
  tokens: Map<string, DeviceTarget[]>;
  dryRun: boolean;
  snsByUser?: Map<string, { sent: number; failed: number; error: string | null }>;
}): RecipientWrite[] {
  return input.userIds.map((userId) => {
    const inboxId = input.inboxByUser.get(userId) ?? null;
    const userTokens = input.tokens.get(userId) ?? [];
    if (userTokens.length === 0) {
      return { userId, inboxId, deliveryStatus: "no_token", error: null };
    }
    if (input.dryRun) {
      return { userId, inboxId, deliveryStatus: "dry_run", error: null };
    }
    const result = input.snsByUser?.get(userId);
    if (!result || (result.sent === 0 && result.failed === 0)) {
      return { userId, inboxId, deliveryStatus: "skipped", error: "No delivery attempt recorded." };
    }
    if (result.sent > 0) {
      return { userId, inboxId, deliveryStatus: "sent", error: result.failed > 0 ? result.error : null };
    }
    return { userId, inboxId, deliveryStatus: "failed", error: result.error };
  });
}

async function writeCampaignRecipients(campaignId: string, rows: RecipientWrite[]) {
  if (rows.length === 0) return;

  for (let i = 0; i < rows.length; i += INBOX_CHUNK) {
    const chunk = rows.slice(i, i + INBOX_CHUNK);
    await prisma.pushCampaignRecipient.createMany({
      data: chunk.map((row) => ({
        campaignId,
        userId: row.userId,
        inboxId: row.inboxId,
        deliveryStatus: row.deliveryStatus,
        error: row.error,
      })),
      skipDuplicates: true,
    });
  }
}

async function syncRecipientReads(campaignId: string) {
  await prisma.$executeRaw`
    UPDATE "PushCampaignRecipient" AS r
    SET
      "readAt" = i."readAt",
      "lastAction" = COALESCE(r."lastAction", 'read'),
      "updatedAt" = CURRENT_TIMESTAMP
    FROM "UserInboxNotification" AS i
    WHERE r."campaignId" = ${campaignId}
      AND r."inboxId" = i."id"
      AND r."readAt" IS NULL
      AND i."readAt" IS NOT NULL
  `;
}

function viewedWhere(): Prisma.PushCampaignRecipientWhereInput {
  return {
    OR: [{ readAt: { not: null } }, { openedAt: { not: null } }],
  };
}

function recipientFilterWhere(
  campaignId: string,
  filter: RecipientFilter,
): Prisma.PushCampaignRecipientWhereInput {
  switch (filter) {
    case "viewed":
      return { campaignId, ...viewedWhere() };
    case "not_viewed":
      return { campaignId, readAt: null, openedAt: null };
    case "failed":
      return { campaignId, deliveryStatus: "failed" };
    case "no_token":
      return { campaignId, deliveryStatus: "no_token" };
    default:
      return { campaignId };
  }
}

async function serializeCampaign(campaign: {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  audience: PushAudience;
  status: string;
  sentCount: number;
  failedCount: number;
  targetCount: number;
  sentAt: Date | null;
  createdAt: Date;
  createdBy: { id: string; name: string; email: string; role: string; photoKey: string | null };
}) {
  return {
    id: campaign.id,
    title: campaign.title,
    body: campaign.body,
    imageUrl: campaign.imageUrl,
    audience: campaign.audience,
    status: campaign.status,
    sentCount: campaign.sentCount,
    failedCount: campaign.failedCount,
    targetCount: campaign.targetCount,
    sentAt: campaign.sentAt?.toISOString() ?? null,
    createdAt: campaign.createdAt.toISOString(),
    createdBy: (await serializeAdminRef(campaign.createdBy))!,
  };
}

export async function getPushStats() {
  const [pushTokenCount, legacyTokenCount, totalUsers, campaigns] = await Promise.all([
    prisma.pushToken.count().catch(() => 0),
    prisma.pushDeviceToken.count(),
    prisma.user.count(),
    prisma.pushCampaign.count(),
  ]);

  const totalTokens = pushTokenCount > 0 ? pushTokenCount : legacyTokenCount;

  let reachableUsers = 0;
  if (pushTokenCount > 0) {
    reachableUsers = await prisma.pushToken.groupBy({ by: ["userId"] }).then((g) => g.length);
  } else if (legacyTokenCount > 0) {
    reachableUsers = await prisma.pushDeviceToken.groupBy({ by: ["userId"] }).then((g) => g.length);
  }

  return {
    totalTokens,
    totalUsers,
    reachableUsers,
    campaignsSent: campaigns,
  };
}

export async function listPushCampaigns(page = 1, pageSize = 20) {
  const skip = (page - 1) * pageSize;
  const [data, total] = await Promise.all([
    prisma.pushCampaign.findMany({
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        createdBy: { select: adminRefSelect },
      },
    }),
    prisma.pushCampaign.count(),
  ]);

  return {
    data: await Promise.all(data.map((c) => serializeCampaign(c))),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

export async function createAndSendCampaign(input: {
  title: string;
  body: string;
  audience: PushAudience;
  createdById: string;
  imageUrl?: string | null;
}) {
  const userIds = await resolveAudienceUserIds(input.audience);
  const targets = await loadPushTokensForUsers(userIds);
  const targetCount = userIds.length;
  const snsReady = isSnsConfigured();
  const imageUrl = input.imageUrl?.trim() || null;

  const campaign = await prisma.pushCampaign.create({
    data: {
      title: input.title,
      body: input.body,
      imageUrl,
      audience: input.audience,
      targetCount,
      createdById: input.createdById,
      status: "draft",
    },
  });

  let inboxByUser = new Map<string, string>();
  try {
    inboxByUser = await insertInboxNotifications({
      userIds,
      title: input.title,
      body: input.body,
      imageUrl,
      campaignId: campaign.id,
    });
  } catch (err) {
    console.error(
      "Failed to insert inbox notifications:",
      err instanceof Error ? err.message : err,
    );
  }

  const tokens = tokensByUser(targets);

  const persistRecipients = async (
    dryRun: boolean,
    snsByUser?: Map<string, { sent: number; failed: number; error: string | null }>,
  ) => {
    try {
      await writeCampaignRecipients(
        campaign.id,
        buildRecipientRows({ userIds, inboxByUser, tokens, dryRun, snsByUser }),
      );
    } catch (err) {
      console.error(
        "Failed to write campaign recipients:",
        err instanceof Error ? err.message : err,
      );
    }
  };

  if (targets.length === 0) {
    await persistRecipients(!snsReady);
    const updated = await prisma.pushCampaign.update({
      where: { id: campaign.id },
      data: {
        status: "failed",
        sentCount: 0,
        failedCount: 0,
        sentAt: new Date(),
      },
      include: { createdBy: { select: adminRefSelect } },
    });

    return {
      campaign: updated,
      dryRun: !snsReady,
      message: "No device tokens registered for this audience.",
    };
  }

  if (!snsReady) {
    await persistRecipients(true);
    const updated = await prisma.pushCampaign.update({
      where: { id: campaign.id },
      data: {
        status: "sent",
        sentCount: targets.length,
        failedCount: 0,
        sentAt: new Date(),
      },
      include: { createdBy: { select: adminRefSelect } },
    });

    return {
      campaign: updated,
      dryRun: true,
      message: `Dry run — SNS is not configured. Would deliver to ${targets.length} device(s). Set AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and SNS_FCM_PLATFORM_ARN to send live.`,
    };
  }

  const { sent, failed, byUser } = await sendViaSns(targets, {
    title: input.title,
    body: input.body,
    imageUrl,
    notificationId: campaign.id,
  });

  await persistRecipients(false, byUser);

  let status: "sent" | "failed" | "partial" = "sent";
  if (sent === 0 && failed > 0) status = "failed";
  else if (failed > 0) status = "partial";

  const updated = await prisma.pushCampaign.update({
    where: { id: campaign.id },
    data: {
      status,
      sentCount: sent,
      failedCount: failed,
      sentAt: new Date(),
    },
    include: { createdBy: { select: adminRefSelect } },
  });

  return {
    campaign: updated,
    dryRun: false,
    message: `Delivered to ${sent} device(s) via AWS SNS.`,
  };
}

export async function getPushCampaign(id: string) {
  const campaign = await prisma.pushCampaign.findUnique({
    where: { id },
    include: { createdBy: { select: adminRefSelect } },
  });
  if (!campaign) return null;

  try {
    await syncRecipientReads(id);
  } catch (err) {
    console.error("Failed to sync recipient reads:", err instanceof Error ? err.message : err);
  }

  const [recipientCount, sent, failed, viewed, noToken] = await Promise.all([
    prisma.pushCampaignRecipient.count({ where: { campaignId: id } }),
    prisma.pushCampaignRecipient.count({
      where: { campaignId: id, deliveryStatus: { in: ["sent", "dry_run"] } },
    }),
    prisma.pushCampaignRecipient.count({ where: { campaignId: id, deliveryStatus: "failed" } }),
    prisma.pushCampaignRecipient.count({ where: { campaignId: id, ...viewedWhere() } }),
    prisma.pushCampaignRecipient.count({ where: { campaignId: id, deliveryStatus: "no_token" } }),
  ]);

  const targeted = recipientCount > 0 ? recipientCount : campaign.targetCount;
  const viewedCount = recipientCount > 0 ? viewed : 0;

  return {
    ...(await serializeCampaign(campaign)),
    counts: {
      targeted,
      sent: recipientCount > 0 ? sent : campaign.sentCount,
      failed: recipientCount > 0 ? failed : campaign.failedCount,
      viewed: viewedCount,
      notViewed: Math.max(0, targeted - viewedCount),
      noToken: recipientCount > 0 ? noToken : 0,
    },
  };
}

export async function listPushCampaignRecipients(
  campaignId: string,
  filter: RecipientFilter = "all",
  page = 1,
  pageSize = 20,
) {
  const campaign = await prisma.pushCampaign.findUnique({
    where: { id: campaignId },
    select: { id: true },
  });
  if (!campaign) return null;

  try {
    await syncRecipientReads(campaignId);
  } catch (err) {
    console.error("Failed to sync recipient reads:", err instanceof Error ? err.message : err);
  }

  const where = recipientFilterWhere(campaignId, filter);
  const skip = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    prisma.pushCampaignRecipient.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "asc" },
    }),
    prisma.pushCampaignRecipient.count({ where }),
  ]);

  const users = rows.length
    ? await prisma.user.findMany({
        where: { id: { in: rows.map((row) => row.userId) } },
        select: { id: true, name: true, email: true, phoneNumber: true },
      })
    : [];
  const userById = new Map(users.map((user) => [user.id, user]));

  return {
    data: rows.map((row) => {
      const user = userById.get(row.userId);
      return {
        id: row.id,
        userId: row.userId,
        name: user?.name ?? null,
        email: user?.email ?? null,
        phoneNumber: user?.phoneNumber ?? null,
        deliveryStatus: row.deliveryStatus,
        openedAt: row.openedAt?.toISOString() ?? null,
        readAt: row.readAt?.toISOString() ?? null,
        lastAction: row.lastAction,
        error: row.error,
      };
    }),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

export async function registerDeviceToken(input: {
  userId: string;
  token: string;
  platform: string;
}) {
  try {
    return await prisma.pushToken.upsert({
      where: { token: input.token },
      create: {
        userId: input.userId,
        token: input.token,
        platform: input.platform,
      },
      update: {
        userId: input.userId,
        platform: input.platform,
      },
    });
  } catch {
    return prisma.pushDeviceToken.upsert({
      where: { token: input.token },
      create: {
        userId: input.userId,
        token: input.token,
        platform: input.platform,
      },
      update: {
        userId: input.userId,
        platform: input.platform,
      },
    });
  }
}

export async function listTokensForUser(userId: string) {
  try {
    const tokens = await prisma.pushToken.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
    });
    if (tokens.length > 0) return tokens;
  } catch {
    // Fall through to legacy table.
  }

  return prisma.pushDeviceToken.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
  });
}
