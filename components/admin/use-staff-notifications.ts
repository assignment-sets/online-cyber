"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

function getVapidPublicKey(): string {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
}

/**
 * Converts a Base64URL-encoded VAPID public key into an `ArrayBuffer`-backed `Uint8Array`.
 */
export function urlBase64ToUint8Array(
  base64Url: string
): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

function isBrowserPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    getVapidPublicKey().length > 0
  );
}

async function syncSubscriptionToServer(
  subscription: PushSubscription
): Promise<boolean> {
  const json = subscription.toJSON();
  const endpoint = json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;

  if (!endpoint || !p256dh || !auth) {
    return false;
  }

  const response = await fetch("/api/admin/notifications/subscriptions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint,
      keys: { p256dh, auth },
    }),
    cache: "no-store",
  });

  return response.ok;
}

export interface StaffNotificationsState {
  initialized: boolean;
  supported: boolean;
  permission: NotificationPermission;
  subscribed: boolean;
  busy: boolean;
  endpoint: string | null;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
}

/**
 * Manages browser Web Push permission, `/sw.js` service worker registration,
 * and server push subscription sync for `/admin` staff accounts.
 */
export function useStaffNotifications(): StaffNotificationsState {
  const [initialized, setInitialized] = useState(false);
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] =
    useState<NotificationPermission>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [endpoint, setEndpoint] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function init() {
      await Promise.resolve();
      if (!active) {
        return;
      }

      if (!isBrowserPushSupported()) {
        setInitialized(true);
        return;
      }

      const currentPermission = Notification.permission;
      let existingSub: PushSubscription | null = null;
      let isSynced = false;

      if (currentPermission === "granted") {
        try {
          await navigator.serviceWorker.register("/sw.js");
          const readyReg = await navigator.serviceWorker.ready;
          existingSub = await readyReg.pushManager.getSubscription();
          if (!existingSub) {
            existingSub = await readyReg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(getVapidPublicKey()),
            });
          }
          if (existingSub) {
            isSynced = await syncSubscriptionToServer(existingSub);
          }
        } catch {
          // Leave isSynced false so user can retry from the gate.
        }
      }

      if (!active) {
        return;
      }

      setSupported(true);
      setPermission(currentPermission);
      setEndpoint(isSynced ? (existingSub?.endpoint ?? null) : null);
      setSubscribed(isSynced);
      setInitialized(true);
    }

    void init();
    return () => {
      active = false;
    };
  }, []);

  const enable = useCallback(async () => {
    if (!isBrowserPushSupported() || busy) {
      return;
    }

    setBusy(true);
    try {
      const nextPermission = await Notification.requestPermission();
      setPermission(nextPermission);

      if (nextPermission !== "granted") {
        if (nextPermission === "denied") {
          toast.error("Notifications are blocked in your browser settings.");
        }
        return;
      }

      await navigator.serviceWorker.register("/sw.js");
      const readyReg = await navigator.serviceWorker.ready;

      let subscription = await readyReg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await readyReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(getVapidPublicKey()),
        });
      }

      const ok = await syncSubscriptionToServer(subscription);
      if (!ok) {
        toast.error("Failed to register browser alerts. Please try again.");
        return;
      }

      setEndpoint(subscription.endpoint);
      setSubscribed(true);
      toast.success("Browser alerts enabled for new work.");
    } catch {
      toast.error("Could not enable browser alerts.");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const disable = useCallback(async () => {
    if (!isBrowserPushSupported() || busy) {
      return;
    }

    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const existingSub = reg ? await reg.pushManager.getSubscription() : null;
      const targetEndpoint = existingSub?.endpoint ?? endpoint;

      const response = await fetch("/api/admin/notifications/subscriptions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          targetEndpoint ? { endpoint: targetEndpoint } : {}
        ),
        cache: "no-store",
      });

      if (!response.ok) {
        toast.error("Failed to mute browser alerts. Please try again.");
        return;
      }

      if (existingSub) {
        await existingSub.unsubscribe().catch(() => false);
      }

      setEndpoint(null);
      setSubscribed(false);
      toast.success("Browser alerts muted on this device.");
    } catch {
      toast.error("Could not mute browser alerts.");
    } finally {
      setBusy(false);
    }
  }, [busy, endpoint]);

  return {
    initialized,
    supported,
    permission,
    subscribed,
    busy,
    endpoint,
    enable,
    disable,
  };
}
