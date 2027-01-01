"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ImagePlus, Send, Users, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { AdminUserCell } from "@/components/admin/AdminUserCell";
import { AffecioButton } from "@/components/affecio/AffecioButton";
import { AffecioCard } from "@/components/affecio/AffecioCard";
import { AffecioStatCard } from "@/components/affecio/AffecioStatCard";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/layout/PageHeader";
import { RoleGate } from "@/components/layout/RoleGate";
import { ContentPanel } from "@/components/shared/ContentPanel";
import { DataTable } from "@/components/shared/DataTable";
import { EmptyState } from "@/components/shared/EmptyState";
import { StatusPill } from "@/components/shared/StatusPill";
import { TableSkeleton } from "@/components/shared/LoadingSkeleton";
import { ApiErrorMessage } from "@/components/shared/ApiErrorMessage";
import { formatDateTime } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/api-error";
import {
  createPushCampaign,
  getPushCampaigns,
  getPushStats,
  uploadPushCampaignImage,
  type PushAudience,
} from "@/services/pushNotifications";

const ACCEPT_IMAGE = "image/jpeg,image/png,image/webp";
const MAX_IMAGE_BYTES = 1 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<{ contentType: string; dataBase64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not read file"));
        return;
      }
      const comma = result.indexOf(",");
      const dataBase64 = comma >= 0 ? result.slice(comma + 1) : result;
      resolve({ contentType: file.type, dataBase64 });
    };
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

