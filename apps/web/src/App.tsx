import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { authClient } from "./api/auth.ts";
import { useEffect, useRef, useState } from "react";
import { Navigate, Outlet, RouterProvider, createBrowserRouter, createHashRouter, useLocation, useNavigate, type RouteObject } from "react-router";
import { MazeLoader } from "@emb/ui";
import { ApiError } from "./api/http.ts";
import { useMe, type Me } from "./api/queries.ts";
import { PrefsProvider, useT } from "./i18n/index.tsx";
import { ClinicProvider, useClinic } from "./lib/clinic.tsx";
import { DeviceProvider, isInstalled, useOptionalDevice } from "./device/session.tsx";
import { OfflineSignInPage } from "./routes/offline-sign-in.tsx";
import { SetupOfflinePage } from "./routes/setup-offline.tsx";
import { useBundleRefresh } from "./device/refresh.tsx";
import { DevicePage } from "./routes/device.tsx";
import { ForgotPasswordPage, ResetPasswordPage, SetupMfaPage, SignInPage, VerifyPage } from "./routes/auth.tsx";
import { ChangePasswordPage } from "./routes/change-password.tsx";
import { ComingSoonPage, MorePage, NotFoundPage, SettingsPage, TodayPage } from "./routes/pages.tsx";
import { LoadError } from "./routes/shared.tsx";
import { PatientsPage } from "./routes/patients/list.tsx";
import { EditPatientPage, NewPatientPage } from "./routes/patients/form.tsx";
import { PatientFamily, PatientLayout, PatientOverview } from "./routes/patients/detail.tsx";
import { PatientProgress } from "./routes/patients/progress.tsx";
import { ConsentPage } from "./routes/patients/consent.tsx";
import { PublicConsentPage } from "./routes/public-consent.tsx";
import { TeamPage } from "./routes/team.tsx";
import { GamePage, GamePreviewPage, LibraryPage } from "./routes/library.tsx";
import { OpkLibraryPage } from "./routes/opk-library.tsx";
import { AssignPage, ProtocolsPage, TemplateBuilderPage } from "./routes/protocols/pages.tsx";
import { useIdleTimeout } from "./lib/idle.ts";
import { useSignOut } from "./shell/ClinicShell.tsx";
import { ClinicShell } from "./shell/ClinicShell.tsx";
import { SessionPage } from "./session/SessionPage.tsx";
import { VideoEditorPage, VideosAdminPage } from "./routes/admin/videos.tsx";
import { AdminArea } from "./routes/admin/common.tsx";
import { OrgDetailPage, OrganizationsPage } from "./routes/admin/organizations.tsx";
import { OrgFormPage } from "./routes/admin/org-form.tsx";
import { ClinicFormPage } from "./routes/admin/clinic-form.tsx";
import { ClinicDetailPage } from "./routes/admin/clinic-detail.tsx";
import { UserFormPage } from "./routes/admin/user-form.tsx";
import { AppearancePage } from "./routes/admin/appearance.tsx";
import { BillingClinicPage, BillingOverviewPage, BillingPackageEditorPage, BillingPackagesPage } from "./routes/admin/billing.tsx";
import { ChallengePage } from "./routes/admin/challenge/play-list.tsx";
import { ChallengePlayPage } from "./routes/admin/challenge/play.tsx";
import { ChallengeResultsPage } from "./routes/admin/challenge/results.tsx";
import { ClinicalRulesPage } from "./routes/admin/challenge/rules.tsx";
import { RiderSettingsPage } from "./routes/admin/challenge/rider-settings.tsx";
import { RockSettingsPage } from "./routes/admin/challenge/rock-settings.tsx";
import { OnTimeSettingsPage } from "./routes/admin/challenge/ontime-settings.tsx";
import { StarSettingsPage } from "./routes/admin/challenge/star-settings.tsx";
import { SignalSettingsPage } from "./routes/admin/challenge/signal-settings.tsx";
import { CrowdedSettingsPage } from "./routes/admin/challenge/crowded-settings.tsx";
import { SwitchSettingsPage } from "./routes/admin/challenge/switch-settings.tsx";
import { BillingSettingsPage, BillingStatementPage } from "./routes/admin/billing-statements.tsx";
import { ClinicBillingPage, ClinicHomeAccountsPage, ClinicStatementPage } from "./routes/billing.tsx";
import { AppBackground } from "./shell/AppBackground.tsx";
import { ReportsPage } from "./routes/reports.tsx";
import { ManageArea } from "./routes/manage/common.tsx";
import { ManageOverviewPage } from "./routes/manage/overview.tsx";
import { ManageClinicDetailPage } from "./routes/manage/clinic-detail.tsx";
import { ManageClinicFormPage } from "./routes/manage/clinic-form.tsx";
import { ManageStaffFormPage } from "./routes/manage/staff-form.tsx";
import { ManagePatientsPage } from "./routes/manage/patients.tsx";
import { ManagePatientFormPage } from "./routes/manage/patient-form.tsx";
import { ManageCalendarPage } from "./routes/manage/calendar.tsx";
import { ParentShell } from "./routes/parent/shell.tsx";
import { ParentHomePage } from "./routes/parent/home.tsx";
import { ParentChildPage } from "./routes/parent/child.tsx";
import { ParentSessionRoute } from "./routes/parent/play.tsx";
import { MusicSettingsPage } from "./routes/music.tsx";
import { setUploadPortal } from "./session/outbox.ts";
import { ParentCalendarPage } from "./routes/parent/calendar.tsx";
import { ParentResultsPage } from "./routes/parent/results.tsx";
import { ParentMessagesPage } from "./routes/parent/messages.tsx";
import { ParentReportPage } from "./routes/parent/report.tsx";
import { NewProgressReportPage, ProgressReportPage } from "./routes/patients/reports.tsx";
import { ParentRegisterPage, ParentRegisterSuccessPage } from "./routes/parent/register.tsx";
import { MessagesPage } from "./routes/messages.tsx";
import { CalendarPage } from "./routes/calendar.tsx";
import { flush } from "./session/outbox.ts";

