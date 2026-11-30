import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStaffNotifications } from "../use-staff-notifications";

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_NOTIFICATION = window.Notification;
const ORIGINAL_PUSH_MANAGER = window.PushManager;
const ORIGINAL_SW = navigator.serviceWorker;

function createMockPushSubscription(endpoint: string) {
  const unsubscribe = vi.fn<() => Promise<boolean>>(async () => true);
  return {
    endpoint,
    unsubscribe,
    toJSON: () => ({
      endpoint,
      keys: {
        p256dh: "BP256dhTestKeyMaterial1234567890",
        auth: "AuthSecret1234",
      },
    }),
  };
}

describe("useStaffNotifications", () => {
  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      NEXT_PUBLIC_VAPID_PUBLIC_KEY:
        "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8",
    };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: ORIGINAL_NOTIFICATION,
    });
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: ORIGINAL_PUSH_MANAGER,
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: ORIGINAL_SW,
    });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports unsupported when browser PushManager or VAPID key is missing", async () => {
    // Remove PushManager
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    delete (window as unknown as { PushManager?: unknown }).PushManager;

    const { result } = renderHook(() => useStaffNotifications());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.initialized).toBe(true);
    expect(result.current.supported).toBe(false);
    expect(result.current.subscribed).toBe(false);
  });

  it("enables and disables browser alerts when permission is granted", async () => {
    const mockSub = createMockPushSubscription(
      "https://fcm.googleapis.com/fcm/send/test-sub-123456"
    );
    const getSubscription = vi
      .fn<() => Promise<typeof mockSub | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(mockSub);
    const subscribe = vi.fn<() => Promise<typeof mockSub>>(async () => mockSub);
    const mockRegistration = {
      pushManager: { getSubscription, subscribe },
    };

    const requestPermission = vi.fn<() => Promise<NotificationPermission>>(
      async () => "granted"
    );

    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    });
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: {
        permission: "default",
        requestPermission,
      },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn<() => Promise<typeof mockRegistration>>(
          async () => mockRegistration
        ),
        getRegistration: vi.fn<() => Promise<typeof mockRegistration | null>>(
          async () => mockRegistration
        ),
        ready: Promise.resolve(mockRegistration),
      },
    });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useStaffNotifications());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.supported).toBe(true);
    expect(result.current.permission).toBe("default");
    expect(result.current.subscribed).toBe(false);

    await act(async () => {
      await result.current.enable();
    });

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/notifications/subscriptions",
      expect.objectContaining({ method: "POST" })
    );
    expect(result.current.subscribed).toBe(true);
    expect(result.current.endpoint).toBe(mockSub.endpoint);

    await act(async () => {
      await result.current.disable();
    });

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/admin/notifications/subscriptions",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({ endpoint: mockSub.endpoint }),
      })
    );
    expect(mockSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(result.current.subscribed).toBe(false);
    expect(result.current.endpoint).toBeNull();
  });

  it("handles denied permission without registering service worker", async () => {
    const register = vi.fn<() => Promise<unknown>>();
    const requestPermission = vi.fn<() => Promise<NotificationPermission>>(
      async () => "denied"
    );

    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    });
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: {
        permission: "default",
        requestPermission,
      },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register,
        getRegistration: vi.fn<() => Promise<null>>(async () => null),
        ready: Promise.resolve({}),
      },
    });

    const { result } = renderHook(() => useStaffNotifications());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.enable();
    });

    expect(result.current.permission).toBe("denied");
    expect(result.current.subscribed).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it("auto-subscribes on mount when permission is already granted", async () => {
    const mockSub = createMockPushSubscription(
      "https://fcm.googleapis.com/fcm/send/already-granted-123"
    );
    const mockRegistration = {
      pushManager: {
        getSubscription: vi.fn<() => Promise<typeof mockSub | null>>(
          async () => null
        ),
        subscribe: vi.fn<() => Promise<typeof mockSub>>(async () => mockSub),
      },
    };

    Object.defineProperty(window, "PushManager", {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    });
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: {
        permission: "granted",
        requestPermission: vi.fn<() => Promise<NotificationPermission>>(
          async () => "granted"
        ),
      },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn<() => Promise<typeof mockRegistration>>(
          async () => mockRegistration
        ),
        getRegistration: vi.fn<() => Promise<typeof mockRegistration | null>>(
          async () => mockRegistration
        ),
        ready: Promise.resolve(mockRegistration),
      },
    });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useStaffNotifications());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.initialized).toBe(true);
    expect(result.current.supported).toBe(true);
    expect(result.current.subscribed).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/notifications/subscriptions",
      expect.objectContaining({ method: "POST" })
    );
  });
});