const AUDIENCE_OPTIONS: { value: PushAudience; label: string; description: string }[] = [
  { value: "all", label: "All users", description: "Every registered app user" },
  { value: "new_users", label: "New users", description: "Signed up in the last 7 days" },
  { value: "active_users", label: "Active users", description: "Active in the last 30 days" },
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

export default function PushNotificationsPage() {
  return (
    <RoleGate allowedRoles={["super_admin", "admin", "marketing"]}>
      <PushNotificationsContent />
    </RoleGate>
  );
}

function PushNotificationsContent() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [form, setForm] = useState({
    title: "",
    body: "",
    audience: "all" as PushAudience,
  });

  function resetForm() {
    setForm({ title: "", body: "", audience: "all" });
    setImagePreview(null);
    setImageUrl(null);
    setUploadingImage(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const statsQuery = useQuery({
    queryKey: ["push", "stats"],
    queryFn: getPushStats,
  });

  const campaignsQuery = useQuery({
    queryKey: ["push", "campaigns"],
    queryFn: () => getPushCampaigns({ page: 1, pageSize: 20 }),
  });

  const sendMutation = useMutation({
    mutationFn: createPushCampaign,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["push"] });
      setDialogOpen(false);
      resetForm();
      setFormError("");
      setSuccessMessage(
        result.dryRun
          ? `${result.message} Target: ${result.campaign.targetCount} users.`
          : result.message,
      );
    },
    onError: (err) => {
      setFormError(getApiErrorMessage(err, "Failed to send campaign."));
    },
  });

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!form.title.trim() || !form.body.trim()) {
      setFormError("Title and message are required.");
      return;
    }
    sendMutation.mutate({
      ...form,
      ...(imageUrl ? { imageUrl } : {}),
    });
  }

  async function handleImagePick(file: File | undefined) {
    if (!file) return;
    setFormError("");
    if (!ACCEPT_IMAGE.split(",").includes(file.type)) {
      setFormError("Image must be JPEG, PNG, or WebP.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFormError("Image must be under 1 MB.");
      return;
    }

    const preview = URL.createObjectURL(file);
    setImagePreview(preview);
    setImageUrl(null);
    setUploadingImage(true);
    try {
      const payload = await readFileAsBase64(file);
      const uploaded = await uploadPushCampaignImage(payload);
      setImageUrl(uploaded.imageUrl);
    } catch (err) {
      setImagePreview(null);
      setImageUrl(null);
      setFormError(getApiErrorMessage(err, "Failed to upload image."));
    } finally {
      setUploadingImage(false);
    }
  }

  function clearImage() {
    setImagePreview(null);
    setImageUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  return (
    <div>
      <PageHeader
        title="Push notifications"
        description="Send marketing promotions, product updates, and announcements to app users."
        action={
          <AffecioButton onClick={() => setDialogOpen(true)}>
            <Send className="mr-2 h-4 w-4" />
            New campaign
          </AffecioButton>
        }
      />

      {successMessage ? (
        <div className="mb-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
          {successMessage}
        </div>
      ) : null}

      {statsQuery.data ? (
        <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <AffecioStatCard
            label="Total app users"
            value={statsQuery.data.totalUsers.toLocaleString()}
            icon={Users}
          />
          <AffecioStatCard
            label="Device tokens"
            value={statsQuery.data.totalTokens.toLocaleString()}
            icon={Bell}
            hint="Users with push enabled"
          />
          <AffecioStatCard
            label="Reachable users"
            value={statsQuery.data.reachableUsers.toLocaleString()}
            icon={Send}
          />
          <AffecioStatCard
            label="Campaigns sent"
            value={statsQuery.data.campaignsSent.toLocaleString()}
            icon={Bell}
          />
        </div>
      ) : null}

      <AffecioCard className="mb-6">
        <h2 className="text-lg font-semibold tracking-tight text-affecio-text">How it works</h2>
        <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-affecio-muted">
          <li>Compose a title and message, optionally add an image, then choose your audience segment.</li>
          <li>Notifications are delivered via AWS SNS to registered device tokens.</li>
          <li>
            Set <code className="text-affecio-text">AWS_REGION</code>,{" "}
            <code className="text-affecio-text">AWS_ACCESS_KEY_ID</code>,{" "}
            <code className="text-affecio-text">AWS_SECRET_ACCESS_KEY</code>, and{" "}
            <code className="text-affecio-text">SNS_FCM_PLATFORM_ARN</code> on the admin API to enable live delivery.
          </li>
          <li>If SNS env is missing, campaigns are recorded in dry-run mode for testing.</li>
        </ul>
      </AffecioCard>

      <ContentPanel tabs={["Campaign history"]} showToolbar={false} showPagination={false}>
        {campaignsQuery.isLoading ? (
          <div className="p-5">
            <TableSkeleton />
          </div>
        ) : campaignsQuery.isError ? (
          <div className="p-5">
            <ApiErrorMessage message="Failed to load campaigns." />
          </div>
        ) : !campaignsQuery.data?.data.length ? (
          <EmptyState
            title="No campaigns yet"
            description="Create your first push notification campaign to reach app users."
          />
        ) : (
          <DataTable
            data={campaignsQuery.data.data}
            columns={[
              {
                key: "title",
                header: "Title",
                cell: (c) => (
                  <div className="flex items-center gap-2">
                    {c.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.imageUrl} alt="" className="h-8 w-8 rounded object-cover" />
                    ) : null}
                    <span>{c.title}</span>
                  </div>
                ),
              },
              {
                key: "audience",
                header: "Audience",
                cell: (c) => <StatusPill label={c.audience.replace(/_/g, " ")} tone="muted" />,
              },
              {
                key: "status",
                header: "Status",
                cell: (c) => <StatusPill label={c.status} tone={campaignStatusTone(c.status)} />,
              },
              {
                key: "delivery",
                header: "Delivery",
                cell: (c) => `${c.sentCount} sent · ${c.failedCount} failed · ${c.targetCount} targeted`,
              },
              {
                key: "by",
                header: "Sent by",
                cell: (c) => <AdminUserCell admin={c.createdBy} />,
              },
              {
                key: "when",
                header: "Created",
                cell: (c) => formatDateTime(c.createdAt),
              },
              {
                key: "details",
                header: "",
                cell: (c) => (
                  <Link
                    href={`/users/push-notifications/${c.id}`}
                    className="text-sm font-medium text-affecio-text underline-offset-2 hover:underline"
                  >
                    Details
                  </Link>
                ),
              },
            ]}
          />
        )}
      </ContentPanel>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden border-affecio-border bg-affecio-surface sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New push campaign</DialogTitle>
            <DialogDescription>
              Send a promotional or update notification to app users.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSend} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
              <div>
                <label className="mb-1.5 block text-sm text-affecio-muted">Title</label>
                <Input
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="Summer promo — 50% off Premium"
                  maxLength={120}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm text-affecio-muted">Message</label>
                <textarea
                  value={form.body}
                  onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
                  placeholder="Tap to see what's new in Affecio this week…"
                  maxLength={500}
                  rows={4}
                  className="w-full rounded-md border border-affecio-border bg-affecio-input px-3 py-2 text-sm text-affecio-text placeholder:text-affecio-muted focus:outline-none focus:ring-1 focus:ring-white/20"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm text-affecio-muted">Image (optional)</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPT_IMAGE}
                  className="hidden"
                  onChange={(e) => void handleImagePick(e.target.files?.[0])}
                />
                {imagePreview ? (
                  <div className="relative overflow-hidden rounded-lg border border-affecio-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imagePreview} alt="Campaign preview" className="max-h-40 w-full object-cover" />
                    <button
                      type="button"
                      onClick={clearImage}
                      className="absolute right-2 top-2 rounded-full bg-black/70 p-1 text-white"
                      aria-label="Remove image"
                    >
                      <X className="h-4 w-4" />
                    </button>
                    {uploadingImage ? (
                      <p className="px-3 py-2 text-xs text-affecio-muted">Uploading image…</p>
                    ) : null}
                  </div>
                ) : (
                  <AffecioButton
                    type="button"
                    variant="secondary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus className="mr-2 h-4 w-4" />
                    Add image
                  </AffecioButton>
                )}
                <p className="mt-1.5 text-xs text-affecio-muted">JPEG, PNG, or WebP — max 1 MB.</p>
              </div>
              <div>
                <label className="mb-1.5 block text-sm text-affecio-muted">Audience</label>
                <div className="space-y-2">
                  {AUDIENCE_OPTIONS.map((opt) => (
                    <label
                      key={opt.value}
                      className="flex cursor-pointer items-start gap-3 rounded-lg border border-affecio-border p-3 transition-colors hover:bg-affecio-input"
                    >
                      <input
                        type="radio"
                        name="audience"
                        value={opt.value}
                        checked={form.audience === opt.value}
                        onChange={() => setForm((f) => ({ ...f, audience: opt.value }))}
                        className="mt-1"
                      />
                      <div>
                        <p className="text-sm font-medium text-affecio-text">{opt.label}</p>
                        <p className="text-xs text-affecio-muted">{opt.description}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
              {formError ? <ApiErrorMessage message={formError} /> : null}
            </div>
            <DialogFooter className="shrink-0 pt-4">
              <AffecioButton type="button" variant="secondary" onClick={() => setDialogOpen(false)}>
                Cancel
              </AffecioButton>
              <AffecioButton type="submit" disabled={sendMutation.isPending || uploadingImage || Boolean(imagePreview && !imageUrl)}>
                {sendMutation.isPending ? "Sending…" : "Send notification"}
              </AffecioButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