/**
 * Staff-only area. /v1/me decides: 401 → sign in (and come back here),
 * 403 mfa_required → enrolment, otherwise the shell.
 */
export function RequireStaff({ bare = false }: { bare?: boolean }) {
  const me = useMe();
  const location = useLocation();
  const t = useT();
  const device = useOptionalDevice();
  const here = encodeURIComponent(location.pathname + location.search);
  // No connection (offline devices spec §7.5): an unlocked space runs the app; otherwise pick yourself and unlock.
  // Once /v1/me has failed for lack of a network, stay offline until it succeeds: a refetch clears its failure, and
  // flipping back to "Loading…" would unmount the app, whose remount refetches again — a loop.
  const failure = me.error ?? me.failureReason;
  const networkDown = failure instanceof ApiError && failure.status === 0;
  const sawNetworkDown = useRef(false);
  // Any real answer ends "offline": a 401 means back online but signed out, so the sign-in below takes over
  // (the open space stays open in memory, and the online sign-in then sends what's waiting).
  if (me.data || (failure instanceof ApiError && failure.status !== 0)) sawNetworkDown.current = false;
  else if (networkDown) sawNetworkDown.current = true;
  const offline = !me.data && (networkDown || sawNetworkDown.current);
  // Online again, but the cookie is another therapist's (left over from before an offline hand-over): lock the
  // open space and end that session; whoever holds the tablet signs in as themselves (review finding, ADR 0019).
  const handedOver = !!me.data && !!device?.space && device.space.info.user_id !== me.data.user.id;
  const navigate = useNavigate();
  const qc = useQueryClient();
  useEffect(() => {
    if (!handedOver || !device) return;
    device.lock();
    void authClient
      .signOut()
      .catch(() => undefined)
      .then(() => {
        qc.clear();
        navigate(`/sign-in?next=${here}`, { replace: true });
      });
  }, [handedOver, device, qc, navigate, here]);
  // The browser says it's back: ask right away rather than at the next interval.
  const browserOnline = device?.online ?? true;
  const refetchMe = me.refetch;
  useEffect(() => {
    if (browserOnline && sawNetworkDown.current) void refetchMe();
  }, [browserOnline, refetchMe]);
  if (offline && device) {
    if (!device.ready) {
      return (
        <div className="app-fullpage">
          <MazeLoader label={t("common.loading")} />
        </div>
      );
    }
    if (device.space && device.offlineMe) return <StaffArea me={device.offlineMe} bare={bare} />;
    if (device.spaces.length) return <Navigate to={`/offline?next=${here}`} replace />;
  }
  if (me.isPending) {
    return (
      <div className="app-fullpage">
        <MazeLoader label={t("common.loading")} />
      </div>
    );
  }
  if (me.isError) {
    const e = me.error;
    if (e instanceof ApiError && e.status === 401) {
      return <Navigate to={`/sign-in?next=${here}`} replace />;
    }
    if (e instanceof ApiError && e.status === 403 && e.code === "mfa_required") return <Navigate to="/setup-mfa" replace />;
    return (
      <div className="app-fullpage app-fullpage--pad">
        <LoadError error={e} retry={() => void me.refetch()} />
      </div>
    );
  }
  if (handedOver) {
    return (
      <div className="app-fullpage">
        <MazeLoader label={t("common.loading")} />
      </div>
    );
  }
  // Invited by an admin: nothing else opens until the temporary password is replaced (system admin spec).
  if (me.data.user_status === "invited" && location.pathname !== "/change-password") return <Navigate to="/change-password" replace />;
  // Guardian users (no staff memberships) land in the parent portal, not the therapist app.
  if (me.data.memberships.length === 0 && !me.data.is_platform_admin) return <Navigate to="/parent" replace />;
  return <StaffArea me={me.data} bare={bare} online />;
}

