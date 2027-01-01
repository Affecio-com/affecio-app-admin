"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AffecioCard } from "@/components/affecio/AffecioCard";
import { StatusPill } from "@/components/shared/StatusPill";
import { ApiErrorMessage } from "@/components/shared/ApiErrorMessage";
import { TableSkeleton } from "@/components/shared/LoadingSkeleton";
import { formatDateTime } from "@/lib/format";
import { getPublicLiveStatus, type LiveComponentStatus, type LiveOverallStatus } from "@/services/publicStatus";

function overallTone(status: LiveOverallStatus) {
  switch (status) {
    case "operational":
      return "success" as const;
    case "degraded":
      return "warning" as const;
    default:
      return "danger" as const;
  }
}

function componentTone(status: LiveComponentStatus) {
  return overallTone(status);
}

function overallLabel(status: LiveOverallStatus) {
  switch (status) {
    case "operational":
      return "Operational";
    case "degraded":
      return "Degraded";
    default:
      return "Outage";
  }
}

export default function PublicStatusPage() {
  const { data, isLoading, isError, dataUpdatedAt } = useQuery({
    queryKey: ["public-live-status"],
    queryFn: getPublicLiveStatus,
    refetchInterval: 20_000,
  });

  return (
    <div className="min-h-screen bg-affecio-bg px-6 py-10">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-affecio-muted">Affecio</p>
            <h1 className="mt-1 text-[28px] font-semibold tracking-tight text-affecio-text">
              System status
            </h1>
            <p className="mt-1.5 text-sm text-affecio-muted">
              Live health for the admin API and supporting services. This page does not require sign-in.
            </p>
          </div>
          <Link href="/login" className="text-sm text-affecio-muted hover:text-affecio-text">
            Admin sign in
          </Link>
        </div>

        {isLoading && !data ? (
          <AffecioCard>
            <TableSkeleton />
          </AffecioCard>
        ) : isError ? (
          <ApiErrorMessage message="Could not load live status. Try again in a moment." />
        ) : data ? (
          <div className="space-y-6">
            <AffecioCard>
              <div className="flex flex-wrap items-center gap-3">
                <StatusPill label={overallLabel(data.overall)} tone={overallTone(data.overall)} />
                <h2 className="text-xl font-semibold tracking-tight text-affecio-text">{data.headline}</h2>
              </div>
              <p className="mt-2 text-sm text-affecio-muted">{data.subheadline}</p>
            </AffecioCard>

            <AffecioCard padding="none" className="overflow-hidden">
              <ul>
                {data.components.map((component) => (
                  <li
                    key={component.id}
                    className="flex items-center justify-between gap-4 border-b border-affecio-border px-5 py-4 last:border-0"
                  >
                    <div>
                      <p className="text-sm font-medium text-affecio-text">{component.name}</p>
                      <p className="text-xs text-affecio-muted">{component.detail}</p>
                    </div>
                    <StatusPill label={component.status} tone={componentTone(component.status)} />
                  </li>
                ))}
              </ul>
            </AffecioCard>

            <p className="text-center text-xs text-affecio-muted">
              Last checked {formatDateTime(dataUpdatedAt ? new Date(dataUpdatedAt) : data.checkedAt)}
              {" · "}
              Refreshes automatically
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
