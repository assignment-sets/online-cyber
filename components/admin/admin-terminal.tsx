"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BellIcon,
  BellOffIcon,
  InboxIcon,
  LayersIcon,
  LogOutIcon,
  MapPinOffIcon,
  PrinterIcon,
  ReceiptIndianRupeeIcon,
  StoreIcon,
  UsersIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { requestBrowserLocation } from "@/lib/geo/browser-location";
import { cn } from "@/lib/utils";
import {
  extractApiError,
  type AdminStaffSession,
  type ShopSettings,
} from "./admin-types";
import { PaymentsTab } from "./payments-tab";
import { QueueTab } from "./queue-tab";
import { ServicesTab } from "./services-tab";
import { ShopTab } from "./shop-tab";
import { StaffTab } from "./staff-tab";
import { useStaffNotifications } from "./use-staff-notifications";
import { useStaffPresence } from "./use-staff-presence";

const GEO_VERIFY_INTERVAL_MS = 2 * 60 * 1000;

interface AdminTerminalProps {
  staff: AdminStaffSession;
}

async function requestShopSettings(): Promise<{
  shop?: ShopSettings;
  error?: string;
}> {
  try {
    const response = await fetch("/api/admin/shop", { cache: "no-store" });
    const payload = (await response.json().catch(() => null)) as {
      shop?: ShopSettings;
      error?: string;
    } | null;

    if (!response.ok || !payload?.shop) {
      return {
        error: extractApiError(payload, "Failed to load shop status."),
      };
    }
    return { shop: payload.shop };
  } catch {
    return { error: "Network error while loading shop status." };
  }
}

/**
 * Main interactive shell for `/admin` staff terminal with live shop toggle and role-scoped tabs.
 */
