import type { PushAudience } from "@prisma/client";
import { adminRefSelect, serializeAdminRef } from "../lib/adminPhotos";
import { prisma } from "../lib/prisma";
import { ensurePlatformEndpoint, isSnsConfigured, publishFcmV1 } from "../lib/snsPush";

const INBOX_CATEGORY = "admin_broadcast";
const INBOX_CHUNK = 500;

type DeviceTarget = {
  id: string;
  token: string;
  endpointArn: string | null;
  source: "pushToken" | "legacy";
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
      select: { id: true, token: true, endpointArn: true },
    });
    if (tokens.length > 0) {
      return tokens.map((t) => ({
        id: t.id,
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
    select: { id: true, token: true },
  });
  return legacy.map((t) => ({
    id: t.id,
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
}) {
  if (input.userIds.length === 0) return;

  const data = {
    type: INBOX_CATEGORY,
    category: INBOX_CATEGORY,
    notificationId: input.campaignId,
    ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
  };

  for (let i = 0; i < input.userIds.length; i += INBOX_CHUNK) {
    const chunk = input.userIds.slice(i, i + INBOX_CHUNK);
    await prisma.userInboxNotification.createMany({
      data: chunk.map((userId) => ({
        userId,
        title: input.title,
        body: input.body,
        imageUrl: input.imageUrl ?? null,
        category: INBOX_CATEGORY,
        data,
      })),
    });
  }
}

async function sendViaSns(
  targets: DeviceTarget[],
  payload: { title: string; body: string; imageUrl?: string | null; notificationId: string },
) {
  let sent = 0;
  let failed = 0;

  for (const target of targets) {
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
    } catch (err) {
      failed += 1;
      console.error("SNS push failed for a device token:", err instanceof Error ? err.message : err);
    }
  }

  return { sent, failed };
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

  try {
    await insertInboxNotifications({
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

  if (targets.length === 0) {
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

  const { sent, failed } = await sendViaSns(targets, {
    title: input.title,
    body: input.body,
    imageUrl,
    notificationId: campaign.id,
  });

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
