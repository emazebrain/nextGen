/**
 * Protocols (design doc §5.4–5.5, journey T2): browse templates, build or
 * edit one, and assign a protocol to a patient (template → adjust → assign).
 */
import { ReviewPanel, SharingCard, SharingChip, useTemplateReviews } from "./sharing.tsx";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useIntl } from "react-intl";
import { ArrowLeft, Copy, FilePlus2, Pencil, Plus, Route as RouteIcon, Search, Trash2, UserPlus } from "lucide-react";
import { isGameStep, isOpkStep, type StepInput, type StepItem, type TemplateDetail, type TemplateReach, type TemplateSummary } from "@emb/contracts";
import { Alert, Button, Card, CheckboxField, Chip, ConfirmDialog, EmptyState, MazeLoader, PageHeader, Segmented, SelectField, TextAreaField, TextField } from "@emb/ui";
import { ApiError } from "../../api/http.ts";
import { useAssign, useRunningAssignments, useDeleteTemplate, useMe, usePatient, usePatients, useSaveTemplate, useTemplate, useTemplates, templateImpact, templateReach, type TemplateImpact } from "../../api/queries.ts";
import { useAdminOrgs, useAdminClinics, type AdminOrg, type AdminClinic } from "../../api/admin.ts";
import { findGame, localText } from "../../games/registry.ts";
import { useT, usePrefs, type MessageId } from "../../i18n/index.tsx";
import { useClinic } from "../../lib/clinic.tsx";
import { calendarDate, matchesQuery } from "../../lib/format.ts";
import { collapseRepeats, joinSteps } from "../../lib/steps.ts";
import { useTitle } from "../../lib/title.ts";
import { fullName, LoadError } from "../shared.tsx";
import { AffectsDialog } from "./affects.tsx";
import { StepList, stepProblems } from "./steps.tsx";
import { NeedsConnection, useNeedsConnection } from "../../device/OfflineBanner.tsx";
import { HomeAccountNotice } from "../billing.tsx";

type Plan = { name: string; description: string; weeks: number; sessions_per_week: number; setting: "clinic" | "home" | "mixed" };

function useGameNames() {
  const { locale } = usePrefs();
  const t = useT();
  return (ids: string[]) => ids.map((id) => (id === "opk" ? t("opk.name") : findGame(id) ? localText(findGame(id)!.manifest.name, locale) : id));
}

/** "Tunnel Rush → ▶ Colour shapes → Block Crasher": every step in order (ADR 0018). */
export function stepNames(x: { games: string[]; items?: StepItem[] }, names: (ids: string[]) => string[], locale: string) {
  if (!x.items) return names([...new Set(x.games)]).join(" · ");
  return joinSteps(collapseRepeats(x.items.map((i) => (i.kind === "video" ? `▶ ${i.title}` : names([i.kind === "opk" ? "opk" : i.game_id])[0]!))), locale);
}

function TemplateCard({ t: tpl, actions, footer }: { t: TemplateSummary; actions?: ReactNode; footer?: ReactNode }) {
  const t = useT();
  const names = useGameNames();
  const { locale } = usePrefs();
  return (
    <li className="tplcard">
      <div className="tplcard__body">
        <p className="tplcard__name">{tpl.name}</p>
        <p className="app-muted">
          {t("protocols.plan", { weeks: tpl.weeks, perWeek: tpl.sessions_per_week })} · {t("builder.settingValue", { s: tpl.setting })}
        </p>
        <p className="tplcard__games">{stepNames(tpl, names, locale)}</p>
        <p className="app-muted tplcard__meta">
          <SharingChip tpl={tpl} />
          {tpl.owner_name && <span>{t("protocols.by", { name: tpl.owner_name })}</span>}
        </p>
      </div>
      {actions && <div className="tplcard__actions">{actions}</div>}
      {footer}
    </li>
  );
}

/** A search box over templates: by name or by the name of a game in them. */
function TemplateSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <div className="app-toolbar" role="search">
      <label className="app-search">
        <Search size={20} aria-hidden="true" className="app-search__icon" />
        <span className="emb-vh">{t("protocols.search")}</span>
        <input type="search" className="emb-input app-search__input" placeholder={t("protocols.search")} value={value} onChange={(e) => onChange(e.target.value)} enterKeyHint="search" autoComplete="off" />
      </label>
    </div>
  );
}

