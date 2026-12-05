"use client";

import { type FormEvent, useMemo, useRef, useState } from "react";
import {
  DownloadIcon,
  FolderOpenIcon,
  SearchIcon,
  StoreIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { PublicService } from "@/lib/data/public";
import { ServiceCard } from "./service-card";

type FulfillmentFilter = "all" | "online" | "pickup";

interface ServicesDirectoryProps {
  services: PublicService[];
  initialQuery?: string;
}

/**
 * Dedicated full-catalog directory for `/services`.
 * Provides a search bar with an explicit Search button, optional fulfillment filters,
 * and renders every matching service using the shared `ServiceCard` component.
 */
export function ServicesDirectory({
  services,
  initialQuery = "",
}: ServicesDirectoryProps) {
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [fulfillmentFilter, setFulfillmentFilter] =
    useState<FulfillmentFilter>("all");
  const resultsRef = useRef<HTMLDivElement>(null);

  const onlineCount = useMemo(
    () => services.filter((service) => service.isCollectibleOnline).length,
    [services]
  );
  const pickupCount = services.length - onlineCount;
  const showFulfillmentFilters = onlineCount > 0 && pickupCount > 0;

  const filteredServices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return services.filter((service) => {
      if (fulfillmentFilter === "online" && !service.isCollectibleOnline) {
        return false;
      }
      if (fulfillmentFilter === "pickup" && service.isCollectibleOnline) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        service.name.toLowerCase().includes(query) ||
        service.description.toLowerCase().includes(query) ||
        service.estimatedTurnaround.toLowerCase().includes(query)
      );
    });
  }, [services, searchQuery, fulfillmentFilter]);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchQuery((current) => current.trim());
    resultsRef.current?.focus({ preventScroll: true });
  }

  function handleResetFilters() {
    setSearchQuery("");
    setFulfillmentFilter("all");
  }

  if (services.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderOpenIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>No Active Services Right Now</EmptyTitle>
          <EmptyDescription>
            Check back shortly or contact the shop directly for help.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const trimmedQuery = searchQuery.trim();
  const hasActiveFilters =
    trimmedQuery.length > 0 || fulfillmentFilter !== "all";

  return (
    <section
      aria-label="Service catalog"
      className="flex flex-col gap-5 sm:gap-6"
    >
      <div className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-5">
        <search>
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                name="q"
                autoComplete="off"
                aria-label="Search services"
                placeholder="Search printing, forms, editing…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="h-11 pr-10 pl-9 text-base sm:h-10 sm:text-sm [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
              />
              {searchQuery ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground"
                >
                  <XIcon aria-hidden="true" />
                </Button>
              ) : null}
            </div>

            <Button
              type="submit"
              className="h-11 w-full shrink-0 sm:h-10 sm:w-auto sm:px-5"
            >
              <SearchIcon data-icon="inline-start" aria-hidden="true" />
              Search
            </Button>
          </form>
        </search>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {showFulfillmentFilters ? (
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={1.5}
              multiple={false}
              aria-label="Filter by delivery type"
              value={[fulfillmentFilter]}
              onValueChange={(nextValue) => {
                const selected = nextValue[0];
                if (
                  selected === "all" ||
                  selected === "online" ||
                  selected === "pickup"
                ) {
                  setFulfillmentFilter(selected);
                }
              }}
              className="flex-wrap"
            >
              <ToggleGroupItem value="all" className="tabular-nums">
                All ({services.length})
              </ToggleGroupItem>
              <ToggleGroupItem value="online" className="tabular-nums">
                <DownloadIcon data-icon="inline-start" aria-hidden="true" />
                Digital delivery ({onlineCount})
              </ToggleGroupItem>
              <ToggleGroupItem value="pickup" className="tabular-nums">
                <StoreIcon data-icon="inline-start" aria-hidden="true" />
                Pickup at shop ({pickupCount})
              </ToggleGroupItem>
            </ToggleGroup>
          ) : null}

          <p
            aria-live="polite"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {hasActiveFilters
              ? `Showing ${filteredServices.length} of ${services.length} services`
              : `${services.length} ${services.length === 1 ? "service" : "services"} available`}
          </p>
        </div>
      </div>

      <div ref={resultsRef} tabIndex={-1} className="outline-none">
        {filteredServices.length === 0 ? (
          <Empty className="border py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No Matching Services</EmptyTitle>
              <EmptyDescription>
                {trimmedQuery
                  ? `No services match “${trimmedQuery}”. Try another keyword or reset your filters.`
                  : "No services match the selected filter."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetFilters}
              >
                Clear Filters
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredServices.map((service) => (
              <ServiceCard key={service.id} service={service} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
