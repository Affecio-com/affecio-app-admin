"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { use, useState } from "react";
import { AffecioCard } from "@/components/affecio/AffecioCard";
import { AffecioStatCard } from "@/components/affecio/AffecioStatCard";
import { PageHeader } from "@/components/layout/PageHeader";
import { RoleGate } from "@/components/layout/RoleGate";
import { AppUserCell } from "@/components/users/AppUserCell";
import { ContentPanel } from "@/components/shared/ContentPanel";
import { DataTable } from "@/components/shared/DataTable";
import { EmptyState } from "@/components/shared/EmptyState";
import { StatusPill } from "@/components/shared/StatusPill";
import { TableSkeleton } from "@/components/shared/LoadingSkeleton";
import { ApiErrorMessage } from "@/components/shared/ApiErrorMessage";
import { formatDateTime } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/api-error";
import {
  getPushCampaign,
  getPushCampaignRecipients,
  type PushRecipientFilter,
} from "@/services/pushNotifications";
import { Bell, Eye, EyeOff, Send, Users } from "lucide-react";

const FILTERS: { id: PushRecipientFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "viewed", label: "Viewed" },
  { id: "not_viewed", label: "Not viewed" },
  { id: "failed", label: "Failed" },
  { id: "no_token", label: "No token" },
];

function campaignStatusTone(status: string) {
  switch (status) {
    case "sent":
      return "success" as const;
    case "partial":
      return "warning" as const;
    case "failed":
      return "danger" as const;
    default:
      return "muted" as const;
  }
}

function deliveryTone(status: string) {
  switch (status) {
    case "sent":
    case "dry_run":
      return "success" as const;
    case "failed":
      return "danger" as const;
    case "no_token":
    case "skipped":
      return "warning" as const;
    default:
      return "muted" as const;
  }
}

export default function PushCampaignDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RoleGate allowedRoles={["super_admin", "admin", "marketing"]}>
      <PushCampaignDetailContent id={id} />
    </RoleGate>
  );
}

function PushCampaignDetailContent({ id }: { id: string }) {
  const [filter, setFilter] = useState<PushRecipientFilter>("all");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const campaignQuery = useQuery({
    queryKey: ["push", "campaign", id],
    queryFn: () => getPushCampaign(id),
  });

  const recipientsQuery = useQuery({
    queryKey: ["push", "campaign", id, "recipients", filter, page],
    queryFn: () => getPushCampaignRecipients(id, { filter, page, pageSize }),
  });

  const campaign = campaignQuery.data;

  return (
    <div>
      <PageHeader
        title={campaign?.title ?? "Campaign detail"}
        description="Delivery and inbox view tracking for this push campaign."
        action={
          <Link
            href="/users/push-notifications"
            className="text-sm text-affecio-muted hover:text-affecio-text"
          >
            ← Push notifications
          </Link>
        }
      />

      {campaignQuery.isLoading ? (
        <AffecioCard>
          <TableSkeleton />
        </AffecioCard>
      ) : campaignQuery.isError ? (
        <ApiErrorMessage message={getApiErrorMessage(campaignQuery.error, "Failed to load campaign.")} />
      ) : campaign ? (
        <div className="space-y-6">
          <AffecioCard>
            <div className="flex flex-col gap-4 md:flex-row md:items-start">
              {campaign.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={campaign.imageUrl}
                  alt=""
                  className="h-24 w-24 rounded-lg object-cover"
                />
              ) : null}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill label={campaign.status} tone={campaignStatusTone(campaign.status)} />
                  <StatusPill label={campaign.audience.replace(/_/g, " ")} tone="muted" />
                </div>
                <p className="text-sm leading-relaxed text-affecio-text">{campaign.body}</p>
                <p className="text-xs text-affecio-muted">
                  {campaign.sentAt ? `Sent ${formatDateTime(campaign.sentAt)}` : "Not sent yet"}
                  {" · "}
                  Created {formatDateTime(campaign.createdAt)}
                </p>
              </div>
            </div>
          </AffecioCard>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <AffecioStatCard label="Targeted" value={campaign.counts.targeted.toLocaleString()} icon={Users} />
            <AffecioStatCard label="Sent" value={campaign.counts.sent.toLocaleString()} icon={Send} />
            <AffecioStatCard label="Failed" value={campaign.counts.failed.toLocaleString()} icon={Bell} />
            <AffecioStatCard label="Viewed" value={campaign.counts.viewed.toLocaleString()} icon={Eye} />
            <AffecioStatCard label="Not viewed" value={campaign.counts.notViewed.toLocaleString()} icon={EyeOff} />
            <AffecioStatCard label="No token" value={campaign.counts.noToken.toLocaleString()} icon={Bell} />
          </div>

          <ContentPanel
            tabs={FILTERS.map((item) => item.label)}
            activeTab={FILTERS.find((item) => item.id === filter)?.label ?? "All"}
            onTabChange={(tab) => {
              const next = FILTERS.find((item) => item.label === tab)?.id ?? "all";
              setFilter(next);
              setPage(1);
            }}
            showToolbar={false}
            total={recipientsQuery.data?.total ?? 0}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
          >
            {recipientsQuery.isLoading ? (
              <div className="p-5">
                <TableSkeleton />
              </div>
            ) : recipientsQuery.isError ? (
              <div className="p-5">
                <ApiErrorMessage
                  message={getApiErrorMessage(recipientsQuery.error, "Failed to load recipients.")}
                />
              </div>
            ) : !recipientsQuery.data?.data.length ? (
              <EmptyState
                title="No recipients"
                description={
                  filter === "all"
                    ? "Recipient tracking is recorded for campaigns sent after this feature shipped."
                    : "No recipients match this filter."
                }
              />
            ) : (
              <DataTable
                data={recipientsQuery.data.data}
                columns={[
                  {
                    key: "user",
                    header: "User",
                    cell: (row) => (
                      <AppUserCell
                        user={{
                          id: row.userId,
                          name: row.name ?? "Unknown user",
                          email: row.email,
                          phoneNumber: row.phoneNumber,
                        }}
                      />
                    ),
                  },
                  {
                    key: "contact",
                    header: "Email / phone",
                    cell: (row) => (
                      <div>
                        <div className="text-sm">{row.email ?? "—"}</div>
                        <div className="text-xs text-affecio-muted">{row.phoneNumber ?? "—"}</div>
                      </div>
                    ),
                  },
                  {
                    key: "delivery",
                    header: "Delivery",
                    cell: (row) => (
                      <StatusPill label={row.deliveryStatus} tone={deliveryTone(row.deliveryStatus)} />
                    ),
                  },
                  {
                    key: "opened",
                    header: "Opened",
                    cell: (row) => (row.openedAt ? formatDateTime(row.openedAt) : "—"),
                  },
                  {
                    key: "read",
                    header: "Read",
                    cell: (row) => (row.readAt ? formatDateTime(row.readAt) : "—"),
                  },
                  {
                    key: "action",
                    header: "Last action",
                    cell: (row) => row.lastAction ?? "—",
                  },
                ]}
              />
            )}
          </ContentPanel>
        </div>
      ) : null}
    </div>
  );
}
