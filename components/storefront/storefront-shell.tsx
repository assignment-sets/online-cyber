import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRightIcon,
  MailIcon,
  MapPinIcon,
  MessageCircleIcon,
  PhoneIcon,
  PrinterIcon,
  TicketIcon,
} from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { toTelHref, toWhatsAppHref } from "./format";
import { MobileBottomNav } from "./mobile-bottom-nav";
import { ShopStatusBeacon } from "./shop-status-beacon";
import { getRequestActiveServices, getRequestShopSettings } from "./shop-data";

async function HeaderShopStatusBeacon() {
  const shop = await getRequestShopSettings();

  return <ShopStatusBeacon isOpen={shop.isOpen} />;
}

async function MobileBottomNavLoader() {
  const shop = await getRequestShopSettings();

  return <MobileBottomNav shop={shop} />;
}

async function FooterContent() {
  const [shop, services] = await Promise.all([
    getRequestShopSettings(),
    getRequestActiveServices(),
  ]);
  const featuredServices = services.slice(0, 4);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
        <div className="flex flex-col gap-3 md:col-span-4">
          <Link
            href="/"
            className="flex w-fit items-center gap-2 rounded-md font-heading text-base font-semibold tracking-tight text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <PrinterIcon className="size-3.5" aria-hidden="true" />
            </span>
            <span translate="no">onlineCyber</span>
          </Link>
          <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
            Remote printing, document editing, and online form portal.
          </p>
          <p className="flex max-w-xs items-start gap-2 text-sm text-muted-foreground">
            <MapPinIcon
              className="mt-0.5 size-3.5 shrink-0"
              aria-hidden="true"
            />
            <span>{shop.address}</span>
          </p>
        </div>

        <div className="flex flex-col gap-3.5 md:col-span-3">
          <h2 className="text-sm font-semibold text-foreground">Services</h2>
          <ul className="flex flex-col gap-2.5">
            {featuredServices.map((service) => (
              <li key={service.id}>
                <Link
                  href={`/services/${service.slug}`}
                  className="inline-block rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {service.name}
                </Link>
              </li>
            ))}
            <li>
              <Link
                href="/services"
                className="inline-block rounded-sm text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                All services
              </Link>
            </li>
          </ul>
        </div>

        <div className="flex flex-col gap-3.5 md:col-span-2">
          <h2 className="text-sm font-semibold text-foreground">Quick links</h2>
          <ul className="flex flex-col gap-2.5">
            <li>
              <Link
                href="/services"
                className="inline-block rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                Browse services
              </Link>
            </li>
            <li>
              <Link
                href="/track"
                className="inline-block rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                Track a token
              </Link>
            </li>
            <li>
              <a
                href={toTelHref(shop.phone)}
                className="inline-block rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                Call shop
              </a>
            </li>
            <li>
              <a
                href={toWhatsAppHref(shop.whatsapp)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                WhatsApp
              </a>
            </li>
          </ul>
        </div>

        <div className="flex flex-col gap-3.5 md:col-span-3">
          <h2 className="text-sm font-semibold text-foreground">Contact</h2>
          <ul className="flex flex-col gap-2.5">
            <li>
              <a
                href={toTelHref(shop.phone)}
                className="inline-flex items-center gap-2 rounded-sm text-sm text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <PhoneIcon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{shop.phone}</span>
              </a>
            </li>
            <li>
              <a
                href={toWhatsAppHref(shop.whatsapp)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-sm text-sm text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <MessageCircleIcon
                  className="size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{shop.whatsapp}</span>
              </a>
            </li>
            <li>
              <a
                href={`mailto:${shop.email}`}
                className="inline-flex items-center gap-2 rounded-sm text-sm break-all text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <MailIcon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{shop.email}</span>
              </a>
            </li>
          </ul>
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p translate="no">
          &copy; {new Date().getFullYear()} onlineCyber. All rights reserved.
        </p>
        <p>Remote Print &amp; Document Desk</p>
      </div>
    </div>
  );
}

function FooterSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
        <div className="flex flex-col gap-3 md:col-span-4">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-8 w-52" />
        </div>
        <div className="flex flex-col gap-2.5 md:col-span-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-28" />
        </div>
        <div className="flex flex-col gap-2.5 md:col-span-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-20" />
        </div>
        <div className="flex flex-col gap-2.5 md:col-span-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-44" />
        </div>
      </div>
      <Separator />
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-4 w-36" />
      </div>
    </div>
  );
}

/**
 * Shared mobile-first storefront layout with compact top bar, thumb-zone mobile bottom nav,
 * live shop status, and tablet/desktop contact footer.
 */
export function StorefrontShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:ring-3 focus:ring-ring/50 focus:outline-none"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="flex min-h-10 items-center gap-2.5 rounded-md font-heading text-[1.0625rem] font-semibold tracking-tight text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-2xs">
                <PrinterIcon className="size-3.5" aria-hidden="true" />
              </span>
              <span translate="no" className="truncate">
                onlineCyber
              </span>
            </Link>

            <div className="hidden md:flex md:items-center">
              <Suspense fallback={<Skeleton className="h-7 w-18 rounded-full" />}>
                <HeaderShopStatusBeacon />
              </Suspense>
            </div>
          </div>

          <div className="flex shrink-0 items-center md:hidden">
            <Suspense fallback={<Skeleton className="h-7 w-18 rounded-full" />}>
              <HeaderShopStatusBeacon />
            </Suspense>
          </div>

          <nav
            aria-label="Customer navigation"
            className="hidden shrink-0 items-center gap-3 md:flex"
          >
            <Link
              href="/services"
              className="inline-flex h-9 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              Services
            </Link>
            <Link
              href="/track"
              className="group inline-flex h-9 items-center gap-2 rounded-full border border-border/80 bg-muted/50 pr-1.5 pl-3 text-sm font-medium text-foreground shadow-2xs transition-[border-color,background-color,box-shadow] duration-200 ease-out hover:border-primary/40 hover:bg-background hover:shadow-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <TicketIcon
                className="size-3.5 text-primary motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:group-hover:-rotate-12"
                aria-hidden="true"
              />
              <span>Track a Token</span>
              <span
                aria-hidden="true"
                className="flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:group-hover:translate-x-0.5"
              >
                <ArrowRightIcon className="size-3.5" />
              </span>
            </Link>
          </nav>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:gap-8 md:px-6 md:py-8"
      >
        {children}
      </main>

      <footer className="hidden border-t bg-muted/40 md:block">
        <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
          <Suspense fallback={<FooterSkeleton />}>
            <FooterContent />
          </Suspense>
        </div>
      </footer>

      <Suspense fallback={null}>
        <MobileBottomNavLoader />
      </Suspense>
    </div>
  );
}
