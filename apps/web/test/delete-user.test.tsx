/** Deleting a staff member takes three steps: the button, the consequences, the typed email address (ADR 0035). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { DeleteUserButton } from "../src/routes/delete-user.tsx";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const show = (onDeleted = vi.fn()) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PrefsProvider initialLocale="en">
        <DeleteUserButton user={{ id: "u1", full_name: "Dana Lev" }} onDeleted={onDeleted} />
      </PrefsProvider>
    </QueryClientProvider>,
  );
  return onDeleted;
};

describe("deleting a staff member", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("button, then consequences, then the email typed out; only then is anything deleted", async () => {
    const calls: { method: string; url: string; body: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? "GET", url: String(url), body: (init?.body as string) ?? null });
        if ((init?.method ?? "GET") === "DELETE") return json({ ok: true, sign_in_removed: true });
        return json({ user: { email: "dana@synthetic.test", full_name: "Dana Lev" }, impact: { patients: 3, clinics: 1, message_threads: 0, tablets: 0, last_manager_of: 0 }, handover: [{ id: "h1", full_name: "Yael Bar", patients: 3 }] });
      }),
    );
    const onDeleted = show();
    // Step 1
    fireEvent.click(screen.getByRole("button", { name: "Delete Dana Lev" }));
    // Step 2: what happens, and that it cannot be undone
    await screen.findByText("Step 2 of 3");
    expect(screen.getByText("This cannot be undone")).toBeTruthy();
    expect(screen.getByText(/we cannot retrieve them/)).toBeTruthy();
    expect(screen.getByText(/therapist of 3 patients/)).toBeTruthy();
    expect(screen.getByText(/HIPAA rules require these to be kept/)).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    // Her patients are handed to someone, or the managers are told.
    expect(screen.getByText(/clinic's managers get a message/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Who takes over their 3 patients?"), { target: { value: "h1" } });
    fireEvent.click(screen.getByRole("button", { name: "I understand, continue" }));
    // Step 3: the email address, typed
    await screen.findByText("Step 3 of 3");
    const confirm = screen.getByRole("button", { name: "Delete for good" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    const box = screen.getByLabelText("Email address of the person to delete");
    fireEvent.change(box, { target: { value: "dana@synthetic" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "Dana@Synthetic.test" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("Dana Lev"));
    const del = calls.find((c) => c.method === "DELETE")!;
    expect(del.url).toContain("/v1/staff/u1");
    expect(JSON.parse(del.body!)).toEqual({ confirm: "Dana@Synthetic.test", handover_to: "h1" });
  });

  it("says so when this person is not theirs to delete", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "forbidden" }, 403)));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Delete Dana Lev" }));
    expect(await screen.findByText(/You can't delete this person/)).toBeTruthy();
    expect(screen.queryByText("Step 2 of 3")).toBeNull();
  });
});
