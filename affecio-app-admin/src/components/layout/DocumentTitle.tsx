"use client";

import { useEffect } from "react";
import { formatDocumentTitle } from "@/lib/site";

/** Keeps the browser tab title in sync on client-rendered routes. */
export function DocumentTitle({ title }: { title?: string | null }) {
  useEffect(() => {
    document.title = formatDocumentTitle(title);
  }, [title]);

  return null;
}
