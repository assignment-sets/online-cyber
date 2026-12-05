import { Suspense } from "react";
import Link from "next/link";
import {
  ArrowLeftIcon,
  ClipboardListIcon,
  CreditCardIcon,
  PackageCheckIcon,
  TicketIcon,
} from "lucide-react";
import { PaymentReturnBanner } from "@/components/storefront/payment-return-banner";
import { StorefrontShell } from "@/components/storefront/storefront-shell";
import { TrackTokenForm } from "@/components/storefront/track-token-form";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    icon: ClipboardListIcon,
    title: "Check status",
    body: "See whether your job is queued, in progress, or ready.",
  },
  {
    icon: CreditCardIcon,
    title: "Pay any balance",
    body: "If there’s an amount due, pay it once your work is finished.",
  },
  {
    icon: PackageCheckIcon,
    title: "Collect your work",
    body: "Download your files or find out where to pick up your order.",
  },
] as const;

export default function TrackLookupPage() {
  return (
    <StorefrontShell>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 sm:gap-6">
        <div className="hidden md:block">
          <Link
            href="/services"
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "-ml-2 h-10 text-muted-foreground hover:text-foreground"
            )}
          >
            <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
            All Services
          </Link>
        </div>

        <Suspense fallback={null}>
          <PaymentReturnBanner />
        </Suspense>

        <section
          aria-labelledby="track-request-heading"
          className="flex flex-col rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex flex-col gap-5 p-5 sm:p-7">
            <div className="flex items-start gap-3.5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:size-12">
                <TicketIcon className="size-5" aria-hidden="true" />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <h1
                  id="track-request-heading"
                  className="font-heading text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl"
                >
                  Track a request
                </h1>
                <p className="text-sm text-pretty text-muted-foreground">
                  Enter the Work Token shown on your request confirmation.
                </p>
              </div>
            </div>

            <TrackTokenForm submitLabel="Track" />
          </div>
        </section>

        <section
          aria-labelledby="tracking-guide-heading"
          className="flex flex-col gap-4 rounded-xl bg-muted/45 p-5 sm:gap-5 sm:p-7"
        >
          <h2
            id="tracking-guide-heading"
            className="font-heading text-base font-semibold text-balance"
          >
            How tracking works
          </h2>
          <ol className="grid gap-4 text-sm sm:grid-cols-3 sm:gap-5">
            {STEPS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex min-w-0 items-start gap-3 sm:flex-col">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="font-medium text-balance">{title}</h3>
                  <p className="text-pretty text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="border-t pt-3 text-sm text-pretty text-muted-foreground md:hidden">
            Lost your token? Tap{" "}
            <strong className="font-medium text-foreground">Help</strong> below to
            contact the shop.
          </p>
        </section>
      </div>
    </StorefrontShell>
  );
}
