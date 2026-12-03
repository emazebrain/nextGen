/** Deleting a patient's record: started inside the record, consequences shown, the child's full name typed (ADR 0036). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PatientDetail } from "@emb/contracts";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { DeletePatientDialog, DeletionBanner, type DeletionState } from "../src/routes/patients/delete-record.tsx";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const patient = { id: "p1", given_name: "Noa", family_name: "Synthetic", date_of_birth: "2017-03-04", archived: false, guardians: [{ full_name: "Tal Synthetic" }], care_team: [] } as unknown as PatientDetail;
const impact = { sessions: 12, consents: 2, guardians: 1, portal_accounts: 1, protocols: 1, reports: 1, messages: 0, empty_record: false };
const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PrefsProvider initialLocale="en">
        <MemoryRouter>{ui}</MemoryRouter>
      </PrefsProvider>
    </QueryClientProvider>,
  );

describe("deleting a patient's record", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows which child and what is kept, and sends nothing until the full name is typed", async () => {
    const calls: { method: string; url: string; body: string | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? "GET", url: String(url), body: (init?.body as string) ?? null });
      return json({ status: "approved" });
    }));
    const onClose = vi.fn();
    wrap(<DeletePatientDialog patient={patient} state={{ role: "manager", impact, request: null }} onClose={onClose} />);
    expect(screen.getByText("Step 2 of 3")).toBeTruthy();
    expect(screen.getByText("Tal Synthetic")).toBeTruthy();
    expect(screen.getByText(/12 session results/)).toBeTruthy();
    expect(screen.getByText(/can cancel the deletion/)).toBeTruthy();
    expect(screen.queryByText(/created by mistake/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "I understand, continue" }));
    const go = screen.getByRole("button", { name: "Delete record" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Child's full name"), { target: { value: "Noa" } });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Child's full name"), { target: { value: "  noa   synthetic " } });
    expect(go.disabled).toBe(false);
    expect(calls).toHaveLength(0);
    fireEvent.click(go);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toContain("/v1/patients/p1/deletion");
    expect(JSON.parse(calls[0]!.body!)).toEqual({ confirm: "noa   synthetic" });
  });

  it("a therapist asks rather than deletes; a manager may erase an empty record made by mistake", () => {
    const { unmount } = wrap(<DeletePatientDialog patient={patient} state={{ role: "therapist", impact, request: null }} onClose={() => {}} />);
    expect(screen.getByText(/goes to a clinic manager/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I understand, continue" }));
    expect(screen.getByRole("button", { name: "Ask a manager to delete" })).toBeTruthy();
    unmount();
    wrap(<DeletePatientDialog patient={patient} state={{ role: "manager", impact: { ...impact, sessions: 0, consents: 0, reports: 0, empty_record: true }, request: null }} onClose={() => {}} />);
    fireEvent.click(screen.getByLabelText(/created by mistake/));
    fireEvent.click(screen.getByRole("button", { name: "I understand, continue" }));
    expect(screen.getByRole("button", { name: "Erase record now" })).toBeTruthy();
    expect(screen.getByText("This cannot be undone")).toBeTruthy();
  });

  it("the banner lets a manager decide a request, and only tells the requester to wait", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${String(url).replace(/^.*\/v1/, "")} ${init?.body as string}`);
      return json({ ok: true });
    }));
    const request: DeletionState["request"] = { status: "requested", reason: "Family asked", requested_at: "2026-12-01T10:00:00Z", closes_on: null, requested_by_name: "Dana Lev", mine: false, closed_for_good: false };
    const { unmount } = wrap(<DeletionBanner patient={patient} state={{ role: "therapist", impact: null, request: { ...request, mine: true } }} />);
    expect(screen.getByText(/Waiting for a clinic manager/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve deletion" })).toBeNull();
    unmount();
    wrap(<DeletionBanner patient={patient} state={{ role: "manager", impact: null, request }} />);
    expect(screen.getByText("Dana Lev asked to delete this record")).toBeTruthy();
    expect(screen.getByText("Reason: Family asked")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(calls).toEqual(['POST /patients/p1/deletion/decide {"approve":false}']));
  });
});
