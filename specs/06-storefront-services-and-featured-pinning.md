06 — Storefront Services Directory & Featured Pinning

1. Landing Page (/) vs. Dedicated Services Page (/services)

Just as token lookup exists both as a quick utility on the landing page and as a dedicated /track page, service browsing is split into two distinct customer surfaces:

Landing Page (/):
- Acts as a quick-entry storefront combining shop status, quick Work Token lookup, and a curated "Featured Services" section.
- The section heading reads "Featured Services" with no "N available" service count label.
- Includes live search across the displayed featured services and a direct "View all" link to /services. If a search matches nothing among featured services, customers are offered both a clear-search action and a direct link to browse all services on /services.

Dedicated Services Page (/services):
- Open customer catalog listing every active service without the landing-page cap.
- Uses the same service cards and /services/[slug] request links as the landing page.
- Includes a search bar with an explicit Search button alongside live filtering, optional delivery-type filters (Digital delivery / Pickup at shop) when both types exist, and a shortcut to /track for customers who already submitted a request.
- Storefront navigation (desktop header, mobile bottom nav "Services" tab, footer "All services" / "Browse services", and "All Services" back links on /services/[slug] and /track) points to /services, while the brand logo returns to /.

2. Featured Services Cap & Selection Behavior

Maximum Featured Slots (6):
- The landing page displays at most 6 services under "Featured Services".

Pinned-First Auto-Fill Rule:
- Active services pinned by staff always appear first.
- If fewer than 6 services are pinned (including when 0 are pinned), the remaining slots up to 6 are automatically filled with other active services in standard catalog order—no special backfill or complex fallback state is needed.
- If fewer than 6 active services exist in total (for example, only 2 or 3 services are configured), whatever active services exist are shown as-is.
- Disabled (inactive) services never appear on the landing page or on /services.

3. Admin Pinning Rules & UI Scope

Pin Limit Enforcement:
- Staff can pin up to 6 services at any time.
- Attempting to pin a 7th service is rejected until an existing pinned service is unpinned.
- Customizing featured services is always a direct pin/unpin action—pin a service to promote it, unpin one to free a slot.

Intentional Placement Only:
- Pinning controls exist exclusively inside the Admin Services workflow and nowhere else (never in the navbar, footer, or unrelated admin sections):
  1. Services List: Each service entry includes a single icon-only pin/unpin button (no text label) for one-click toggling.
  2. Create / Edit Service Form: Includes a "Pin as Featured" toggle so staff can set or change pin status while creating or editing a service.
- Pinning or unpinning a service immediately reflects on the public storefront landing page and /services catalog.