export function AdminTerminal({ staff }: AdminTerminalProps) {
  const router = useRouter();
  const { clientId } = useStaffPresence();
  const notifications = useStaffNotifications();
  const [activeTab, setActiveTab] = useState("queue");
  const [queueAssigneeJump, setQueueAssigneeJump] = useState<{
    staffId: string;
    nonce: number;
  } | null>(null);

  const [shop, setShop] = useState<ShopSettings | null>(null);
  const [shopLoading, setShopLoading] = useState(true);
  const [shopError, setShopError] = useState<string | null>(null);
  const [togglingShop, setTogglingShop] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [geoBlockedReason, setGeoBlockedReason] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function checkLocation() {
      const locationResult = await requestBrowserLocation({
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 0,
      });

      if (!active) return;

      try {
        const response = await fetch("/api/admin/geo-verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            locationResult.ok ? { location: locationResult.coords } : {}
          ),
        });

        if (!active) return;

        if (response.status === 401) {
          router.push("/admin/login");
          router.refresh();
          return;
        }

        if (response.status === 403) {
          const payload = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          setGeoBlockedReason(
            !locationResult.ok
              ? locationResult.message
              : (payload?.error ??
                  "Access blocked: you are outside the authorized shop area.")
          );
        }
      } catch {
        // Ignore transient network errors during background geo checks.
      }
    }

    void checkLocation();

    const intervalId = window.setInterval(() => {
      void checkLocation();
    }, GEO_VERIFY_INTERVAL_MS);

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        void checkLocation();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [router]);

  const loadShop = useCallback(async () => {
    setShopLoading(true);
    setShopError(null);
    const result = await requestShopSettings();
    if (result.shop) {
      setShop(result.shop);
    } else {
      setShopError(result.error ?? "Failed to load shop status.");
    }
    setShopLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    void requestShopSettings().then((result) => {
      if (!active) return;
      if (result.shop) {
        setShop(result.shop);
        setShopError(null);
      } else {
        setShopError(result.error ?? "Failed to load shop status.");
      }
      setShopLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleQuickToggleShop() {
    if (!shop) return;
    const nextIsOpen = !shop.is_open;
    setTogglingShop(true);
    try {
      const response = await fetch("/api/admin/shop", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isOpen: nextIsOpen }),
      });

      const payload = (await response.json().catch(() => null)) as {
        shop?: ShopSettings;
        error?: string;
      } | null;

      if (!response.ok || !payload?.shop) {
        toast.error(extractApiError(payload, "Failed to toggle shop status."));
        return;
      }

      setShop(payload.shop);
      toast.success(
        payload.shop.is_open
          ? "Shop is open. Customers will see you as open."
          : "Shop is closed. New requests will be marked after-hours."
      );
    } catch {
      toast.error("Network error while toggling shop status.");
    } finally {
      setTogglingShop(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const logoutPayload: Record<string, string> = {};
      if (clientId) {
        logoutPayload.clientId = clientId;
      }
      if (notifications.endpoint) {
        logoutPayload.pushEndpoint = notifications.endpoint;
      }
      await fetch("/api/admin/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(logoutPayload),
      });
      router.push("/admin/login");
      router.refresh();
    } catch {
      toast.error("Failed to sign out. Please try again.");
      setSigningOut(false);
    }
  }

  const isOwner = staff.role === "owner";

  const navTabs = [
    { value: "queue", label: "Work Queue", icon: InboxIcon },
    { value: "services", label: "Services & Pricing", icon: LayersIcon },
    { value: "shop", label: "Shop & Contact", icon: StoreIcon },
    {
      value: "payments",
      label: "Payments & Tokens",
      icon: ReceiptIndianRupeeIcon,
    },
    ...(isOwner ? [{ value: "staff", label: "Staff", icon: UsersIcon }] : []),
  ];

  if (geoBlockedReason) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md border-destructive/30">
          <CardHeader className="border-b bg-destructive/5 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive text-destructive-foreground">
                <MapPinOffIcon className="size-4" aria-hidden="true" />
              </div>
              <div>
                <CardTitle className="text-balance">
                  <h1>Admin Access Blocked</h1>
                </CardTitle>
                <CardDescription>
                  Location verification failed for{" "}
                  <span translate="no">onlineCyber</span>
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <Alert variant="destructive">
              <MapPinOffIcon aria-hidden="true" />
              <AlertTitle>Session terminated</AlertTitle>
              <AlertDescription>{geoBlockedReason}</AlertDescription>
            </Alert>
          </CardContent>
          <CardFooter>
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                router.push("/admin/login");
                router.refresh();
              }}
            >
              Return to Sign In
            </Button>
          </CardFooter>
        </Card>
      </main>
    );
  }

  if (
    notifications.initialized &&
    notifications.supported &&
    !notifications.subscribed
  ) {
    const isDenied = notifications.permission === "denied";
    return (
      <main className="flex min-h-screen items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md">
          <CardHeader className="border-b pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                {isDenied ? (
                  <BellOffIcon className="size-4" aria-hidden="true" />
                ) : (
                  <BellIcon className="size-4" aria-hidden="true" />
                )}
              </div>
              <div>
                <CardTitle className="text-balance">
                  <h1>
                    {isDenied
                      ? "Browser Alerts Blocked"
                      : "Enable Browser Alerts"}
                  </h1>
                </CardTitle>
                <CardDescription>
                  Notifications are required for{" "}
                  <span translate="no">onlineCyber</span> staff
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">
              {isDenied
                ? "Notifications are currently blocked for this site. Allow notifications in your browser settings, then reload this page to access the terminal."
                : "Allow browser notifications so new customer work requests alert you immediately, even when you are on another tab or app."}
            </p>
          </CardContent>
          <CardFooter className="flex flex-col gap-2">
            {isDenied ? (
              <Button
                type="button"
                className="w-full"
                onClick={() => window.location.reload()}
              >
                Reload Page
              </Button>
            ) : (
              <Button
                type="button"
                className="w-full"
                disabled={notifications.busy}
                onClick={() => void notifications.enable()}
              >
                {notifications.busy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <BellIcon data-icon="inline-start" aria-hidden="true" />
                )}
                Enable Alerts to Continue
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
            >
              Sign Out
            </Button>
          </CardFooter>
        </Card>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#admin-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:ring-3 focus:ring-ring/50 focus:outline-none"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-2 px-3 sm:h-auto sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-2xs">
              <PrinterIcon className="size-4" aria-hidden="true" />
            </div>
            <div className="flex min-w-0 flex-col">
              <h1
                translate="no"
                className="truncate font-heading text-sm font-semibold tracking-tight"
              >
                <span className="sm:hidden">onlineCyber</span>
                <span className="hidden sm:inline">
                  onlineCyber Staff Terminal
                </span>
              </h1>
              <p className="truncate text-xs text-muted-foreground">
                {staff.username}
                <span aria-hidden="true"> · </span>
                <span className="capitalize">{staff.role}</span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {shop ? (
              <label
                htmlFor="header-shop-toggle"
                className={cn(
                  "flex h-8 cursor-pointer items-center gap-2 rounded-full border px-2.5 text-xs transition-colors select-none has-disabled:cursor-progress sm:gap-2.5 sm:rounded-lg sm:px-3 sm:text-sm",
                  shop.is_open
                    ? "border-success/30 bg-success/8"
                    : "border-border bg-muted/40"
                )}
              >
                <Switch
                  id="header-shop-toggle"
                  checked={shop.is_open}
                  disabled={togglingShop}
                  onCheckedChange={() => void handleQuickToggleShop()}
                  className="data-checked:bg-success"
                />
                <span
                  aria-live="polite"
                  className={cn(
                    "font-medium sm:min-w-[5.5rem]",
                    shop.is_open ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  <span className="sm:hidden">
                    {shop.is_open ? "Open" : "Closed"}
                  </span>
                  <span className="hidden sm:inline">
                    {shop.is_open ? "Shop Open" : "Shop Closed"}
                  </span>
                </span>
              </label>
            ) : shopLoading ? (
              <Skeleton className="h-8 w-24 rounded-full sm:w-36 sm:rounded-lg" />
            ) : null}

            {notifications.supported ? (
              <Button
                variant="ghost"
                size="sm"
                className="hidden md:inline-flex"
                disabled={
                  notifications.busy || notifications.permission === "denied"
                }
                title={
                  notifications.permission === "denied"
                    ? "Notifications are blocked in browser settings"
                    : notifications.subscribed
                      ? "Mute browser alerts on this device"
                      : "Enable browser alerts for new work"
                }
                onClick={() =>
                  void (notifications.subscribed
                    ? notifications.disable()
                    : notifications.enable())
                }
              >
                {notifications.permission === "denied" ? (
                  <>
                    <BellOffIcon data-icon="inline-start" aria-hidden="true" />
                    Alerts Blocked
                  </>
                ) : notifications.subscribed ? (
                  <>
                    <BellIcon data-icon="inline-start" aria-hidden="true" />
                    Alerts On
                  </>
                ) : (
                  <>
                    <BellIcon data-icon="inline-start" aria-hidden="true" />
                    Enable Alerts
                  </>
                )}
              </Button>
            ) : null}

            <Button
              variant="ghost"
              size="sm"
              aria-label="Sign Out"
              title="Sign Out"
              className="size-8 px-0 sm:w-auto sm:px-2.5"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
            >
              {signingOut ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <LogOutIcon data-icon="inline-start" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">Sign Out</span>
            </Button>
          </div>
        </div>
      </header>

      <main
        id="admin-main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl flex-1 px-3 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:px-6 md:py-6"
      >
        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value) setActiveTab(value);
          }}
          className="gap-4"
        >
          <TabsList className="hidden h-auto min-h-8 w-fit flex-wrap justify-start gap-1 group-data-horizontal/tabs:h-auto md:inline-flex">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <TabsTrigger key={tab.value} value={tab.value}>
                  <Icon data-icon="inline-start" aria-hidden="true" />
                  {tab.label}
                </TabsTrigger>
              );
            })}
          </TabsList>

          <TabsContent value="queue" className="min-w-0">
            <QueueTab
              key={queueAssigneeJump?.nonce ?? 0}
              currentStaff={staff}
              initialAssignee={queueAssigneeJump?.staffId}
            />
          </TabsContent>

          <TabsContent value="services" className="min-w-0">
            <ServicesTab />
          </TabsContent>

          <TabsContent value="shop" className="min-w-0">
            <ShopTab
              key={shop?.updated_at ?? "shop-loading"}
              shop={shop}
              loading={shopLoading}
              error={shopError}
              onShopUpdated={setShop}
              onRefresh={loadShop}
            />
          </TabsContent>

          <TabsContent value="payments" className="min-w-0">
            <PaymentsTab />
          </TabsContent>

          {isOwner ? (
            <TabsContent value="staff" className="min-w-0">
              <StaffTab
                currentStaffId={staff.staffId}
                onInspectStaffQueue={(staffId) => {
                  setQueueAssigneeJump({ staffId, nonce: Date.now() });
                  setActiveTab("queue");
                }}
              />
            </TabsContent>
          ) : null}
        </Tabs>
      </main>

      <nav
        aria-label="Mobile terminal navigation"
        className="pointer-events-none fixed inset-x-0 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-5 md:hidden"
      >
        <div className="pointer-events-auto flex w-full max-w-sm items-center justify-between gap-1.5 rounded-full border border-border/80 bg-popover/95 p-1.5 shadow-lg shadow-foreground/10 ring-1 ring-foreground/5 backdrop-blur-md">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                aria-label={tab.label}
                title={tab.label}
                aria-current={isActive ? "page" : undefined}
                onClick={() => setActiveTab(tab.value)}
                className={cn(
                  "flex h-12 flex-1 items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  isActive
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
