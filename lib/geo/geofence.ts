const EARTH_RADIUS_METERS = 6_371_000;
export const DEFAULT_SHOP_GEO_RADIUS_METERS = 250;

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export interface GeofenceConfig {
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export type GeofenceCheckResult =
  | {
      allowed: true;
      bypassed: true;
    }
  | {
      allowed: boolean;
      bypassed: false;
      distanceMeters: number;
      radiusMeters: number;
    };

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function isValidLatitude(value: number): boolean {
  return Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLongitude(value: number): boolean {
  return Number.isFinite(value) && value >= -180 && value <= 180;
}

/**
 * Returns `true` when admin geofence enforcement is enabled via `SHOP_GEO_ENABLED=true`.
 */
export function isGeofenceEnabled(): boolean {
  return process.env.SHOP_GEO_ENABLED === "true";
}

/**
 * Reads and validates the shop geofence configuration from environment variables.
 */
export function getGeofenceConfig(): GeofenceConfig {
  const rawLat = process.env.SHOP_GEO_LAT?.trim();
  const rawLng = process.env.SHOP_GEO_LNG?.trim();

  if (!rawLat || !rawLng) {
    throw new Error(
      "Missing SHOP_GEO_LAT or SHOP_GEO_LNG while SHOP_GEO_ENABLED=true."
    );
  }

  const latitude = Number(rawLat);
  const longitude = Number(rawLng);

  if (!isValidLatitude(latitude) || !isValidLongitude(longitude)) {
    throw new Error(
      "Invalid SHOP_GEO_LAT or SHOP_GEO_LNG: must be valid geographic coordinates."
    );
  }

  const rawRadius = process.env.SHOP_GEO_RADIUS_METERS?.trim();
  const radiusMeters = rawRadius
    ? Number(rawRadius)
    : DEFAULT_SHOP_GEO_RADIUS_METERS;

  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error(
      "Invalid SHOP_GEO_RADIUS_METERS: must be a positive number."
    );
  }

  return {
    latitude,
    longitude,
    radiusMeters,
  };
}

/**
 * Computes the great-circle distance in meters between two WGS84 coordinates using the Haversine formula.
 */
export function calculateHaversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const radLat1 = toRadians(lat1);
  const radLat2 = toRadians(lat2);

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);

  const h =
    sinHalfLat * sinHalfLat +
    Math.cos(radLat1) * Math.cos(radLat2) * sinHalfLng * sinHalfLng;
  const clamped = Math.min(1, Math.max(0, h));

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(clamped));
}

/**
 * Verifies whether the provided coordinates fall within the configured shop geofence radius.
 */
export function verifyShopProximity(
  coords: GeoCoordinates
): GeofenceCheckResult {
  if (!isGeofenceEnabled()) {
    return { allowed: true, bypassed: true };
  }

  if (
    !isValidLatitude(coords.latitude) ||
    !isValidLongitude(coords.longitude)
  ) {
    throw new Error("Invalid location coordinates.");
  }

  const config = getGeofenceConfig();
  const distanceMeters = calculateHaversineDistanceMeters(
    coords.latitude,
    coords.longitude,
    config.latitude,
    config.longitude
  );

  return {
    allowed: distanceMeters <= config.radiusMeters,
    bypassed: false,
    distanceMeters,
    radiusMeters: config.radiusMeters,
  };
}
