import { resolveAdminApiBaseUrl } from "@/config/env";

export type LiveOverallStatus = "operational" | "degraded" | "outage";
export type LiveComponentStatus = "operational" | "degraded" | "outage";

export interface LiveStatusComponent {
  id: string;
  name: string;
  status: LiveComponentStatus;
  detail: string;
}

export interface LiveStatusSnapshot {
  overall: LiveOverallStatus;
  headline: string;
  subheadline: string;
  checkedAt: string;
  components: LiveStatusComponent[];
}

export async function getPublicLiveStatus(): Promise<LiveStatusSnapshot> {
  const response = await fetch(`${resolveAdminApiBaseUrl()}/status`, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("Failed to load live status.");
  }
  const body = (await response.json()) as { live?: LiveStatusSnapshot };
  if (!body.live) {
    throw new Error("Live status is unavailable.");
  }
  return body.live;
}
