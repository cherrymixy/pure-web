"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/** Sends one page view per route change to /api/visit (admin page). Skips the admin page itself. */
export function VisitBeacon() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname.startsWith("/admin")) return;
    const ref = document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer : undefined;
    navigator.sendBeacon?.("/api/visit", new Blob([JSON.stringify({ path: pathname, ref })], { type: "application/json" }));
  }, [pathname]);
  return null;
}
