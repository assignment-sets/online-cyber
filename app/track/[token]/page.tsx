import { Suspense } from "react";
import { connection } from "next/server";
import { getRequestShopSettings } from "@/components/storefront/shop-data";
import { StorefrontShell } from "@/components/storefront/storefront-shell";
import { TokenTracker } from "@/components/storefront/token-tracker";
import { Skeleton } from "@/components/ui/skeleton";

async function TokenTrackerLoader({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const [{ token }, shop] = await Promise.all([
    params,
    getRequestShopSettings(),
  ]);
  const decodedToken = decodeURIComponent(token);

  return (
    <TokenTracker
      initialToken={decodedToken}
      shopAddress={shop.address}
      shopPhone={shop.phone}
    />
  );
}

function TokenTrackerSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_17.5rem]">
        <Skeleton className="h-72 w-full rounded-xl" />
        <Skeleton className="hidden h-44 w-full rounded-xl lg:block" />
      </div>
    </div>
  );
}

export default function TrackTokenResultPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <StorefrontShell>
      <Suspense fallback={<TokenTrackerSkeleton />}>
        <TokenTrackerLoader params={params} />
      </Suspense>
    </StorefrontShell>
  );
}
