# Notification, Live Queue & Staff Coordination — Specification

> **Status:** Draft / Requirements Capture (Behavioral Spec — implementation details TBD)  
> **Scope:** `/admin` Terminal (`Admin` & `Owner` roles only). Customer-facing storefront and token-lookup flows are explicitly out of scope.

---

## 1. Core Objectives & Boundaries

1. **Staff-Only Browser Notifications:** Deliver OS/browser-level push notifications via the Browser Notification API to authenticated `Admin` and `Owner` users—even when `/admin` is in a background tab, minimized, or the user is working in another application (e.g., Microsoft Teams).
2. **No In-App Notification Feed:** Do not build an in-app bell/inbox UI; the `/admin` work queue itself is the source of truth, and browser notifications serve purely as external attention triggers.
3. **No Customer Notifications:** Customers track progress exclusively via the Token Lookup flow.
4. **Coupled Prerequisites:** A notification system without live queue updates and work claiming causes duplicate effort and missed jobs. This spec therefore covers four coupled pillars:
   - Event model & browser notification delivery
   - Online staff presence tracking & fan-out
   - Burst/spam protection
   - Live queue syncing and job assignment/claiming

---

## 2. Trigger Events

Notifications must be driven by explicit, well-defined domain events rather than ad-hoc triggers.

| Event | Trigger Condition | Excluded States |
| :--- | :--- | :--- |
| `WORK_SUBMITTED` (v1 Primary) | A service request transitions into `PENDING` (uploads finalized and any required advance payment settled). | `INITIATED`, `DRAFT_AWAITING_ADVANCE` (incomplete/unpaid drafts must **never** trigger notifications). |
| Future Events (Extensible) | Schema/dispatcher should support additional staff events later (e.g., `WORK_ASSIGNED`, `WORK_REASSIGNED`, `WORK_UNASSIGNED`). | — |

---

## 3. Online Presence & Notification Fan-Out

### 3.1 Definition of "Online"
A staff member (`Admin` or `Owner`) is considered **online** when:
- They hold a valid, authenticated `/admin` session, **and**
- They have an active `/admin` browser client registered as online (e.g., via active session/tab presence or registered push subscription), **and**
- Browser notification permission is `granted` (or tracked separately from delivery capability so presence remains accurate).

### 3.2 Fan-Out Behavior
- When `WORK_SUBMITTED` fires, the system must **fan out** the notification to **all** currently online `Admin` and `Owner` accounts simultaneously.
- Multiple `Admin` accounts and the `Owner` account may be logged in concurrently; all eligible online staff must be notified.

### 3.3 Presence & Delivery Edge Cases
- **Permission Lifecycle:** Prompt/allow staff to grant browser notification permission explicitly; handle `default`, `granted`, and `denied` states gracefully without breaking the `/admin` UI.
- **Stale / Closed Sessions:** Presence must expire when a tab/browser closes, network drops, or the staff session expires/logs out (so offline staff are not treated as online targets).
- **Multi-Tab / Multi-Device:** A single staff user with multiple open `/admin` tabs or devices should not receive broken presence state or redundant identical notification spam.
- **Clicking a Notification:** Focusing/opening the notification should bring the `/admin` terminal (and relevant request, if applicable) into focus.

---

## 4. Burst Protection & Anti-Spam (High Scale / Abuse)

Under normal traffic, individual `WORK_SUBMITTED` notifications are expected. Under high load, sudden traffic spikes, or malicious/automated submission bursts:
- **No Unbounded Spam:** The system must **not** fire $N$ separate browser notifications to every online `Admin` and `Owner` for $N$ rapid requests.
- **Coalescing / Throttling:** Rapidly arriving `WORK_SUBMITTED` events within a short window must be throttled, debounced, or coalesced into a summary/batch notification (e.g., *"5 new work requests in queue"*), while ensuring at least one timely alert is delivered at the start of a burst and no new work goes silently unannounced after the burst settles.
- **Per-Target / Global Rate Bounds:** Notification fan-out must enforce rate bounds so neither staff devices nor backend/push channels are overwhelmed.

---

## 5. Live Work Queue Sync (No Manual Refresh)

- **Automatic Pulling / Syncing:** The `/admin` work queue must **never** require manual page refresh to surface new `PENDING` requests.
- **Real-Time State Propagation:** Newly submitted `PENDING` requests, assignment changes, and status transitions (`IN_PROGRESS`, `COMPLETED`, `CANCELED`) must automatically propagate to all open `/admin` terminals.
- **Reconnect / Tab-Wake Recovery:** If a client loses connectivity or wakes from background sleep, it must resynchronize missed queue updates automatically.

---

## 6. Work Assignment & Claiming (Anti-Duplication)

Because multiple `Admin` accounts and the `Owner` receive notifications and view the same live queue:

1. **Claim / Self-Assign:** A staff member must be able to mark a request as claimed/assigned to themselves (e.g., *"I'm doing this"*)—and optionally reassign/release it.
2. **Immediate Queue Visibility:** The assigned staff member's identity must be visible to all other `Admin` and `Owner` users in the live queue so no two staff members process the same token simultaneously.
3. **Concurrency / Race Condition Safety:** If two staff members attempt to claim the same unclaimed request concurrently, the backend must enforce atomic first-writer-wins semantics and reject/notify the second caller with the current assignee rather than silently overwriting.
4. **Release / Reassignment Edge Cases:**
   - Staff must be able to unclaim/release a request back to the unassigned pool or reassign it to another staff member if they cannot complete it.
   - Assignment state should integrate cleanly with job status (`PENDING` -> `IN_PROGRESS` -> `COMPLETED` / `CANCELED`).
