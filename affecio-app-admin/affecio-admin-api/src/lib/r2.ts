import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

function r2Endpoint(): string | undefined {
  const explicit = process.env.R2_ENDPOINT?.trim();
  if (explicit) return explicit;
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  if (accountId) return `https://${accountId}.r2.cloudflarestorage.com`;
  return undefined;
}

function r2PublicBase(): string | undefined {
  const base = (process.env.R2_PUBLIC_URL ?? process.env.R2_PUBLIC_BASE_URL)?.trim().replace(/\/$/, "");
  return base || undefined;
}

const r2Client = new S3Client({
  region: "auto",
  endpoint: r2Endpoint(),
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  },
});

const BUCKET = process.env.R2_BUCKET ?? "";

export function isR2Configured(): boolean {
  return Boolean(
    r2Endpoint() &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      BUCKET,
  );
}

export async function putObjectBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
  if (!isR2Configured()) {
    throw new Error("R2_NOT_CONFIGURED");
  }
  await r2Client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function deleteObject(key: string): Promise<void> {
  if (!isR2Configured() || !key) return;
  await r2Client.send(
    new DeleteObjectCommand({
      Bucket: BUCKET,
      Key: key,
    }),
  );
}

export async function getPresignedMediaUrl(key: string, expiresIn = 900): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET,
    Key: key,
  });
  return getSignedUrl(r2Client, command, { expiresIn });
}

/** Durable public URL when R2_PUBLIC_URL or R2_PUBLIC_BASE_URL is set; otherwise a long-lived presigned GET. */
export async function getPublicObjectUrl(key: string): Promise<string> {
  const base = r2PublicBase();
  if (base) {
    const encodedKey = key
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    return `${base}/${encodedKey}`;
  }
  return getPresignedMediaUrl(key, 60 * 60 * 24 * 7);
}

export { r2Client };
