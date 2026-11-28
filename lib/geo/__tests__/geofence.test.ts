import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  calculateHaversineDistanceMeters,
  DEFAULT_SHOP_GEO_RADIUS_METERS,
  getGeofenceConfig,
  isGeofenceEnabled,
  verifyShopProximity,
} from "@/lib/geo/geofence";

const ORIGINAL_ENV = { ...process.env };
const SHOP_LAT = 22.623802800351672;
const SHOP_LNG = 88.43036642205256;

beforeEach(() => {
  process.env = {
    ...ORIGINAL_ENV,
    SHOP_GEO_ENABLED: "true",
    SHOP_GEO_LAT: String(SHOP_LAT),
    SHOP_GEO_LNG: String(SHOP_LNG),
    SHOP_GEO_RADIUS_METERS: "250",
  };
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("lib/geo/geofence", () => {
  it("detects when geofence is enabled vs disabled", () => {
    expect(isGeofenceEnabled()).toBe(true);
    process.env.SHOP_GEO_ENABLED = "false";
    expect(isGeofenceEnabled()).toBe(false);
    delete process.env.SHOP_GEO_ENABLED;
    expect(isGeofenceEnabled()).toBe(false);
  });

  it("parses geofence config and defaults radius to 250m", () => {
    delete process.env.SHOP_GEO_RADIUS_METERS;
    expect(getGeofenceConfig()).toEqual({
      latitude: SHOP_LAT,
      longitude: SHOP_LNG,
      radiusMeters: DEFAULT_SHOP_GEO_RADIUS_METERS,
    });
  });

  it("throws on missing or invalid geofence env config", () => {
    delete process.env.SHOP_GEO_LAT;
    expect(() => getGeofenceConfig()).toThrow(/Missing SHOP_GEO_LAT/i);

    process.env.SHOP_GEO_LAT = "95";
    expect(() => getGeofenceConfig()).toThrow(/Invalid SHOP_GEO_LAT/i);

    process.env.SHOP_GEO_LAT = String(SHOP_LAT);
    process.env.SHOP_GEO_RADIUS_METERS = "0";
    expect(() => getGeofenceConfig()).toThrow(/Invalid SHOP_GEO_RADIUS_METERS/i);
  });

  it("calculates Haversine distance accurately", () => {
    expect(
      calculateHaversineDistanceMeters(SHOP_LAT, SHOP_LNG, SHOP_LAT, SHOP_LNG)
    ).toBe(0);

    // ~111.19 meters per 0.001 degree of latitude
    const distance = calculateHaversineDistanceMeters(
      SHOP_LAT,
      SHOP_LNG,
      SHOP_LAT + 0.001,
      SHOP_LNG
    );
    expect(distance).toBeGreaterThan(105);
    expect(distance).toBeLessThan(115);
  });

  it("allows coordinates within the 250m radius and blocks coordinates outside", () => {
    const inside = verifyShopProximity({
      latitude: SHOP_LAT + 0.001, // ~111m north
      longitude: SHOP_LNG,
      accuracy: 149,
    });
    expect(inside).toMatchObject({
      bypassed: false,
      allowed: true,
      radiusMeters: 250,
    });
    expect((inside as { distanceMeters: number }).distanceMeters).toBeLessThan(
      250
    );

    const outside = verifyShopProximity({
      latitude: SHOP_LAT + 0.005, // ~556m north
      longitude: SHOP_LNG,
    });
    expect(outside).toMatchObject({
      bypassed: false,
      allowed: false,
      radiusMeters: 250,
    });
    expect(
      (outside as { distanceMeters: number }).distanceMeters
    ).toBeGreaterThan(250);
  });

  it("bypasses verification when SHOP_GEO_ENABLED is not true", () => {
    process.env.SHOP_GEO_ENABLED = "false";
    const result = verifyShopProximity({
      latitude: 0,
      longitude: 0,
    });
    expect(result).toEqual({ allowed: true, bypassed: true });
  });

  it("rejects out-of-range coordinates when enabled", () => {
    expect(() =>
      verifyShopProximity({ latitude: Number.NaN, longitude: SHOP_LNG })
    ).toThrow(/Invalid location coordinates/i);
    expect(() =>
      verifyShopProximity({ latitude: SHOP_LAT, longitude: 200 })
    ).toThrow(/Invalid location coordinates/i);
  });
});
