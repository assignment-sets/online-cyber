import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeftIcon, ChevronDownIcon } from "lucide-react";
import { PaymentReturnBanner } from "@/components/storefront/payment-return-banner";
import { StorefrontShell } from "@/components/storefront/storefront-shell";
import { TrackTokenForm } from "@/components/storefront/track-token-form";
import { buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    title: "Check status",
    body: "See whether your job is queued, in progress, or ready.",
  },
  {
    title: "Pay balance",
    body: "Settle any remaining amount once finished.",
  },
  {
    title: "Collect",
    body: "Download files or view shop pickup details.",
  },
] as const;

export default function TrackLookupPage() {
  return (
    <StorefrontShell>
      <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
        <div className="hidden md:block">
          <Link
            href="/"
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
          aria-label="Track a Work Token"
          className="flex flex-col rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex flex-col gap-1">
              <h1 className="font-heading text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl">
                Track a request
              </h1>
              <p className="text-sm text-muted-foreground">
                Enter your Work Token to check progress or collect files.
              </p>
            </div>

            <TrackTokenForm submitLabel="Track" />
          </div>

          <Separator />

          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-b-xl px-5 py-2.5 text-sm font-medium text-muted-foreground select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden sm:px-6">
              <span>How tracking works</span>
              <ChevronDownIcon
                className="size-4 motion-safe:transition-transform motion-safe:duration-200 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <ol className="flex flex-col gap-3 border-t bg-muted/20 px-5 py-4 text-sm sm:px-6">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex items-baseline gap-2.5">
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {index + 1}.
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <span className="font-medium text-foreground">
                      {step.title}
                    </span>
                    <span className="text-pretty text-muted-foreground">
                      {step.body}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </details>
        </section>
      </div>
    </StorefrontShell>
  );
}
