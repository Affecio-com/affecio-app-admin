/** Public site URL for metadata, Open Graph, and canonical links (no trailing slash). */
export function getSiteUrl(): URL {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) {
    const normalized = explicit.replace(/\/$/, "");
    return new URL(`${normalized}/`);
  }

  const productionHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (productionHost) {
    const host = productionHost.replace(/^https?:\/\//, "");
    return new URL(`https://${host}/`);
  }

  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) {
    const host = vercel.replace(/^https?:\/\//, "");
    return new URL(`https://${host}/`);
  }

  return new URL("http://localhost:3000/");
}

export const siteConfig = {
  name: process.env.NEXT_PUBLIC_APP_NAME ?? "Affecio Admin",
  shortName: "Affecio",
  company: "Affecio",
  description:
    "Internal operations console for Affecio — manage members, trust & safety, support, and platform health for the mobile dating application.",
  locale: "en_US",
} as const;

export function formatDocumentTitle(pageTitle?: string | null): string {
  const { name } = siteConfig;
  if (!pageTitle || pageTitle === "Overview" || pageTitle === "Dashboard") {
    return name;
  }
  return `${pageTitle} | ${name}`;
}
