import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import pg from "pg";

function requiresSsl(connectionString: string): boolean {
  if (process.env.DATABASE_SSL === "true") return true;
  if (process.env.DATABASE_SSL === "false") return false;
  return (
    connectionString.includes("railway.app") ||
    connectionString.includes("railway.internal") ||
    connectionString.includes("prisma.io") ||
    connectionString.includes("rds.amazonaws.com") ||
    connectionString.includes("sslmode=require") ||
    connectionString.includes("sslmode=verify-full")
  );
}

function stripSslQueryParams(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    url.searchParams.delete("sslmode");
    url.searchParams.delete("ssl");
    return url.toString();
  } catch {
    return connectionString
      .replace(/([?&])sslmode=[^&]*/g, "$1")
      .replace(/([?&])ssl=[^&]*/g, "$1")
      .replace(/[?&]$/, "")
      .replace(/\?&/, "?");
  }
}

function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error("DATABASE_URL must be set in affecio-admin-api/.env");
  }
  return url;
}

const connectionString = getDatabaseUrl();
const useSsl = requiresSsl(connectionString);
const pool = new pg.Pool({
  // pg v8 treats sslmode=require as verify-full, which rejects Lightsail's cert chain.
  connectionString: useSsl ? stripSslQueryParams(connectionString) : connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
});

const adapter = new PrismaPg(pool);

export const prisma = new PrismaClient({ adapter });
