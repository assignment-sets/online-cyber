"use client";

import { useEffect, useRef, useState } from "react";
import { STAFF_HEARTBEAT_INTERVAL_MS } from "@/lib/presence/constants";

export { STAFF_HEARTBEAT_INTERVAL_MS };

export const STAFF_PRESENCE_STORAGE_KEY = "onlinecyber_admin_client_id";

function generateClientId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function getOrCreateClientId(): string {
  try {
    const existing = window.sessionStorage.getItem(STAFF_PRESENCE_STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing;
    }
    const created = generateClientId();
    window.sessionStorage.setItem(STAFF_PRESENCE_STORAGE_KEY, created);
    return created;
  } catch {
    return generateClientId();
  }
}

/**
 * Maintains online presence heartbeats for the current `/admin` browser tab
 * and sends a best-effort offline beacon when the page closes.
 */
export function useStaffPresence(): { clientId: string } {
  const [clientId] = useState<string>(() =>
    typeof window === "undefined" ? "" : getOrCreateClientId()
  );
  const stoppedRef = useRef(false);

  useEffect(() => {
    if (!clientId) {
      return;
    }

    stoppedRef.current = false;
    let active = true;
    let intervalId: number | null = null;

    async function sendHeartbeat() {
      if (!active || stoppedRef.current) {
        return;
      }

      try {
        const response = await fetch("/api/admin/presence/heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientId }),
          cache: "no-store",
        });

        if (response.status === 401) {
          stoppedRef.current = true;
          if (intervalId !== null) {
            window.clearInterval(intervalId);
            intervalId = null;
          }
        }
      } catch {
        // Ignore transient network errors; next heartbeat or online event retries.
      }
    }

    void sendHeartbeat();

    intervalId = window.setInterval(() => {
      void sendHeartbeat();
    }, STAFF_HEARTBEAT_INTERVAL_MS);

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        void sendHeartbeat();
      }
    }

    function handleOnline() {
      void sendHeartbeat();
    }

    function handlePageHide() {
      if (stoppedRef.current) {
        return;
      }
      const payload = JSON.stringify({ clientId });
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        const blob = new Blob([payload], { type: "application/json" });
        navigator.sendBeacon("/api/admin/presence/offline", blob);
        return;
      }
      void fetch("/api/admin/presence/offline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => undefined);
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      active = false;
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [clientId]);

  return { clientId };
}