function useTemplateFilter(query: string) {
  const names = useGameNames();
  return (tpl: TemplateSummary) => matchesQuery([tpl.name, ...names(tpl.games)], query);
}

/** From a template to a patient: pick who it is for, then continue on that patient's assign page with it chosen. */
function AssignPicker({ templateId, templateName }: { templateId: string; templateName: string }) {
  const t = useT();
  const { clinicId } = useClinic();
  const patients = usePatients(clinicId);
  const navigate = useNavigate();
  const [patientId, setPatientId] = useState("");
  const list = (patients.data ?? []).filter((p) => p.status !== "discharged");
  return (
    <form
      className="tplcard__assign"
      onSubmit={(e) => {
        e.preventDefault();
        if (patientId) navigate(`/patients/${patientId}/assign?template=${templateId}`);
      }}
    >
      <SelectField label={t("protocols.assignTo.label", { name: templateName })} value={patientId} onChange={(e) => setPatientId(e.target.value)} disabled={patients.isPending}>
        <option value="">{patients.isPending ? t("common.loading") : t("protocols.assignTo.choose")}</option>
        {list.map((p) => (
          <option key={p.id} value={p.id}>
            {fullName(p)}
          </option>
        ))}
      </SelectField>
      <Button type="submit" disabled={!patientId}>
        {t("common.continue")}
      </Button>
    </form>
  );
}

