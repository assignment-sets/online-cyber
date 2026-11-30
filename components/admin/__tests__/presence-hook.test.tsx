import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STAFF_HEARTBEAT_INTERVAL_MS,
  STAFF_PRESENCE_STORAGE_KEY,
  useStaffPresence,
} from "../use-staff-presence";

function HookHarness({
  onClientId,
}: {
  onClientId?: (clientId: string) => void;
}) {
  const { clientId } = useStaffPresence();
  onClientId?.(clientId);
  return null;
}

describe("useStaffPresence", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends an immediate heartbeat on mount and repeats every STAFF_HEARTBEAT_INTERVAL_MS", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    let capturedId = "";
    render(
      <HookHarness
        onClientId={(id) => {
          capturedId = id;
        }}
      />
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(capturedId.length).toBeGreaterThanOrEqual(8);
    expect(window.sessionStorage.getItem(STAFF_PRESENCE_STORAGE_KEY)).toBe(
      capturedId
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/admin/presence/heartbeat",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ clientId: capturedId }),
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAFF_HEARTBEAT_INTERVAL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends heartbeat on visibilitychange -> visible and online, and sendBeacon on pagehide", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const sendBeaconMock = vi.fn<
      (url: string, data?: BodyInit | null) => boolean
    >(() => true);
    Object.defineProperty(navigator, "sendBeacon", {
      configurable: true,
      writable: true,
      value: sendBeaconMock,
    });

    let visibilityState: DocumentVisibilityState = "hidden";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibilityState
    );

    render(<HookHarness />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Heartbeat continues even while hidden so background /admin tabs stay online
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAFF_HEARTBEAT_INTERVAL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Returning to visible triggers an immediate heartbeat
    visibilityState = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Reconnecting online triggers an immediate heartbeat
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Closing tab sends offline beacon
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(sendBeaconMock).toHaveBeenCalledTimes(1);
    expect(sendBeaconMock).toHaveBeenCalledWith(
      "/api/admin/presence/offline",
      expect.any(Blob)
    );
  });

  it("stops heartbeating after receiving 401", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<HookHarness />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAFF_HEARTBEAT_INTERVAL_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
