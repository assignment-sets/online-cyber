# Notification, Live Queue & Staff Coordination — Specification

> **Status:** Implemented / Active Specification  
> **Scope:** `/admin` Terminal (`Admin` & `Owner` roles only). Customer-facing storefront and token-lookup flows are explicitly out of scope.

---

## 1. Core Objectives & Boundaries

1. **Staff-Only Browser Notifications:** Deliver OS/browser-level push notifications via the **Web Push API** (`public/sw.js` + VAPID + `web-push`) to authenticated `Admin` and `Owner` users—even when `/admin` is in a background tab, minimized, or the user is working in another application (e.g., Microsoft Teams).
2. **No In-App Notification Feed:** Do not build an in-app bell/inbox UI; the `/admin` work queue itself is the source of truth, and browser notifications serve purely as external attention triggers.
3. **No Customer Notifications:** Customers track progress exclusively via the Token Lookup flow.
4. **Coupled Pillars:**
   - Event model & Web Push delivery
   - Online staff presence tracking & fan-out
   - Atomic burst protection / anti-spam (`20s` cooldown)
   - Live queue polling (`15s` interval) and job assignment/claiming

---

## 2. Trigger Events

Notifications are driven by an explicit typed dispatcher (`StaffEvent` union) executed asynchronously via Next.js `after()` so customer responses are never delayed or broken by push delivery.

| Event | Trigger Condition | Excluded States |
| :--- | :--- | :--- |
| `WORK_SUBMITTED` (v1 Primary) | A service request transitions into `PENDING` across fast-path creation, upload finalization, or 50% advance checkout. | `INITIATED`, `DRAFT_AWAITING_ADVANCE` (incomplete/unpaid drafts must **never** trigger notifications). |
| Future Events (Extensible) | Typed union/dispatcher supports adding staff events later (e.g., `WORK_ASSIGNED`, `WORK_REASSIGNED`, `WORK_UNASSIGNED`). | — |

---

## 3. Online Presence & Notification Fan-Out

### 3.1 Definition of "Online"
A staff member (`Admin` or `Owner`) is considered **online** when:
- Their `staff_users` account is active (`is_active = true`), **and**
- At least one `/admin` browser tab (`(staff_id, client_id)` in `staff_presence`) has sent a heartbeat within the **`90s` online TTL** (`30s` client heartbeat interval, active even in background tabs).

Notification delivery capability is tracked separately via per-device push subscriptions (`staff_push_subscriptions` keyed by `(staff_id, endpoint)`).

### 3.2 Fan-Out Behavior
- When `WORK_SUBMITTED` fires, the system queries currently online staff (`getOnlineStaff()`) and fans out the Web Push payload to all of their registered browser subscriptions simultaneously (deduplicated by `endpoint`).
- Multiple `Admin` accounts and the `Owner` account may be logged in concurrently; all online, subscribed staff receive the alert.

### 3.3 Presence & Delivery Edge Cases
- **Permission Lifecycle:** `/admin` exposes a minimal header toggle (**Enable Alerts** / **Alerts On** / **Alerts Blocked**) handling `default`, `granted`, `denied`, and unsupported browser states gracefully.
- **Stale / Closed Sessions:** Presence expires automatically after `90s` without a heartbeat, clears immediately via `navigator.sendBeacon` on `pagehide`, and clears best-effort on **Sign Out** (alongside the device's `pushEndpoint`).
- **Expired Push Endpoints:** Push service `404` / `410 Gone` responses automatically prune the stale subscription row.
- **Multi-Tab / Multi-Device:** Per-tab `client_id` prevents closing one tab from marking a staff member offline, while per-device `endpoint` deduplication prevents duplicate pushes across multiple open tabs on the same browser.
- **Clicking a Notification:** Focuses an existing `/admin` tab (triggering an immediate queue resync) or opens `/admin`.

---

## 4. Burst Protection & Anti-Spam (`20s` Cooldown)

Under high load, traffic spikes, or automated submission bursts:
- **No Unbounded Spam:** The system must **not** fire $N$ separate browser notifications to every online `Admin` and `Owner` for $N$ rapid requests.
- **Atomic Leading + Trailing Coalescing:** Backed by Postgres row-locking RPCs (`claim_staff_notification_dispatch` & `flush_staff_notification_dispatch`) on `staff_notification_state` with a **`20s` cooldown**:
  - **Leading edge:** The first `WORK_SUBMITTED` after a quiet period dispatches immediately (`"New Work Request"` with token + service name).
  - **Within `20s` cooldown:** Subsequent arrivals increment `pending_count` without firing individual pushes; the first suppressed arrival waits the remaining cooldown and flushes a single summary push (`"<N> New Work Requests"`).
- **OS Notification Collapsing:** Service Worker notifications use `tag: "work-submitted"` with `renotify: true` so OS notification centers replace/update the alert cleanly instead of stacking duplicates.

---

## 5. Live Work Queue Sync (No Manual Refresh)

- **Automatic Background Polling (`15s`):** `QueueTab` polls `/api/admin/requests` every `15s` silently (no skeleton flicker), keeping committed search/date filters isolated from draft form inputs and guarding against stale responses with `AbortController` + monotonic sequence numbers.
- **Failure & Auth Handling:** Transient errors preserve existing rows and display `Sync paused · retrying…` with exponential backoff up to `60s`; `401` responses halt polling.
- **Reconnect / Tab-Wake Recovery:** Polling pauses while the tab is `hidden` and immediately triggers a silent resync on `visibilitychange` (`visible`) and `window` `online` events.

---

## 6. Work Assignment & Claiming (Anti-Duplication)

Because multiple `Admin` accounts and the `Owner` receive notifications and view the same live queue:

1. **Claim / Self-Assign:** Staff can claim an unassigned request, and the `Owner` can assign/reassign requests to specific staff members.
2. **Immediate Queue Visibility:** Assignee badges are visible in the live queue across all terminals so no two staff members duplicate work on the same token.
3. **Concurrency / Race Condition Safety:** Atomic conditional updates enforce first-writer-wins semantics and return `409 Conflict` on concurrent claim races.
4. **Release / Reassignment:** Staff can release a claimed job back to the unassigned pool (reverting `IN_PROGRESS` -> `PENDING`) or reassign it as needed.
