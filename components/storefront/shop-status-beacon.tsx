import { MoonIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface ShopStatusBeaconProps {
  isOpen: boolean;
  className?: string;
}

/**
 * Custom animated navbar indicator for live shop availability.
 * - Open: orbiting conic light beam, staggered 3-bar live desk waveform, and periodic sheen.
 * - Closed: calm swaying crescent moon in a muted rose capsule.
 */
export function ShopStatusBeacon({ isOpen, className }: ShopStatusBeaconProps) {
  if (!isOpen) {
    return (
      <span
        aria-label="Shop status: Closed"
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-full border border-destructive/25 bg-destructive/6 px-2.5 text-xs font-medium tracking-tight text-destructive select-none",
          className
        )}
      >
        <MoonIcon
          className="shop-beacon-moon size-3 shrink-0"
          aria-hidden="true"
        />
        <span>Closed</span>
      </span>
    );
  }

  return (
    <span
      aria-label="Shop status: Open"
      className={cn(
        "relative inline-flex overflow-hidden rounded-full bg-success/20 p-[1.5px] shadow-2xs select-none",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="shop-beacon-beam pointer-events-none absolute -inset-4"
      />
      <span className="relative inline-flex h-[26px] items-center gap-2 overflow-hidden rounded-full bg-background/95 px-2.5 text-xs font-medium tracking-tight text-success backdrop-blur-sm">
        <span
          aria-hidden="true"
          className="shop-beacon-sheen pointer-events-none absolute inset-y-0 left-0 w-10"
        />
        <span
          aria-hidden="true"
          className="relative flex h-3 items-end gap-[2px]"
        >
          <span
            className="shop-beacon-bar h-2.5 w-[2px] rounded-full bg-success"
            style={{ animationDelay: "0ms" }}
          />
          <span
            className="shop-beacon-bar h-3 w-[2px] rounded-full bg-success"
            style={{ animationDelay: "180ms" }}
          />
          <span
            className="shop-beacon-bar h-2 w-[2px] rounded-full bg-success"
            style={{ animationDelay: "360ms" }}
          />
        </span>
        <span className="relative">Open</span>
      </span>
    </span>
  );
}
