import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLoginForm } from "../admin-login-form";
import { AdminTerminal } from "../admin-terminal";
import { PaymentsTab } from "../payments-tab";
import { QUEUE_POLL_INTERVAL_MS, QueueTab } from "../queue-tab";
import { ServicesTab } from "../services-tab";
import { StaffTab } from "../staff-tab";

const pushMock = vi.fn<(href: string) => void>();
const refreshMock = vi.fn<() => void>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
  }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Admin & Owner Terminal UI", () => {
  beforeEach(() => {
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hides the Staff tab when staff.role is admin and shows it when staff.role is owner", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/shop")) {
        return jsonResponse({
          shop: {
            id: 1,
            is_open: true,
            phone: "+91 9876543210",
            whatsapp: "+91 9876543210",
            email: "desk@onlinecyber.test",
            address: "Main Market Road",
            closed_notice: "Currently closed.",
            updated_at: "2026-11-26T10:00:00.000Z",
          },
        });
      }
      if (url.startsWith("/api/admin/requests")) {
        return jsonResponse({ requests: [] });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <AdminTerminal
        staff={{
          staffId: "staff-admin-1",
          username: "desk_admin",
          role: "admin",
        }}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByText("onlineCyber Staff Terminal")
      ).toBeInTheDocument();
    });

    expect(
      screen.getByRole("tab", { name: "Work Queue" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Services & Pricing" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Shop & Contact" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Payments & Tokens" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Staff" })
    ).not.toBeInTheDocument();

    rerender(
      <AdminTerminal
        staff={{
          staffId: "staff-owner-1",
          username: "shop_owner",
          role: "owner",
        }}
      />
    );

    expect(screen.getByRole("tab", { name: "Staff" })).toBeInTheDocument();
  });

  it("AdminLoginForm submits credentials, displays error alert on 401, and redirects on 200", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ error: "Invalid username or password." }, 401)
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            staff: {
              id: "staff-1",
              username: "owner1",
              role: "owner",
            },
          },
          200
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminLoginForm />);

    await user.type(screen.getByLabelText("Username"), "owner1");
    await user.type(screen.getByLabelText("Password"), "wrongpass");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Invalid username or password."
      );
    });
    expect(pushMock).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Password"));
    await user.type(screen.getByLabelText("Password"), "correctpass123");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/admin");
      expect(refreshMock).toHaveBeenCalledTimes(1);
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/login",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          username: "owner1",
          password: "correctpass123",
        }),
      })
    );
  });

  it("QueueTab Cancel dialog enforces a non-empty cancellation reason before calling the status endpoint", async () => {
    const user = userEvent.setup();
    const sampleRequest = {
      id: "req-101",
      token: "CYB-9042",
      service_id: "svc-1",
      service_snapshot: {
        name: "PAN Card Correction",
        isCollectibleOnline: false,
      },
      status: "PENDING",
      form_data: { full_name: "Aarav Sharma" },
      customer_phone: "+91 9876543210",
      customer_email: "aarav@example.com",
      customer_note: "Call before printing",
      total_amount_paise: 15000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: "requests/req-101",
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T10:00:00.000Z",
    };

    const statusPatchSpy = vi.fn<(body: unknown) => void>();

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
        if (url === "/api/admin/requests") {
          return jsonResponse({ requests: [sampleRequest] });
        }
        if (url === "/api/admin/requests/req-101") {
          return jsonResponse({
            request: sampleRequest,
            inputFiles: [],
            outputFiles: [],
            payments: [],
          });
        }
        if (
          url === "/api/admin/requests/req-101/status" &&
          init?.method === "PATCH"
        ) {
          statusPatchSpy(JSON.parse(String(init.body)));
          return jsonResponse({
            request: {
              ...sampleRequest,
              status: "CANCELED",
              cancellation_reason: "Blurry scan uploaded",
            },
          });
        }
        return jsonResponse({});
      }
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await waitFor(() => {
      expect(screen.getByText("CYB-9042")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Inspect" }));

    await waitFor(() => {
      expect(screen.getByText("Token CYB-9042")).toBeInTheDocument();
    });

    await user.click(
      screen.getByRole("button", { name: "Cancel / Reject" })
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Cancel / Reject Request" })
      ).toBeInTheDocument();
    });

    // Submitting with empty reason must fail client-side validation and NOT hit PATCH /status
    await user.click(
      screen.getByRole("button", { name: "Confirm Cancellation" })
    );

    expect(
      screen.getByText("Cancellation reason must be at least 3 characters.")
    ).toBeInTheDocument();
    expect(statusPatchSpy).not.toHaveBeenCalled();

    // Entering a valid reason should call PATCH /api/admin/requests/req-101/status
    await user.type(
      screen.getByLabelText("Cancellation Reason"),
      "Blurry scan uploaded"
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm Cancellation" })
    );

    await waitFor(() => {
      expect(statusPatchSpy).toHaveBeenCalledWith({
        status: "CANCELED",
        cancellationReason: "Blurry scan uploaded",
      });
    });
  });

  it("QueueTab renders Initiated (Uploading) badge and disables workflow actions in RequestDetailSheet", async () => {
    const user = userEvent.setup();
    const initiatedRequest = {
      id: "req-init-1",
      token: null,
      service_id: "svc-1",
      service_snapshot: {
        name: "Passport Photo & Print",
        isCollectibleOnline: true,
      },
      status: "INITIATED",
      form_data: { full_name: "Priya Sen" },
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 12000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: "requests/req-init-1",
      terminal_at: null,
      files_expire_at: "2026-11-27T10:00:00.000Z",
      files_purged_at: null,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T10:00:00.000Z",
    };

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/requests/req-init-1")) {
        return jsonResponse({
          request: initiatedRequest,
          inputFiles: [],
          outputFiles: [],
          payments: [],
        });
      }
      if (url.startsWith("/api/admin/requests")) {
        return jsonResponse({ requests: [initiatedRequest] });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await waitFor(() => {
      expect(screen.getByText("Initiated (Uploading)")).toBeInTheDocument();
    });
    expect(screen.getByText("Uploading Files")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Inspect" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          /Customer started submitting this request; file uploads have not finalized yet\./i
        )
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("button", { name: "Start Work" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Mark Completed" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Upload Deliverable(s)")
    ).not.toBeInTheDocument();
  });

  it("QueueTab silently polls for new PENDING requests without skeleton flicker", async () => {
    vi.useFakeTimers();

    const makeRequest = (id: string, token: string, serviceName: string) => ({
      id,
      token,
      service_id: "svc-1",
      service_snapshot: { name: serviceName, isCollectibleOnline: false },
      status: "PENDING",
      form_data: {},
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 5000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: `requests/${id}`,
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T10:00:00.000Z",
    });

    const firstReq = makeRequest("req-1", "OC-FIRST1", "Xerox Job");
    const secondReq = makeRequest("req-2", "OC-NEW222", "PAN Printout");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ requests: [firstReq] }))
      .mockResolvedValueOnce(jsonResponse({ requests: [secondReq, firstReq] }));
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText("OC-FIRST1")).toBeInTheDocument();
    expect(screen.queryByText("OC-NEW222")).not.toBeInTheDocument();
    expect(screen.getByText(/Updated/i)).toBeInTheDocument();

    // Advance by one poll interval and verify silent update without loading skeleton
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("OC-NEW222")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Loading work queue")
    ).not.toBeInTheDocument();
  });

  it("QueueTab isolates draft search inputs from background polling until Filter is submitted", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ requests: [] })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.change(screen.getByLabelText("Token, Phone, or Email"), {
      target: { value: "OC-DRAFT" },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/requests",
      expect.objectContaining({ cache: "no-store" })
    );
  });

  it("QueueTab preserves rows with a sync warning on transient poll error and recovers with backoff", async () => {
    vi.useFakeTimers();

    const existingReq = {
      id: "req-keep-1",
      token: "OC-KEEP1",
      service_id: "svc-1",
      service_snapshot: { name: "Lamination", isCollectibleOnline: false },
      status: "PENDING",
      form_data: {},
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 3000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: "requests/req-keep-1",
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T10:00:00.000Z",
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ requests: [existingReq] }))
      .mockResolvedValueOnce(jsonResponse({ error: "Temporary outage" }, 500))
      .mockResolvedValueOnce(jsonResponse({ requests: [existingReq] }));
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText("OC-KEEP1")).toBeInTheDocument();

    // First background poll fails silently -> keep rows + show sync warning
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("OC-KEEP1")).toBeInTheDocument();
    expect(screen.getByText("Sync paused · retrying…")).toBeInTheDocument();
    expect(screen.queryByText("Failed to load queue")).not.toBeInTheDocument();

    // Backoff after 1 failure is 2x interval; should not retry at 1x
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // At 2x interval, recovery poll succeeds and clears the warning
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS);
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      screen.queryByText("Sync paused · retrying…")
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Updated/i)).toBeInTheDocument();
  });

  it("QueueTab pauses polling when hidden and resyncs immediately when visible", async () => {
    vi.useFakeTimers();

    let visibilityState: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibilityState
    );

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ requests: [] })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Tab goes to background -> timer is cleared and no polls run while hidden
    visibilityState = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Tab becomes visible -> immediately triggers a silent resync
    visibilityState = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("QueueTab displays assignee badges, supports inline Claim with 409 handling, and gates RequestDetailSheet actions by role", async () => {
    const user = userEvent.setup();
    const adminStaff = {
      staffId: "staff-admin-1",
      username: "alice",
      role: "admin" as const,
    };

    const unassignedReq = {
      id: "req-unassigned",
      token: "OC-UNAS1",
      service_id: "svc-1",
      service_snapshot: { name: "PAN Print", isCollectibleOnline: false },
      status: "PENDING",
      form_data: {},
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 5000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: "requests/req-unassigned",
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      assigned_staff_id: null,
      assigned_by_staff_id: null,
      assigned_at: null,
      assigned_staff: null,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T10:00:00.000Z",
    };

    const otherAssignedReq = {
      ...unassignedReq,
      id: "req-other",
      token: "OC-OTHR2",
      status: "IN_PROGRESS",
      assigned_staff_id: "staff-admin-2",
      assigned_by_staff_id: "staff-admin-2",
      assigned_at: "2026-11-26T10:05:00.000Z",
      assigned_staff: {
        id: "staff-admin-2",
        username: "bob",
        role: "admin" as const,
      },
    };

    let claimed = false;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === "/api/admin/requests") {
        const list = claimed
          ? [
              {
                ...unassignedReq,
                assigned_staff_id: adminStaff.staffId,
                assigned_staff: {
                  id: adminStaff.staffId,
                  username: adminStaff.username,
                  role: "admin",
                },
              },
              otherAssignedReq,
            ]
          : [unassignedReq, otherAssignedReq];
        return jsonResponse({ requests: list });
      }
      if (url === "/api/admin/requests?assignee=ME") {
        return jsonResponse({
          requests: [
            {
              ...unassignedReq,
              assigned_staff_id: adminStaff.staffId,
              assigned_staff: {
                id: adminStaff.staffId,
                username: adminStaff.username,
                role: "admin",
              },
            },
          ],
        });
      }
      if (
        url === "/api/admin/requests/req-unassigned/assignment" &&
        init?.method === "PATCH"
      ) {
        claimed = true;
        return jsonResponse({
          request: {
            ...unassignedReq,
            assigned_staff_id: adminStaff.staffId,
            assigned_by_staff_id: adminStaff.staffId,
            assigned_at: "2026-11-26T10:10:00.000Z",
            assigned_staff: {
              id: adminStaff.staffId,
              username: adminStaff.username,
              role: "admin",
            },
          },
        });
      }
      if (url === "/api/admin/requests/req-unassigned") {
        return jsonResponse({
          request: claimed
            ? {
                ...unassignedReq,
                assigned_staff_id: adminStaff.staffId,
                assigned_staff: {
                  id: adminStaff.staffId,
                  username: adminStaff.username,
                  role: "admin",
                },
              }
            : unassignedReq,
          inputFiles: [],
          outputFiles: [],
          payments: [],
        });
      }
      if (url === "/api/admin/requests/req-other") {
        return jsonResponse({
          request: otherAssignedReq,
          inputFiles: [],
          outputFiles: [],
          payments: [],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab currentStaff={adminStaff} />);

    await waitFor(() => {
      expect(screen.getByText("OC-UNAS1")).toBeInTheDocument();
    });
    expect(screen.getByText("bob")).toBeInTheDocument();

    // Open unassigned request in sheet -> Start Work & Mark Completed are disabled with tooltip disclosure
    const inspectButtons = screen.getAllByRole("button", { name: "Inspect" });
    await user.click(inspectButtons[0]);

    await waitFor(() => {
      expect(screen.getByText("Token OC-UNAS1")).toBeInTheDocument();
    });
    const startWorkBtn = screen.getByRole("button", { name: "Start Work" });
    expect(startWorkBtn).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Mark Completed" })
    ).toBeDisabled();
    await user.hover(startWorkBtn.parentElement!);
    await waitFor(() => {
      expect(screen.getByText("Claim or assign first")).toBeInTheDocument();
    });

    // Admin claims the task from the sheet -> Start Work becomes enabled & Release appears
    await user.click(screen.getByRole("button", { name: "Claim" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Release" })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Start Work" })).toBeEnabled();

    // Close sheet and verify queue shows "You" badge
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.getByText("You")).toBeInTheDocument();
    });

    // Open bob's request as admin -> actions disabled with tooltip, no Release/Take Over buttons
    const refreshedInspectButtons = screen.getAllByRole("button", {
      name: "Inspect",
    });
    await user.click(refreshedInspectButtons[1]);

    await waitFor(() => {
      expect(screen.getByText("Token OC-OTHR2")).toBeInTheDocument();
    });
    const markCompletedBtn = screen.getByRole("button", {
      name: "Mark Completed",
    });
    expect(markCompletedBtn).toBeDisabled();
    await user.hover(markCompletedBtn.parentElement!);
    await waitFor(() => {
      expect(screen.getByText("Assigned to bob")).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "Release" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Take Over" })
    ).not.toBeInTheDocument();
  });

  it("QueueTab allows owner to view Assign/Take Over controls and handles 409 conflict on inline Claim", async () => {
    const user = userEvent.setup();
    const ownerStaff = {
      staffId: "staff-owner-1",
      username: "boss",
      role: "owner" as const,
    };

    const req1 = {
      id: "req-1",
      token: "OC-RACE1",
      service_id: "svc-1",
      service_snapshot: { name: "Aadhaar Print", isCollectibleOnline: false },
      status: "PENDING",
      form_data: {},
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 5000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: "requests/req-1",
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      assigned_staff_id: null,
      assigned_by_staff_id: null,
      assigned_at: null,
      assigned_staff: null,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T10:00:00.000Z",
    };

    let raceResolved = false;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === "/api/admin/staff") {
        return jsonResponse({
          staff: [
            {
              id: ownerStaff.staffId,
              username: "boss",
              role: "owner",
              is_active: true,
              created_at: "2026-11-26T09:00:00.000Z",
              created_by: null,
            },
            {
              id: "staff-admin-1",
              username: "alice",
              role: "admin",
              is_active: true,
              created_at: "2026-11-26T09:00:00.000Z",
              created_by: ownerStaff.staffId,
            },
          ],
        });
      }
      if (url === "/api/admin/requests") {
        return jsonResponse({
          requests: [
            raceResolved
              ? {
                  ...req1,
                  assigned_staff_id: "staff-admin-1",
                  assigned_staff: {
                    id: "staff-admin-1",
                    username: "alice",
                    role: "admin",
                  },
                }
              : req1,
          ],
        });
      }
      if (
        url === "/api/admin/requests/req-1/assignment" &&
        init?.method === "PATCH"
      ) {
        raceResolved = true;
        return jsonResponse(
          {
            error: "This request is already assigned to alice.",
            code: "ALREADY_ASSIGNED",
            currentAssignee: {
              id: "staff-admin-1",
              username: "alice",
              role: "admin",
            },
          },
          409
        );
      }
      if (url === "/api/admin/requests/req-1") {
        return jsonResponse({
          request: {
            ...req1,
            assigned_staff_id: "staff-admin-1",
            assigned_staff: {
              id: "staff-admin-1",
              username: "alice",
              role: "admin",
            },
          },
          inputFiles: [],
          outputFiles: [],
          payments: [],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab currentStaff={ownerStaff} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Claim" })).toBeInTheDocument();
    });

    // Clicking Claim hits 409 Conflict -> silently reloads queue and shows "alice"
    await user.click(screen.getByRole("button", { name: "Claim" }));

    await waitFor(() => {
      expect(screen.getByText("alice")).toBeInTheDocument();
    });

    // Owner opens sheet on alice's request -> sees Take Over, Reassign, and Release
    await user.click(screen.getByRole("button", { name: "Inspect" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Take Over" })
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Release" })).toBeInTheDocument();
    expect(
      screen.getByLabelText("Reassign request")
    ).toBeInTheDocument();
  });

  it("QueueTab shows green/yellow/red age indicators on active rows, hides on terminal rows, and supports Idle Time filter", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const makeRow = (
      id: string,
      token: string,
      status: string,
      hoursAgo: number
    ) => ({
      id,
      token,
      service_id: "svc-1",
      service_snapshot: { name: "Xerox", isCollectibleOnline: false },
      status,
      form_data: {},
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 5000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: `requests/${id}`,
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      assigned_staff_id: null,
      assigned_by_staff_id: null,
      assigned_at: null,
      assigned_staff: null,
      created_at: new Date(now - hoursAgo * 3600_000).toISOString(),
      updated_at: new Date(now - hoursAgo * 3600_000).toISOString(),
    });

    const freshReq = makeRow("req-fresh", "OC-FRESH", "PENDING", 1);
    const agingReq = makeRow("req-aging", "OC-AGING", "IN_PROGRESS", 5);
    const staleReq = makeRow("req-stale", "OC-STALE", "PENDING", 16);
    const doneReq = makeRow("req-done", "OC-DONE1", "COMPLETED", 24);

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === "/api/admin/requests?age=STALE") {
        return jsonResponse({ requests: [staleReq] });
      }
      if (url.startsWith("/api/admin/requests")) {
        return jsonResponse({
          requests: [freshReq, agingReq, staleReq, doneReq],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab />);

    await waitFor(() => {
      expect(screen.getByText("OC-FRESH")).toBeInTheDocument();
    });

    expect(screen.getByText("1h")).toHaveClass("text-success");
    expect(screen.getByText("5h")).toHaveClass("text-warning");
    expect(screen.getByText("16h")).toHaveClass("text-destructive");
    expect(screen.queryByText("1d")).not.toBeInTheDocument();

    // Filter by Idle Time -> Stale (12h+)
    await user.click(screen.getByLabelText("Idle Time"));
    await user.click(await screen.findByText("Stale (12h+)"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/requests?age=STALE",
        expect.anything()
      );
    });
    expect(screen.queryByText("OC-FRESH")).not.toBeInTheDocument();
    expect(screen.getByText("OC-STALE")).toBeInTheDocument();
  });

  it("StaffTab renders Staff Workload dashboard with period filter and jumps to filtered Work Queue on View", async () => {
    const user = userEvent.setup();
    const onInspectStaffQueue = vi.fn<(staffId: string) => void>();

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === "/api/admin/staff") {
        return jsonResponse({
          staff: [
            {
              id: "owner-1",
              username: "boss",
              role: "owner",
              is_active: true,
              created_at: "2026-11-01T10:00:00.000Z",
              created_by: null,
            },
            {
              id: "admin-1",
              username: "alice",
              role: "admin",
              is_active: true,
              created_at: "2026-11-01T10:00:00.000Z",
              created_by: "owner-1",
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/staff/workload?period=month")) {
        return jsonResponse({
          period: "month",
          summary: {
            totalActiveAssigned: 3,
            totalUnassignedActive: 1,
            totalStaleActive: 1,
            idleStaffCount: 1,
            busyStaffCount: 1,
            onlineStaffCount: 1,
            offlineStaffCount: 1,
          },
          workload: [
            {
              staffId: "owner-1",
              username: "boss",
              role: "owner",
              pendingCount: 0,
              inProgressCount: 0,
              activeCount: 0,
              staleCount: 0,
              completedCount: 18,
              loadState: "idle",
              isOnline: true,
              lastSeenAt: "2026-11-30T10:00:00.000Z",
            },
            {
              staffId: "admin-1",
              username: "alice",
              role: "admin",
              pendingCount: 1,
              inProgressCount: 2,
              activeCount: 3,
              staleCount: 1,
              completedCount: 24,
              loadState: "busy",
              isOnline: false,
              lastSeenAt: null,
            },
          ],
        });
      }
      if (url.startsWith("/api/admin/staff/workload")) {
        return jsonResponse({
          period: "today",
          summary: {
            totalActiveAssigned: 3,
            totalUnassignedActive: 1,
            totalStaleActive: 1,
            idleStaffCount: 1,
            busyStaffCount: 1,
            onlineStaffCount: 1,
            offlineStaffCount: 1,
          },
          workload: [
            {
              staffId: "owner-1",
              username: "boss",
              role: "owner",
              pendingCount: 0,
              inProgressCount: 0,
              activeCount: 0,
              staleCount: 0,
              completedCount: 2,
              loadState: "idle",
              isOnline: true,
              lastSeenAt: "2026-11-30T10:00:00.000Z",
            },
            {
              staffId: "admin-1",
              username: "alice",
              role: "admin",
              pendingCount: 1,
              inProgressCount: 2,
              activeCount: 3,
              staleCount: 1,
              completedCount: 4,
              loadState: "busy",
              isOnline: false,
              lastSeenAt: null,
            },
          ],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <StaffTab
        currentStaffId="owner-1"
        onInspectStaffQueue={onInspectStaffQueue}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Staff Workload")).toBeInTheDocument();
      expect(screen.getByText("Idle")).toBeInTheDocument();
    });

    expect(screen.getByText("Busy")).toBeInTheDocument();
    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.getByText("Online Staff")).toBeInTheDocument();
    expect(screen.getByText("Active Load")).toBeInTheDocument();
    expect(screen.getByText("Unassigned Queue")).toBeInTheDocument();
    expect(screen.getByText("Stale (12h+)")).toBeInTheDocument();
    expect(screen.getByText("1 idle")).toBeInTheDocument();
    expect(screen.getByText("Needs attention")).toBeInTheDocument();

    // Switch period to This Month
    await user.click(screen.getByLabelText("Completed count period"));
    await user.click(await screen.findByText("This Month"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/staff/workload?period=month",
        expect.anything()
      );
    });
    expect(screen.getByText("24")).toBeInTheDocument();

    // Clicking View on busy staff jumps to queue filtered by that staff member
    await user.click(screen.getByRole("button", { name: "View" }));
    expect(onInspectStaffQueue).toHaveBeenCalledWith("admin-1");
  });

  it("QueueTab prioritizes online staff ahead of offline staff in owner's Assign to dropdown", async () => {
    const user = userEvent.setup();
    const ownerStaff = {
      staffId: "owner-1",
      username: "boss",
      role: "owner" as const,
    };

    const unassignedReq = {
      id: "req-assign-1",
      token: "OC-PRIO1",
      service_id: "svc-1",
      service_snapshot: { name: "PAN Print", isCollectibleOnline: false },
      status: "PENDING",
      form_data: {},
      customer_phone: "+91 9876543210",
      customer_email: null,
      customer_note: null,
      total_amount_paise: 5000,
      advance_required_paise: 0,
      amount_paid_paise: 0,
      submitted_while_closed: false,
      cancellation_reason: null,
      storage_prefix: "requests/req-assign-1",
      terminal_at: null,
      files_expire_at: null,
      files_purged_at: null,
      assigned_staff_id: null,
      assigned_by_staff_id: null,
      assigned_at: null,
      assigned_staff: null,
      created_at: "2026-11-30T10:00:00.000Z",
      updated_at: "2026-11-30T10:00:00.000Z",
    };

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/staff/workload")) {
        return jsonResponse({
          period: "today",
          summary: {
            totalActiveAssigned: 2,
            totalUnassignedActive: 1,
            totalStaleActive: 0,
            idleStaffCount: 2,
            busyStaffCount: 1,
            onlineStaffCount: 2,
            offlineStaffCount: 1,
          },
          workload: [
            {
              staffId: "owner-1",
              username: "boss",
              role: "owner",
              pendingCount: 0,
              inProgressCount: 0,
              activeCount: 0,
              staleCount: 0,
              completedCount: 1,
              loadState: "idle",
              isOnline: true,
              lastSeenAt: "2026-11-30T10:00:00.000Z",
            },
            {
              staffId: "admin-1",
              username: "alice",
              role: "admin",
              pendingCount: 1,
              inProgressCount: 1,
              activeCount: 2,
              staleCount: 0,
              completedCount: 3,
              loadState: "busy",
              isOnline: true,
              lastSeenAt: "2026-11-30T10:00:00.000Z",
            },
            {
              staffId: "admin-2",
              username: "bob",
              role: "admin",
              pendingCount: 0,
              inProgressCount: 0,
              activeCount: 0,
              staleCount: 0,
              completedCount: 0,
              loadState: "idle",
              isOnline: false,
              lastSeenAt: null,
            },
          ],
        });
      }
      if (url === "/api/admin/requests") {
        return jsonResponse({ requests: [unassignedReq] });
      }
      if (url === "/api/admin/requests/req-assign-1") {
        return jsonResponse({
          request: unassignedReq,
          inputFiles: [],
          outputFiles: [],
          payments: [],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QueueTab currentStaff={ownerStaff} />);

    await waitFor(() => {
      expect(screen.getByText("OC-PRIO1")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Inspect" }));
    await waitFor(() => {
      expect(
        screen.getByLabelText("Assign request to staff")
      ).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Assign request to staff"));
    const options = await screen.findAllByRole("option");
    const optionTexts = options.map((opt) => opt.textContent?.trim() ?? "");

    expect(optionTexts).toEqual([
      "boss (You) · Online · 0 active",
      "alice · Online · 2 active",
      "bob · Offline · 0 active",
    ]);
  });

  it("PaymentsTab filters Failed and User Dropped independently", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === "/api/admin/payments") {
        return jsonResponse({
          payments: [
            {
              id: "pay-failed-1",
              request_id: "req-1",
              payment_type: "balance",
              provider: "cashfree",
              provider_ref: "oc_failed_ref_1",
              amount_paise: 2300,
              status: "FAILED",
              metadata: { payment_status: "FAILED" },
              created_at: "2026-12-05T10:00:00.000Z",
              completed_at: null,
              work_requests: {
                token: "OC-FAIL01",
                customer_phone: "9999999991",
                customer_email: "fail@example.com",
                status: "COMPLETED",
                total_amount_paise: 2300,
                advance_required_paise: 0,
                amount_paid_paise: 0,
                service_snapshot: { name: "Printout" },
              },
            },
            {
              id: "pay-expired-1",
              request_id: "req-3",
              payment_type: "balance",
              provider: "cashfree",
              provider_ref: "oc_expired_ref_1",
              amount_paise: 1500,
              status: "EXPIRED",
              metadata: { order_status: "EXPIRED", payment_status: "EXPIRED" },
              created_at: "2026-12-05T10:02:00.000Z",
              completed_at: null,
              work_requests: {
                token: "OC-EXP01",
                customer_phone: "9999999993",
                customer_email: "exp@example.com",
                status: "COMPLETED",
                total_amount_paise: 1500,
                advance_required_paise: 0,
                amount_paid_paise: 0,
                service_snapshot: { name: "Printout" },
              },
            },
            {
              id: "pay-dropped-1",
              request_id: "req-2",
              payment_type: "balance",
              provider: "cashfree",
              provider_ref: "oc_dropped_ref_1",
              amount_paise: 2600,
              status: "USER_DROPPED",
              metadata: { payment_status: "USER_DROPPED" },
              created_at: "2026-12-05T10:05:00.000Z",
              completed_at: null,
              work_requests: {
                token: "OC-DROP01",
                customer_phone: "9999999992",
                customer_email: "drop@example.com",
                status: "COMPLETED",
                total_amount_paise: 2600,
                advance_required_paise: 0,
                amount_paid_paise: 0,
                service_snapshot: { name: "Printout" },
              },
            },
          ],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PaymentsTab />);

    await waitFor(() => {
      expect(screen.getByText("OC-FAIL01")).toBeInTheDocument();
      expect(screen.getByText("OC-EXP01")).toBeInTheDocument();
      expect(screen.getByText("OC-DROP01")).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Payment Status"));
    const statusOptions = await screen.findAllByRole("option");
    expect(statusOptions.map((opt) => opt.textContent?.trim())).toEqual([
      "All Statuses",
      "Success",
      "Pending",
      "Failed",
      "User Dropped",
    ]);
    await user.click(await screen.findByRole("option", { name: "Failed" }));

    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
    expect(screen.getByText("OC-FAIL01")).toBeInTheDocument();
    expect(screen.getByText("OC-EXP01")).toBeInTheDocument();
    expect(screen.queryByText("OC-DROP01")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Payment Status"));
    await user.click(
      await screen.findByRole("option", { name: "User Dropped" })
    );

    expect(screen.getByText("OC-DROP01")).toBeInTheDocument();
    expect(screen.queryByText("OC-FAIL01")).not.toBeInTheDocument();
    expect(screen.queryByText("OC-EXP01")).not.toBeInTheDocument();
  });

  it("ServicesTab renders icon-only pin button and ServiceEditorDialog includes Pin as Featured switch", async () => {
    const user = userEvent.setup();
    const initialService = {
      id: "svc-1",
      slug: "bulk-print",
      name: "Bulk Print",
      description: "Fast printouts",
      is_active: true,
      is_collectible_online: false,
      is_featured: false,
      base_price_paise: 5000,
      estimated_turnaround: "2 hours",
      display_order: 1,
      form_schema: [],
      pricing_rules: [],
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-01T10:00:00.000Z",
    };

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === "/api/admin/services" && (!init || !init.method)) {
        return jsonResponse({ services: [initialService] });
      }
      if (url === "/api/admin/services/svc-1" && init?.method === "PATCH") {
        return jsonResponse({
          service: { ...initialService, is_featured: true },
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ServicesTab />);

    const pinButton = await screen.findByRole("button", {
      name: "Pin Bulk Print to Featured Services",
    });
    expect(pinButton).toHaveAttribute("aria-pressed", "false");
    // Icon-only button has no visible text label
    expect(pinButton.textContent).toBe("");

    await user.click(pinButton);

    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Unpin Bulk Print from Featured Services",
        })
      ).toHaveAttribute("aria-pressed", "true");
    });

    await user.click(screen.getByRole("button", { name: "Edit" }));

    const pinSwitch = await screen.findByRole("switch", {
      name: "Pin as Featured",
    });
    expect(pinSwitch).toBeChecked();
  });
});
