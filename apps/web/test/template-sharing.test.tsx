/** Making a template general: the maker's tick box and where the request stands (ADR 0034). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TemplateDetail } from "@emb/contracts";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { SharingCard, SharingChip } from "../src/routes/protocols/sharing.tsx";

const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PrefsProvider initialLocale="en">{ui}</PrefsProvider>
    </QueryClientProvider>,
  );

describe("template sharing", () => {
  it("a new template is private, and the tick box says what making it general means", () => {
    const onGeneral = vi.fn();
    wrap(<SharingCard general={false} onGeneral={onGeneral} />);
    expect(screen.getByText(/only your organization sees this template/i)).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: "Make this template general" });
    expect((box as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/offered to everyone who uses eMazeBrain/)).toBeTruthy();
    expect(screen.getByText(/system admin goes through it first/)).toBeTruthy();
    fireEvent.click(box);
    expect(onGeneral).toHaveBeenCalledWith(true);
  });

  it("says where a request stands, and that unticking takes it back", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ notes: [{ id: "n1", author_name: "A", by_admin: true, decision: "changes_requested", body: "Say who it is for.", created_at: "2026-12-01T10:00:00Z" }] }), { status: 200, headers: { "content-type": "application/json" } })));
    const existing = { id: "t1", general_status: "changes_requested" } as unknown as TemplateDetail;
    const { rerender } = wrap(<SharingCard existing={existing} general onGeneral={() => undefined} />);
    expect(screen.getAllByText("Changes asked for").length).toBeGreaterThan(0);
    expect(screen.getByText(/Make them and save to put the template forward again/)).toBeTruthy();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <PrefsProvider initialLocale="en">
          <SharingCard existing={existing} general={false} onGeneral={() => undefined} />
        </PrefsProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/takes it back/)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("labels a card by who it is for", () => {
    wrap(
      <>
        <SharingChip tpl={{ clinic_id: "c", general_status: null, visibility: "private", in_my_organization: true }} />
        <SharingChip tpl={{ clinic_id: "c", general_status: "pending", visibility: "private", in_my_organization: true }} />
        <SharingChip tpl={{ clinic_id: "c", general_status: "approved", visibility: "private", in_my_organization: false }} />
        <SharingChip tpl={{ clinic_id: null, general_status: null, visibility: "platform", organization_name: "North" }} />
      </>,
    );
    expect(screen.getByText("Your organization")).toBeTruthy();
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("General")).toBeTruthy();
    expect(screen.getByText("For North")).toBeTruthy();
  });
});