export function ProtocolsPage() {
  const t = useT();
  const { clinicId } = useClinic();
  const me = useMe();
  const isAdmin = !!me.data?.is_platform_admin;
  // Templates put forward to be made general, waiting for the system admin (ADR 0034).
  const waiting = useTemplateReviews(isAdmin);
  const templates = useTemplates(clinicId);
  const remove = useDeleteTemplate();
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);
  const flash = useFlash();
  const [query, setQuery] = useState("");
  const [assigning, setAssigning] = useState<string | null>(null);
  const matches = useTemplateFilter(query);
  useTitle(t("nav.protocols"));

  const groups = (() => {
    const all = (templates.data ?? []).filter(matches);
    // An organisation's own templates (private to it), other organisations' that were made general, and the system
    // admin's. The admin sees every organisation's in the first group.
    const made = (x: TemplateSummary) => x.clinic_id != null;
    return [
      { id: "mine", title: t(isAdmin ? "protocols.orgs" : "protocols.mine"), items: all.filter((x) => made(x) && (isAdmin || x.in_my_organization !== false)) },
      ...(isAdmin ? [] : [{ id: "general", title: t("protocols.general"), items: all.filter((x) => made(x) && x.in_my_organization === false) }]),
      { id: "platform", title: t("protocols.platform"), items: all.filter((x) => !made(x)) },
    ].filter((g) => g.id !== "general" || g.items.length > 0);
  })();

  return (
    <div className="app-page">
      <PageHeader
        title={t("nav.protocols")}
        description={t("protocols.intro")}
        actions={
          <Link to="/protocols/new" className="emb-btn emb-btn--primary">
            <FilePlus2 size={20} aria-hidden="true" />
            <span>{t("protocols.new")}</span>
          </Link>
        }
      />
      {flash && (
        <div className="app-flash">
          <Alert tone="success">{flash}</Alert>
        </div>
      )}
      {(templates.data?.length ?? 0) > 5 && <TemplateSearch value={query} onChange={setQuery} />}
      {isAdmin && (waiting.data?.length ?? 0) > 0 && (
        <section className="tplgroup sharing-queue" aria-labelledby="tpl-waiting">
          <h2 id="tpl-waiting" className="app-sectiontitle">
            {t("sharing.queue.title", { count: waiting.data!.length })}
          </h2>
          <p className="app-muted">{t("sharing.queue.lead")}</p>
          <ul className="tplgrid">
            {waiting.data!.map((tpl) => (
              <TemplateCard
                key={tpl.id}
                t={tpl}
                actions={
                  <Link to={`/protocols/${tpl.id}/edit`} className="emb-btn emb-btn--primary" aria-label={`${t("sharing.queue.review")}: ${tpl.name}`}>
                    <span>{t("sharing.queue.review")}</span>
                  </Link>
                }
              />
            ))}
          </ul>
        </section>
      )}
      {templates.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : templates.isError ? (
        <LoadError error={templates.error} retry={() => void templates.refetch()} />
      ) : (
        groups.map((g) => (
          <section key={g.id} className="tplgroup" aria-labelledby={`tpl-${g.id}`}>
            <h2 id={`tpl-${g.id}`} className="app-sectiontitle">
              {g.title}
            </h2>
            {g.items.length === 0 ? (
              <p className="app-muted">{query ? t("protocols.noMatch") : t("protocols.empty")}</p>
            ) : (
              <ul className="tplgrid">
                {g.items.map((tpl) => (
                  <TemplateCard
                    key={tpl.id}
                    t={tpl}
                    footer={assigning === tpl.id ? <AssignPicker templateId={tpl.id} templateName={tpl.name} /> : null}
                    actions={
                      <>
                        <Button variant="secondary" icon={<UserPlus size={18} aria-hidden="true" />} aria-expanded={assigning === tpl.id} aria-label={`${t("protocols.assignTo")}: ${tpl.name}`} onClick={() => setAssigning(assigning === tpl.id ? null : tpl.id)}>
                          {t("protocols.assignTo")}
                        </Button>
                        {tpl.can_edit && (
                          <Link to={`/protocols/${tpl.id}/edit`} className="emb-btn emb-btn--ghost" aria-label={`${t("common.edit")}: ${tpl.name}`}>
                            <Pencil size={18} aria-hidden="true" />
                            <span>{t("common.edit")}</span>
                          </Link>
                        )}
                        <Link to={`/protocols/new?from=${tpl.id}`} className="emb-btn emb-btn--ghost" aria-label={`${t("protocols.duplicate")}: ${tpl.name}`}>
                          <Copy size={18} aria-hidden="true" />
                          <span>{t("protocols.duplicate")}</span>
                        </Link>
                        {tpl.can_edit && (
                          <Button variant="ghost" icon={<Trash2 size={18} aria-hidden="true" />} aria-label={`${t("protocols.delete")}: ${tpl.name}`} onClick={() => setDeleting(tpl)}>
                            {t("protocols.delete")}
                          </Button>
                        )}
                      </>
                    }
                  />
                ))}
              </ul>
            )}
          </section>
        ))
      )}
      <ConfirmDialog
        open={!!deleting}
        title={t("protocols.delete.title", { name: deleting?.name ?? "" })}
        confirmLabel={t("protocols.delete")}
        cancelLabel={t("common.cancel")}
        tone="danger"
        busy={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      >
        {t("protocols.delete.body")}
      </ConfirmDialog>
    </div>
  );
}

// ------------------------------------------------------------------ plan fields

