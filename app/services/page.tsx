import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  LayoutGridIcon,
  TicketIcon,
} from "lucide-react";
import { AfterHoursAlert } from "@/components/storefront/after-hours-alert";
import { ServicesDirectory } from "@/components/storefront/services-directory";
import {
  getRequestActiveServices,
  getRequestShopSettings,
} from "@/components/storefront/shop-data";
import { StorefrontShell } from "@/components/storefront/storefront-shell";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "All Services — onlineCyber",
  description:
    "Browse all available printing, document editing, and online form services, compare starting prices, and start your request.",
};

async function ServicesDirectoryLoader({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await connection();
  const [shop, services, resolvedSearchParams] = await Promise.all([
    getRequestShopSettings(),
    getRequestActiveServices(),
    searchParams,
  ]);

  const rawQuery = resolvedSearchParams.q;
  const initialQuery =
    typeof rawQuery === "string"
      ? rawQuery
      : Array.isArray(rawQuery)
        ? (rawQuery[0] ?? "")
        : "";

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <div className="hidden md:block">
        <Link
          href="/"
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "-ml-2 h-10 text-muted-foreground hover:text-foreground"
          )}
        >
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          Home
        </Link>
      </div>

      {!shop.isOpen ? (
        <AfterHoursAlert closedNotice={shop.closedNotice} />
      ) : null}

      <header className="flex items-start gap-3.5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:size-12">
          <LayoutGridIcon className="size-5" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-heading text-xl font-semibold tracking-tight text-balance text-foreground sm:text-3xl">
            All Services
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-pretty text-muted-foreground sm:text-base">
            Choose a service to upload your documents, check transparent
            pricing, and receive a Work Token.
          </p>
        </div>
      </header>

      <ServicesDirectory services={services} initialQuery={initialQuery} />

      <section
        aria-labelledby="track-shortcut-heading"
        className="flex flex-col justify-between gap-4 rounded-xl bg-muted/45 p-5 sm:flex-row sm:items-center sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <TicketIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2
              id="track-shortcut-heading"
              className="font-heading text-sm font-semibold text-foreground sm:text-base"
            >
              Already Submitted a Request?
            </h2>
            <p className="text-sm text-pretty text-muted-foreground">
              Use your Work Token to check live progress, pay a balance, or
              collect files.
            </p>
          </div>
        </div>

        <Link
          href="/track"
          className={cn(
            buttonVariants({ variant: "outline", size: "default" }),
            "h-10 w-full shrink-0 sm:w-auto"
          )}
        >
          Track a Token
          <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}

function ServicesPageSkeleton() {
  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <Skeleton className="hidden h-9 w-24 md:block" />
      <div className="flex items-start gap-3.5">
        <Skeleton className="size-11 shrink-0 rounded-lg sm:size-12" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-7 w-40 sm:h-8" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      </div>
      <Skeleton className="h-24 w-full rounded-xl" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    </div>
  );
}

export default function ServicesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  return (
    <StorefrontShell>
      <Suspense fallback={<ServicesPageSkeleton />}>
        <ServicesDirectoryLoader searchParams={searchParams} />
      </Suspense>
    </StorefrontShell>
  );
}
