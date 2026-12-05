"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, FolderOpenIcon, SearchIcon, XIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import type { PublicService } from "@/lib/data/public";
import { MAX_FEATURED_SERVICES } from "@/lib/domain/service-schema";
import { ServiceCard } from "./service-card";

const MOBILE_INITIAL_LIMIT = 4;

interface ServiceCatalogProps {
  services: PublicService[];
}

/**
 * Responsive service catalog:
 * - Mobile (`< md`): Direct live search box plus up to 4 existing `ServiceCard`s
 *   stacked vertically (with "Show All" when more exist).
 * - Tablet & Desktop (`md+`): Searchable 2-column / 3-column `ServiceCard` grid.
 */
export function ServiceCatalog({ services }: ServiceCatalogProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllMobile, setShowAllMobile] = useState(false);

  const featuredServices = useMemo(
    () => services.slice(0, MAX_FEATURED_SERVICES),
    [services]
  );

  const filteredServices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return featuredServices;
    }
    return featuredServices.filter(
      (service) =>
        service.name.toLowerCase().includes(query) ||
        service.description.toLowerCase().includes(query)
    );
  }, [featuredServices, searchQuery]);

  if (featuredServices.length === 0) {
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

  const hasQuery = searchQuery.trim().length > 0;
  const visibleMobileServices =
    hasQuery || showAllMobile
      ? filteredServices
      : filteredServices.slice(0, MOBILE_INITIAL_LIMIT);
  const canExpandMobile =
    !hasQuery && !showAllMobile && filteredServices.length > MOBILE_INITIAL_LIMIT;

  return (
    <section aria-labelledby="services-heading" className="flex flex-col gap-4">
      {/* Mobile: Direct search box + stacked ServiceCard list */}
      <div className="flex flex-col gap-3 md:hidden">
        <div className="flex items-baseline justify-between gap-2">
          <h2
            id="services-heading-mobile"
            className="font-heading text-base font-semibold tracking-tight text-foreground"
          >
            Featured Services
          </h2>
          <Link
            href="/services"
            className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            View all
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="relative">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Search services"
            placeholder="Search services…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="h-11 pr-10 pl-9 text-base [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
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

        {filteredServices.length === 0 ? (
          <Empty className="border py-8">
            <EmptyHeader>
              <EmptyTitle>No Matching Services</EmptyTitle>
              <EmptyDescription>
                No services match &ldquo;{searchQuery.trim()}&rdquo;.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row flex-wrap justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSearchQuery("")}
              >
                Clear Search
              </Button>
              <Link
                href="/services"
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                Browse All Services
              </Link>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="flex flex-col gap-3">
            {visibleMobileServices.map((service) => (
              <ServiceCard key={service.id} service={service} />
            ))}

            {canExpandMobile ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowAllMobile(true)}
                className="h-11 w-full"
              >
                Show All {filteredServices.length} Services
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {/* Tablet & Desktop: Searchable 2-col / 3-col Grid */}
      <div className="hidden md:flex md:flex-col md:gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h2
              id="services-heading"
              className="font-heading text-lg font-semibold tracking-tight text-foreground"
            >
              Featured Services
            </h2>
            <Link
              href="/services"
              className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              View all
              <ArrowRightIcon className="size-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="relative w-64">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="Search services"
              placeholder="Search services…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="h-9 pr-8 pl-8 text-sm [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
            />
            {searchQuery ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground"
              >
                <XIcon aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>

        {filteredServices.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>No Matching Services</EmptyTitle>
              <EmptyDescription>
                No services match &ldquo;{searchQuery.trim()}&rdquo;.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row flex-wrap justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSearchQuery("")}
              >
                Clear Search
              </Button>
              <Link
                href="/services"
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                Browse All Services
              </Link>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            {filteredServices.map((service) => (
              <ServiceCard key={service.id} service={service} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
