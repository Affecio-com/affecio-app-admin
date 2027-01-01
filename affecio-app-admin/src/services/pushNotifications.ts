import { adminV1Client } from "@/config/api";
import type { PaginatedResponse } from "@/types/api";

export type PushAudience = "all" | "new_users" | "active_users";
export type PushCampaignStatus = "draft" | "sent" | "failed" | "partial";

export interface PushCampaign {
  id: string;
  title: string;
  body: string;
  imageUrl?: string | null;
  audience: PushAudience;
  status: PushCampaignStatus;
  sentCount: number;
  failedCount: number;
  targetCount: number;
  sentAt: string | null;
  createdAt: string;
  createdBy: { id: string; name: string; email: string };
}

export interface PushStats {
  totalTokens: number;
  totalUsers: number;
  reachableUsers: number;
  campaignsSent: number;
}

export interface CreatePushCampaignInput {
  title: string;
  body: string;
  audience: PushAudience;
  imageUrl?: string;
}

export type PushDeliveryStatus = "sent" | "failed" | "skipped" | "no_token" | "dry_run";
export type PushRecipientFilter = "all" | "viewed" | "not_viewed" | "failed" | "no_token";

export interface PushCampaignCounts {
  targeted: number;
  sent: number;
  failed: number;
  viewed: number;
  notViewed: number;
  noToken: number;
}

export interface PushCampaignDetail extends PushCampaign {
  counts: PushCampaignCounts;
}

export interface PushCampaignRecipient {
  id: string;
  userId: string;
  name: string | null;
  email: string | null;
  phoneNumber: string | null;
  deliveryStatus: PushDeliveryStatus;
  openedAt: string | null;
  readAt: string | null;
  lastAction: string | null;
  error: string | null;
}

export async function getPushStats(): Promise<PushStats> {
  const { data } = await adminV1Client.get<{ data: PushStats }>("/push/stats");
  return data.data;
}

export async function getPushCampaigns(params?: {
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResponse<PushCampaign>> {
  const { data } = await adminV1Client.get<PaginatedResponse<PushCampaign>>("/push/campaigns", {
    params,
  });
  return data;
}

export async function createPushCampaign(
  input: CreatePushCampaignInput,
): Promise<{ campaign: PushCampaign; message: string; dryRun: boolean }> {
  const { data } = await adminV1Client.post<{
    data: PushCampaign;
    message: string;
    dryRun: boolean;
  }>("/push/campaigns", input);
  return { campaign: data.data, message: data.message, dryRun: data.dryRun };
}

export async function uploadPushCampaignImage(input: {
  contentType: string;
  dataBase64: string;
}): Promise<{ imageUrl: string }> {
  const { data } = await adminV1Client.post<{ data: { imageUrl: string } }>("/push/image", input);
  return data.data;
}

export async function getPushCampaign(id: string): Promise<PushCampaignDetail> {
  const { data } = await adminV1Client.get<{ data: PushCampaignDetail }>(`/push/campaigns/${id}`);
  return data.data;
}

export async function getPushCampaignRecipients(
  id: string,
  params?: {
    filter?: PushRecipientFilter;
    page?: number;
    pageSize?: number;
  },
): Promise<PaginatedResponse<PushCampaignRecipient>> {
  const { data } = await adminV1Client.get<PaginatedResponse<PushCampaignRecipient>>(
    `/push/campaigns/${id}/recipients`,
    { params },
  );
  return data;
}
