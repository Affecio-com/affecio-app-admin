import type { MetadataRoute } from "next";

/** Internal admin console — do not index in search engines. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: "/",
    },
  };
}