function StaffArea({ me, bare, online = false }: { me: Me; bare: boolean; online?: boolean }) {
  setUploadPortal("staff");
  return (
    <ClinicProvider memberships={me.memberships}>
      <OutboxFlusher />
      {online && <OpenSpaceOnline me={me} />}
      {bare ? <BareScreen /> : <ClinicShell me={me} />}
    </ClinicProvider>
  );
}

/**
 * Signed in online: open this therapist's space on the device with the server's secret, or, the first time on this
 * device, ask them to set up offline use (offline devices spec §7.5). Runs once per user and clinic.
 */
function OpenSpaceOnline({ me }: { me: Me }) {
  useBundleRefresh();
  const device = useOptionalDevice();
  const { clinicId } = useClinic();
  const navigate = useNavigate();
  const location = useLocation();
  const key = `${me.user.id}:${clinicId ?? ""}`;
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (!device?.ready || !clinicId || done === key) return;
    setDone(key);
    void device.openOnline(me, clinicId).then((r) => {
      // Only an installed app asks right away (spec §7.5); in a browser tab it's offered on the Device page.
      if (r === "needs_setup" && isInstalled() && location.pathname !== "/setup-offline") {
        navigate(`/setup-offline?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
      }
    });
  }, [device, clinicId, key, done, me, navigate, location]);
  return null;
}

/** Results waiting on this device are sent once someone is signed in, and again whenever the connection returns. */
function OutboxFlusher() {
  useEffect(() => {
    void flush();
    const again = () => void flush();
    window.addEventListener("online", again);
    const timer = window.setInterval(again, 60_000);
    return () => {
      window.removeEventListener("online", again);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}

/** Full-screen staff pages without app navigation (e.g. a guardian signing consent). Still locks when idle. */
function BareScreen() {
  const signOut = useSignOut();
  useIdleTimeout(() => void signOut("idle"));
  return <Outlet />;
}

export const routes: RouteObject[] = [
  { path: "/", element: <Navigate to="/today" replace /> },
  { path: "/sign-in", element: <SignInPage /> },
  { path: "/sign-in/verify", element: <VerifyPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  { path: "/setup-mfa", element: <SetupMfaPage /> },
  { path: "/offline", element: <OfflineSignInPage /> },
  { path: "/consent/:token", element: <PublicConsentPage /> },
  { path: "/parent/register/:token", element: <ParentRegisterPage /> },
  { path: "/parent/register/success", element: <ParentRegisterSuccessPage /> },
  // The session player for a home session a guardian just started: full screen, outside the portal's tabs.
  { path: "/parent/session/:plannedSessionId", element: <ParentSessionRoute /> },
  {
    path: "/parent",
    element: <ParentShell />,
    children: [
      { index: true, element: <ParentHomePage /> },
      { path: "children/:id", element: <ParentChildPage /> },
      { path: "calendar", element: <ParentCalendarPage /> },
      { path: "results", element: <ParentResultsPage /> },
      { path: "messages", element: <ParentMessagesPage /> },
      { path: "reports/:rid", element: <ParentReportPage /> },
    ],
  },
  {
    element: <RequireStaff bare />,
    children: [
      { path: "/patients/:id/consent", element: <ConsentPage /> },
      { path: "/library/:gameId/preview", element: <GamePreviewPage /> },
      { element: <AdminArea />, children: [{ path: "/admin/challenge/play/:id", element: <ChallengePlayPage /> }] },
      { path: "/session/:plannedSessionId", element: <SessionPage /> },
      { path: "/setup-offline", element: <SetupOfflinePage /> },
      { path: "/change-password", element: <ChangePasswordPage /> },
    ],
  },
  {
    element: <RequireStaff />,
    children: [
      { path: "/today", element: <TodayPage /> },
      { path: "/patients", element: <PatientsPage /> },
      { path: "/patients/new", element: <NewPatientPage /> },
      { path: "/patients/:id/edit", element: <EditPatientPage /> },
      {
        path: "/patients/:id",
        element: <PatientLayout />,
        children: [
          { index: true, element: <PatientOverview /> },
          { path: "progress", element: <PatientProgress /> },
          { path: "family", element: <PatientFamily /> },
        ],
      },
      { path: "/team", element: <TeamPage /> },
      { path: "/calendar", element: <CalendarPage /> },
      { path: "/protocols", element: <ProtocolsPage /> },
      { path: "/protocols/new", element: <TemplateBuilderPage /> },
      { path: "/protocols/:id/edit", element: <TemplateBuilderPage /> },
      { path: "/patients/:id/assign", element: <AssignPage /> },
      { path: "/patients/:id/reports/new", element: <NewProgressReportPage /> },
      { path: "/patients/:id/reports/:rid", element: <ProgressReportPage /> },
      { path: "/library", element: <LibraryPage /> },
      { path: "/library/opk", element: <OpkLibraryPage /> },
      { path: "/library/:gameId", element: <GamePage /> },
      { path: "/messages", element: <MessagesPage /> },
      { path: "/reports", element: <ReportsPage /> },
      { path: "/billing", element: <ClinicBillingPage /> },
      { path: "/billing/statements/:id", element: <ClinicStatementPage /> },
      { path: "/billing/home-accounts", element: <ClinicHomeAccountsPage /> },
      { path: "/admin/videos", element: <VideosAdminPage /> },
      { path: "/admin/videos/:id", element: <VideoEditorPage /> },
      {
        element: <ManageArea />,
        children: [
          { path: "/manage", element: <ManageOverviewPage /> },
          { path: "/manage/clinics/new", element: <ManageClinicFormPage /> },
          { path: "/manage/clinics/:id", element: <ManageClinicDetailPage /> },
          { path: "/manage/clinics/:id/edit", element: <ManageClinicFormPage /> },
          { path: "/manage/staff/new", element: <ManageStaffFormPage /> },
          { path: "/manage/patients", element: <ManagePatientsPage /> },
          { path: "/manage/patients/new", element: <ManagePatientFormPage /> },
          { path: "/manage/calendar", element: <ManageCalendarPage /> },
        ],
      },
      {
        element: <AdminArea />,
        children: [
          { path: "/admin/organizations", element: <OrganizationsPage /> },
          { path: "/admin/organizations/new", element: <OrgFormPage /> },
          { path: "/admin/organizations/:id", element: <OrgDetailPage /> },
          { path: "/admin/organizations/:id/edit", element: <OrgFormPage /> },
          { path: "/admin/organizations/:orgId/clinics/new", element: <ClinicFormPage /> },
          { path: "/admin/clinics/:id", element: <ClinicDetailPage /> },
          { path: "/admin/clinics/:id/edit", element: <ClinicFormPage /> },
          { path: "/admin/users/new", element: <UserFormPage /> },
          { path: "/admin/appearance", element: <AppearancePage /> },
          { path: "/admin/challenge", element: <ChallengePage /> },
          { path: "/admin/challenge/rules", element: <ClinicalRulesPage /> },
          { path: "/admin/challenge/rules/rider-on-a-storm", element: <RiderSettingsPage /> },
          { path: "/admin/challenge/rules/switch-station", element: <SwitchSettingsPage /> },
          { path: "/admin/challenge/rules/crowded-sky", element: <CrowdedSettingsPage /> },
          { path: "/admin/challenge/rules/right-on-time", element: <OnTimeSettingsPage /> },
          { path: "/admin/challenge/rules/star-route", element: <StarSettingsPage /> },
          { path: "/admin/challenge/rules/rock-or-rocket", element: <RockSettingsPage /> },
          { path: "/admin/challenge/rules/signal-keeper", element: <SignalSettingsPage /> },
          { path: "/admin/challenge/sets/:id", element: <ChallengeResultsPage /> },
          { path: "/admin/billing", element: <BillingOverviewPage /> },
          { path: "/admin/billing/clinics/:id", element: <BillingClinicPage /> },
          { path: "/admin/billing/statements/:id", element: <BillingStatementPage /> },
          { path: "/admin/billing/settings", element: <BillingSettingsPage /> },
          { path: "/admin/billing/packages", element: <BillingPackagesPage /> },
          { path: "/admin/billing/packages/new", element: <BillingPackageEditorPage /> },
          { path: "/admin/billing/packages/:id", element: <BillingPackageEditorPage /> },
        ],
      },
      { path: "/settings", element: <SettingsPage /> },
      { path: "/settings/device", element: <DevicePage /> },
      { path: "/settings/music", element: <MusicSettingsPage /> },
      { path: "/more", element: <MorePage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function makeQueryClient() {
  // networkMode "always": offline, requests must still run and fail fast, because the app answers them from the
  // device (offline devices spec §7.3); TanStack's default would pause them until the network returns.
  return new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, networkMode: "always" }, mutations: { networkMode: "always" } } });
}

export function App({ queryClient = makeQueryClient(), hashRouting = false }: { queryClient?: QueryClient; hashRouting?: boolean }) {
  const [router] = useState(() => (hashRouting ? createHashRouter : createBrowserRouter)(routes));
  return (
    <PrefsProvider>
      <DeviceProvider>
        <QueryClientProvider client={queryClient}>
          <AppBackground />
          <RouterProvider router={router} />
        </QueryClientProvider>
      </DeviceProvider>
    </PrefsProvider>
  );
}

