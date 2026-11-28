import { NextResponse } from "next/server";
import { z } from "zod";
import { clearStaffSessionCookie, requireStaff } from "@/lib/auth/session";
import { isGeofenceEnabled, verifyShopProximity } from "@/lib/geo/geofence";
import {
  GeoLocationSchema,
  handleAdminRouteError,
  parseJsonBody,
} from "../_utils";

const GeoVerifyBodySchema = z.object({
  location: GeoLocationSchema.optional(),
});

/**
 * POST /api/admin/geo-verify
 * Periodically verifies that an active admin session remains inside the shop geofence.
 * Clears the session cookie and returns 403 when outside the geofence or missing location.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    await requireStaff();

    if (!isGeofenceEnabled()) {
      return NextResponse.json(
        { allowed: true, bypassed: true },
        { status: 200 }
      );
    }

    const body = await parseJsonBody(request);
    const { location } = GeoVerifyBodySchema.parse(body);

    if (!location) {
      await clearStaffSessionCookie();
      return NextResponse.json(
        {
          allowed: false,
          error:
            "Access blocked: location permission is required to use the admin portal.",
        },
        { status: 403 }
      );
    }

    const geoCheck = verifyShopProximity(location);
    if (!geoCheck.allowed) {
      await clearStaffSessionCookie();
      return NextResponse.json(
        {
          allowed: false,
          error: "Access blocked: you are outside the authorized shop area.",
        },
        { status: 403 }
      );
    }

    return NextResponse.json(
      {
        allowed: true,
        distanceMeters: geoCheck.bypassed
          ? 0
          : Math.round(geoCheck.distanceMeters),
      },
      { status: 200 }
    );
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
