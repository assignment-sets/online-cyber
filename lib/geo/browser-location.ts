export type BrowserLocationResult =
  | {
      ok: true;
      coords: {
        latitude: number;
        longitude: number;
        accuracy: number;
      };
    }
  | {
      ok: false;
      reason: "unsupported" | "denied" | "unavailable" | "timeout";
      message: string;
    };

const DEFAULT_POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 10_000,
  maximumAge: 30_000,
};

/**
 * Requests the current browser geolocation for shop-premises verification.
 */
export function requestBrowserLocation(
  options: PositionOptions = DEFAULT_POSITION_OPTIONS
): Promise<BrowserLocationResult> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return Promise.resolve({
      ok: false,
      reason: "unsupported",
      message:
        "Location access is not supported in this browser. Open the admin portal in a modern browser on the shop computer.",
    });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          ok: true,
          coords: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
          },
        });
      },
      (error) => {
        switch (error.code) {
          case error.PERMISSION_DENIED:
            resolve({
              ok: false,
              reason: "denied",
              message:
                "Location permission is blocked. Allow Location access in your browser site settings and try again.",
            });
            return;
          case error.TIMEOUT:
            resolve({
              ok: false,
              reason: "timeout",
              message:
                "Location check timed out. Ensure location services are enabled on this device and try again.",
            });
            return;
          default:
            resolve({
              ok: false,
              reason: "unavailable",
              message:
                "Unable to determine your current location. Check device location services and try again.",
            });
        }
      },
      options
    );
  });
}