function PlanFields({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  const t = useT();
  return (
    <div className="pform">
      <TextField label={t("builder.name")} name="name" value={plan.name} maxLength={120} onChange={(e) => onChange({ ...plan, name: e.target.value })} />
      <TextAreaField label={t("builder.description")} hint={t("common.optional")} rows={2} maxLength={1000} value={plan.description} onChange={(e) => onChange({ ...plan, description: e.target.value })} />
      <div className="pform__row">
        <SelectField label={t("builder.weeks")} value={String(plan.weeks)} onChange={(e) => onChange({ ...plan, weeks: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </SelectField>
        <SelectField label={t("builder.perWeek")} value={String(plan.sessions_per_week)} onChange={(e) => onChange({ ...plan, sessions_per_week: Number(e.target.value) })}>
          {Array.from({ length: 7 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </SelectField>
      </div>
      <Segmented
        legend={t("builder.setting")}
        name="setting"
        value={plan.setting}
        onChange={(v) => onChange({ ...plan, setting: v })}
        options={(["clinic", "home", "mixed"] as const).map((s) => ({ value: s, label: t("builder.settingValue", { s }) }))}
      />
      <p className="app-muted protocol-where__hint">{t("builder.settingHint")}</p>
    </div>
  );
}

const stripIds = (steps: TemplateDetail["steps"]): StepInput[] => steps.map(({ id: _i, ordinal: _o, ...s }) => s);

// ------------------------------------------------------------------ admin scope selector

type ScopeKind = "platform" | "org" | "clinic";
interface ScopeState {
  kind: ScopeKind;
  orgId: string | null;
  clinicId: string | null;
}

function ScopeSelector({ scope, onChange }: { scope: ScopeState; onChange: (s: ScopeState) => void }) {
  const t = useT();
  const orgs = useAdminOrgs();
  const clinics = useAdminClinics(scope.orgId ?? "");
  const [orgSearch, setOrgSearch] = useState("");
  const [clinicSearch, setClinicSearch] = useState("");

  const filteredOrgs = useMemo(() => {
    const list = orgs.data ?? [];
    if (!orgSearch.trim()) return list;
    const q = orgSearch.toLowerCase();
    return list.filter((o) => o.name.toLowerCase().includes(q));
  }, [orgs.data, orgSearch]);

  const filteredClinics = useMemo(() => {
    const list = clinics.data ?? [];
    if (!clinicSearch.trim()) return list;
    const q = clinicSearch.toLowerCase();
    return list.filter((c) => c.name.toLowerCase().includes(q));
  }, [clinics.data, clinicSearch]);

  return (
    <div className="scope-selector">
      <Segmented
        legend={t("builder.scope")}
        name="scope"
        value={scope.kind}
        onChange={(k) => onChange({ kind: k as ScopeKind, orgId: null, clinicId: null })}
        options={[
          { value: "platform", label: t("builder.scopePlatform") },
          { value: "org", label: t("builder.scopeOrg") },
          { value: "clinic", label: t("builder.scopeClinic") },
        ]}
      />
      {scope.kind !== "platform" && (
        <div className="scope-selector__dropdown">
          <label className="app-label">{t("builder.selectOrg")}</label>
          <input
            type="text"
            className="emb-input"
            placeholder={t("builder.searchOrg")}
            value={orgSearch}
            onChange={(e) => setOrgSearch(e.target.value)}
          />
          {orgs.isPending ? (
            <p className="app-muted">{t("common.loading")}</p>
          ) : (
            <select
              className="emb-select"
              value={scope.orgId ?? ""}
              onChange={(e) => {
                const v = e.target.value || null;
                onChange({ ...scope, orgId: v, clinicId: null });
                setClinicSearch("");
              }}
              size={Math.min(filteredOrgs.length + 1, 8)}
            >
              <option value="">{t("builder.selectOrg")}</option>
              {filteredOrgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {scope.kind === "clinic" && scope.orgId && (
        <div className="scope-selector__dropdown">
          <label className="app-label">{t("builder.selectClinic")}</label>
          <input
            type="text"
            className="emb-input"
            placeholder={t("builder.searchClinic")}
            value={clinicSearch}
            onChange={(e) => setClinicSearch(e.target.value)}
          />
          {clinics.isPending ? (
            <p className="app-muted">{t("common.loading")}</p>
          ) : (
            <select
              className="emb-select"
              value={scope.clinicId ?? ""}
              onChange={(e) => onChange({ ...scope, clinicId: e.target.value || null })}
              size={Math.min(filteredClinics.length + 1, 8)}
            >
              <option value="">{t("builder.selectClinic")}</option>
              {filteredClinics.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ builder

/** Opened from a patient's page (`?patient=`), saving and cancelling both go back to that patient; otherwise to Protocols. */
export function TemplateBuilderPage() {
  const t = useT();
  const navigate = useNavigate();
  const { id } = useParams();
  const [q] = useSearchParams();
  const from = q.get("from");
  const patientId = q.get("patient");
  const source = useTemplate(id ?? from);
  const t2 = source.data;
  if ((id || from) && source.isPending) return <MazeLoader label={t("common.loading")} />;
  if ((id || from) && source.isError) return <LoadError error={source.error} retry={() => void source.refetch()} />;
  return <Builder key={id ?? from ?? "new"} existing={id ? t2 : undefined} copyOf={from ? t2 : undefined} patientId={patientId} onSaved={() => navigate(patientId ? patientPath(patientId) : "/protocols", { state: patientId ? { flashText: t("protocol.saved") } : { flash: "saved" } })} />;
}

const patientPath = (id: string) => `/patients/${encodeURIComponent(id)}`;

/** The way back at the top of the editor, by the patient's name. */
function BackToPatient({ id }: { id: string }) {
  const t = useT();
  const patient = usePatient(id);
  return (
    <Link to={patientPath(id)} className="app-textlink app-back">
      <ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />
      {patient.data ? <bdi>{fullName(patient.data)}</bdi> : t("protocol.backToPatient")}
    </Link>
  );
}

function Builder({ existing, copyOf, patientId, onSaved }: { existing?: TemplateDetail | undefined; copyOf?: TemplateDetail | undefined; patientId: string | null; onSaved: () => void }) {
  const offline = useNeedsConnection();
  const t = useT();
  const { clinicId } = useClinic();
  const me = useMe();
  const isAdmin = !!me.data?.is_platform_admin;
  const base = existing ?? copyOf;
  const save = useSaveTemplate(existing?.id);
  const [plan, setPlan] = useState<Plan>({
    name: copyOf ? t("protocols.copyOf", { name: copyOf.name }) : (base?.name ?? ""),
    description: base?.description ?? "",
    weeks: base?.weeks ?? 6,
    sessions_per_week: base?.sessions_per_week ?? 2,
    setting: base?.setting ?? "clinic",
  });
  const visibility: "private" | "clinic" = existing && existing.visibility !== "platform" ? existing.visibility : "private";
  // Private to the organisation unless its maker ticks "make it general"; a request that was answered still counts
  // as wanting it until they untick the box (ADR 0034).
  const [general, setGeneral] = useState<boolean>(!!existing?.general_status);
  const [steps, setSteps] = useState<StepInput[]>(base ? stripIds(base.steps) : []);
  const [error, setError] = useState<MessageId | null>(null);

  // Admin scope: determines where the template is scoped to
  const initScope = (): ScopeState => {
    if (!isAdmin) return { kind: "clinic", orgId: null, clinicId: null };
    if (base) {
      if (base.clinic_id) return { kind: "clinic", orgId: base.organization_id, clinicId: base.clinic_id };
      if (base.organization_id) return { kind: "org", orgId: base.organization_id, clinicId: null };
      return { kind: "platform", orgId: null, clinicId: null };
    }
    return { kind: "platform", orgId: null, clinicId: null };
  };
  const [scope, setScope] = useState<ScopeState>(initScope);

  const title = existing ? t("builder.editTitle") : t("builder.newTitle");
  useTitle(title);

  // The system admin's edit reaches protocols already given from this template: they are told how many before it
  // is saved, and may have everyone affected emailed (ADR 0033).
  const [reach, setReach] = useState<TemplateImpact | null>(null);
  const [notify, setNotify] = useState(false);
  const [checking, setChecking] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan.name.trim()) return setError("errors.fieldsInvalid");
    if (steps.length === 0 || stepProblems(steps).length) return setError("errors.fieldsInvalid");
    setError(null);
    if (isAdmin && existing) {
      setChecking(true);
      try {
        const impact = await templateImpact(existing.id);
        if (impact.not_started + impact.in_progress > 0) {
          setNotify(false);
          return setReach(impact);
        }
      } catch {
        return setError("errors.generic");
      } finally {
        setChecking(false);
      }
    }
    if (!isAdmin && existing) {
      setChecking(true);
      try {
        const r = await warnFirst(false);
        if (r?.protocols.length) return;
      } catch {
        return setError("errors.generic");
      } finally {
        setChecking(false);
      }
    }
    await doSave(false, null);
  };

  // A therapist's or manager's edit changes the running protocols of their patients who have it: they see who that is,
  // by name, before it is saved (ADR 0066).
  const [affects, setAffects] = useState<TemplateReach | null>(null);
  const [affectsChanged, setAffectsChanged] = useState(false);
  const warnFirst = async (again: boolean): Promise<TemplateReach | null> => {
    const r = await templateReach(existing!.id);
    setAffectsChanged(again);
    setAffects(r.protocols.length ? r : null);
    return r;
  };

  const doSave = async (withNotify: boolean, warned: TemplateReach | null = affects) => {
    try {
      if (isAdmin) {
        // Admin scope: derive clinic_id, organization_id and visibility from scope
        const effClinicId = scope.kind === "clinic" ? scope.clinicId : null;
        const effOrgId = scope.kind === "org" ? scope.orgId : null;
        const effVisibility = scope.kind === "clinic" ? visibility : "platform";
        await save.mutateAsync({ clinic_id: effClinicId, organization_id: effOrgId, ...plan, description: plan.description.trim() || null, visibility: effVisibility, steps, notify: withNotify });
      } else {
        await save.mutateAsync({ clinic_id: existing?.clinic_id ?? clinicId!, ...plan, description: plan.description.trim() || null, visibility, general, steps, ...(existing ? { reach: warned?.protocols.map((p) => p.assignment_id) ?? [] } : {}) });
      }
      setReach(null);
      setAffects(null);
      onSaved();
    } catch (err) {
      setReach(null);
      // Someone else got this template, or stopped it, since the list was shown: show it again before saving.
      if (err instanceof ApiError && err.code === "reach_changed") {
        try {
          if ((await warnFirst(true))?.protocols.length) return;
        } catch {
          // falls through to the general message
        }
      }
      setAffects(null);
      setError(err instanceof ApiError && err.status === 400 ? "errors.fieldsInvalid" : err instanceof ApiError && err.status === 403 ? "errors.forbidden" : "errors.generic");
    }
  };
  const reachDialog = (
    <ConfirmDialog
      open={!!reach}
      title={t("builder.reach.title")}
      confirmLabel={t("builder.reach.save")}
      cancelLabel={t("common.cancel")}
      busy={save.isPending}
      onCancel={() => setReach(null)}
      onConfirm={() => void doSave(notify)}
    >
      {reach && (
        <div className="builder-reach">
          <p>{t("builder.reach.lead", { clinics: reach.clinics, organizations: reach.organizations })}</p>
          <ul>
            {reach.not_started > 0 && <li>{t("builder.reach.notStarted", { count: reach.not_started })}</li>}
            {reach.in_progress > 0 && <li>{t("builder.reach.inProgress", { count: reach.in_progress })}</li>}
          </ul>
          <p className="app-muted">{t("builder.reach.message")}</p>
          <CheckboxField label={t("builder.reach.notify")} hint={t("builder.reach.notifyHint")} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        </div>
      )}
    </ConfirmDialog>
  );

  return (
    <div className="app-page app-page--narrow">
      {patientId ? (
        <BackToPatient id={patientId} />
      ) : (
        <Link to="/protocols" className="app-textlink app-back">
          <ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />
          {t("nav.protocols")}
        </Link>
      )}
      <PageHeader title={title} />
      {isAdmin && existing?.general_status && <ReviewPanel template={existing} onDone={onSaved} />}
      <form className="builder" onSubmit={(e) => void submit(e)} noValidate>
        {error && <Alert tone="danger">{t(error)}</Alert>}
        {isAdmin && (
          <Card as="section" labelledBy="b-scope">
            <h2 id="b-scope" className="app-cardtitle">
              {t("builder.scope")}
            </h2>
            <ScopeSelector scope={scope} onChange={setScope} />
          </Card>
        )}
        <Card as="section" labelledBy="b-plan">
          <h2 id="b-plan" className="app-cardtitle">
            {t("builder.plan")}
          </h2>
          <PlanFields plan={plan} onChange={setPlan} />
        </Card>
        <Card as="section" labelledBy="b-steps">
          <h2 id="b-steps" className="app-cardtitle">
            {t("builder.steps")}
          </h2>
          <p className="app-muted steps__hint">{t("builder.stepsHint")}</p>
          <StepList steps={steps} onChange={setSteps} />
        </Card>
        {!isAdmin && <SharingCard existing={existing} general={general} onGeneral={setGeneral} />}
        {offline && <NeedsConnection />}
        <div className="pform__actions">
          <Link to={patientId ? patientPath(patientId) : "/protocols"} className="emb-btn emb-btn--secondary">
            {t("common.cancel")}
          </Link>
          <Button type="submit" size="lg" loading={save.isPending || checking} disabled={offline}>
            {t("builder.save")}
          </Button>
        </div>
      </form>
      {reachDialog}
      <AffectsDialog reach={affects} name={existing?.name ?? ""} changed={affectsChanged} busy={save.isPending} onCancel={() => setAffects(null)} onConfirm={() => void doSave(false)} />
    </div>
  );
}

// ------------------------------------------------------------------ assign (T2)

export function AssignPage() {
  const t = useT();
  const { id = "" } = useParams();
  const patient = usePatient(id);
  const { clinicId } = useClinic();
  const templates = useTemplates(clinicId);
  const [search] = useSearchParams();
  // Coming from a template's "Assign to patient…": that template is already chosen.
  const [chosen, setChosen] = useState<string | "blank" | null>(() => search.get("template"));
  const [query, setQuery] = useState("");
  const matches = useTemplateFilter(query);
  // Coming from the patient's Office or Home section: that place is already chosen (it can still be changed).
  const asked = search.get("place");
  const place = asked === "clinic" || asked === "home" ? asked : null;
  useTitle(t("assign.title"));
  if (patient.isPending || templates.isPending) return <MazeLoader label={t("common.loading")} />;
  if (patient.isError) return <LoadError error={patient.error} retry={() => void patient.refetch()} />;
  const p = patient.data;

  return (
    <div className="app-page app-page--narrow">
      <Link to={`/patients/${p.id}`} className="app-textlink app-back">
        <ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />
        <bdi>{fullName(p)}</bdi>
      </Link>
      <PageHeader title={t("assign.title")} eyebrow={<bdi>{fullName(p)}</bdi>} />
      {chosen === null ? (
        <Card as="section" labelledBy="a-choose">
          <h2 id="a-choose" className="app-cardtitle">
            {t("assign.choose")}
          </h2>
          {(templates.data?.length ?? 0) > 5 && <TemplateSearch value={query} onChange={setQuery} />}
          <Button variant="ghost" icon={<Plus size={18} aria-hidden="true" />} onClick={() => setChosen("blank")}>
            {t("assign.blank")}
          </Button>
          {query && (templates.data ?? []).filter(matches).length === 0 && <p className="app-muted">{t("protocols.noMatch")}</p>}
          <ul className="tplgrid tplgrid--single">
            {(templates.data ?? []).filter(matches).map((tpl) => (
              <TemplateCard
                key={tpl.id}
                t={tpl}
                actions={
                  <Button variant="secondary" onClick={() => setChosen(tpl.id)} aria-label={`${t("assign.use")}: ${tpl.name}`}>
                    {t("assign.use")}
                  </Button>
                }
              />
            ))}
          </ul>
        </Card>
      ) : (
        <AssignReview patientId={p.id} patientName={p.given_name} side={p.work_side} level={p.difficulty_level} opkOff={p.opk_speed_hz === null} templateId={chosen === "blank" ? null : chosen} place={place} onBack={() => setChosen(null)} />
      )}
    </div>
  );
}

function AssignReview({ patientId, patientName, side, level, opkOff, templateId, place, onBack }: { place: "clinic" | "home" | null; patientId: string; patientName: string; side: "left" | "right" | null; level: number | null; opkOff: boolean; templateId: string | null; onBack: () => void }) {
  const tpl = useTemplate(templateId);
  const t = useT();
  if (templateId && tpl.isPending) return <MazeLoader label={t("common.loading")} />;
  if (templateId && tpl.isError) return <LoadError error={tpl.error} retry={() => void tpl.refetch()} />;
  return <AssignForm key={templateId ?? "blank"} patientId={patientId} patientName={patientName} side={side} level={level} opkOff={opkOff} template={tpl.data ?? null} place={place} onBack={onBack} />;
}

/** The patient's difficulty level (Resilience) is where the games of their protocol start; each step stays editable. */
export const withPatientLevel = (steps: StepInput[], level: number | null): StepInput[] => (level === null ? steps : steps.map((s) => (isGameStep(s) ? { ...s, difficulty_start: level } : s)));

/** From this many protocols running in one place on, assigning another shows a reminder (no limit, ADR 0065). */
const MANY = 2;

function AssignForm({ patientId, patientName, side, level, opkOff, template, place, onBack }: { place: "clinic" | "home" | null; patientId: string; patientName: string; side: "left" | "right" | null; level: number | null; opkOff: boolean; template: TemplateDetail | null; onBack: () => void }) {
  const offline = useNeedsConnection();
  const t = useT();
  const intl = useIntl();
  const navigate = useNavigate();
  const assign = useAssign(patientId);
  const [plan, setPlan] = useState<Plan>({
    name: template?.name ?? "",
    description: template?.description ?? "",
    weeks: template?.weeks ?? 6,
    sessions_per_week: template?.sessions_per_week ?? 2,
    setting: place ?? template?.setting ?? "clinic",
  });
  const running = useRunningAssignments(patientId).data ?? [];
  const crowded = (["clinic", "home"] as const)
    .filter((p) => plan.setting === p || plan.setting === "mixed")
    .map((p) => ({ place: p, n: running.filter((a) => a.setting === p || a.setting === "mixed").length }))
    .filter((x) => x.n >= MANY);
  const [start, setStart] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [steps, setSteps] = useState<StepInput[]>(template ? withPatientLevel(stripIds(template.steps), level) : []);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan.name.trim() || steps.length === 0 || stepProblems(steps).length || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return setError(t("errors.fieldsInvalid"));
    setError(null);
    try {
      const { assignment: a } = await assign.mutateAsync({ template_id: template?.id ?? null, ...plan, description: plan.description.trim() || null, start_date: start, steps });
      const first = a.sessions[0]?.planned_date;
      navigate(`/patients/${patientId}`, {
        state: { flashText: t("assign.done", { date: first ? intl.formatDate(calendarDate(first), { weekday: "long", day: "numeric", month: "long" }) : "" }) },
      });
    } catch (err) {
      setError(err instanceof ApiError && err.code === "already_assigned" ? t("assign.already", { name: patientName }) : err instanceof ApiError && err.code === "clinic_restricted" ? t("account.blocked.protocols") : t("errors.generic"));
    }
  };

  return (
    <form className="builder" onSubmit={(e) => void submit(e)} noValidate>
      <Button variant="ghost" onClick={onBack} icon={<ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />}>
        {t("assign.back")}
      </Button>
      {error && <Alert tone="danger">{error}</Alert>}
      <Card as="section" labelledBy="a-review">
        <h2 id="a-review" className="app-cardtitle">
          {t("assign.review")}
        </h2>
        <p className="app-muted">{t("assign.reviewHint", { name: patientName })}</p>
        <div className="pform">
          <TextField label={t("assign.start")} type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          <PlanFields plan={plan} onChange={setPlan} />
          <HomeAccountNotice patientId={patientId} setting={plan.setting} />
          {crowded.map((x) => (
            <Alert key={x.place} tone="warning">{t("assign.many", { name: patientName, n: x.n, place: x.place })}</Alert>
          ))}
        </div>
      </Card>
      <Card as="section" labelledBy="a-steps">
        <h2 id="a-steps" className="app-cardtitle">
          {t("builder.steps")}
        </h2>
        {level !== null && template && steps.some(isGameStep) && <p className="app-muted">{t("assign.levelFromPatient", { name: patientName, n: level })}</p>}
        {opkOff && steps.some(isOpkStep) && <Alert tone="warning">{t("assign.opkOff", { name: patientName })}</Alert>}
        <StepList steps={steps} onChange={setSteps} side={side} level={level} />
      </Card>
      <div className="pform__actions">
        {offline && <NeedsConnection />}
        <Button type="submit" size="lg" loading={assign.isPending} disabled={offline} icon={<RouteIcon size={20} aria-hidden="true" />}>
          {t("assign.submit", { name: patientName })}
        </Button>
      </div>
    </form>
  );
}

/** Shows a one-off message handed over through navigation state (e.g. "Template saved."). */
export function useFlash(): string | null {
  const location = useLocation();
  const navigate = useNavigate();
  const t = useT();
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const st = location.state as { flash?: string; flashText?: string } | null;
    if (!st) return;
    if (st.flashText) setFlash(st.flashText);
    else if (st.flash === "saved") setFlash(t("builder.saved"));
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location.state, location.pathname, location.search, navigate, t]);
  return flash;
}
