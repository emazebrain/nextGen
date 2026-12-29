/** The foot of every Clinical Rules form: save a draft, give it up, or approve it with a reason. */
import { useState } from "react";
import { Alert, Button, ConfirmDialog, TextAreaField } from "@emb/ui";
import type { Subject } from "@emb/challenge";
import { useApproveDraft, useDiscardDraft, useSaveDraft, type ClinicalRules, type SubjectRules } from "../../../api/challenge.ts";
import { ApiError } from "../../../api/http.ts";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import type { Notice } from "../common.tsx";
import { VersionChip, useWhen } from "./shared.tsx";
import { Tip } from "./tips.tsx";

export function RuleState({ rule }: { rule: SubjectRules }) {
  const t = useT();
  const when = useWhen();
  const { current: c, draft: d } = rule;
  return (
    <div className="chal-rulestate">
      <VersionChip version={c.version} />
      <Tip id="challenge.tip.version" label={t("challenge.tip.versionName")} />
      <span className="app-muted">
        {c.version !== null && c.approved_at ? t("challenge.approvedBy", { name: c.approved_by ?? "", when: when(c.approved_at) }) : t("challenge.startingValues")}
        {d ? ` ${t("challenge.draftBy", { name: d.updated_by, when: when(d.updated_at) })}` : ""}
      </span>
    </div>
  );
}

const ERRORS: Record<string, MessageId> = { draft_changed: "challenge.err.draftChanged", not_the_approver: "challenge.err.notApprover", no_draft: "challenge.err.draftChanged" };

export function DraftActions({ rule, rules, body, dirty, blocked, onReset, onNotice }: {
  rule: SubjectRules;
  rules: ClinicalRules;
  body: unknown;
  /** Changed on this screen since it was last saved. */
  dirty: boolean;
  /** The form has something that must be put right first. */
  blocked: boolean;
  /** Put the form back to what is saved. */
  onReset: () => void;
  onNotice: (n: Notice) => void;
}) {
  const t = useT();
  const subject: Subject = rule.subject;
  const save = useSaveDraft(subject), discard = useDiscardDraft(subject), approve = useApproveDraft(subject);
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState("");
  const [noWhy, setNoWhy] = useState(false);
  const draft = rule.draft;
  const failed = (e: unknown) => onNotice({ tone: "danger", text: t((e instanceof ApiError && ERRORS[e.code]) || "challenge.err.save") });
  return (
    <>
      {draft && !dirty && !rules.can_approve && <Alert tone="info">{rules.lead ? t("challenge.waiting", { name: rules.lead.name }) : t("challenge.waitingNobody")}</Alert>}
      <div className="pform__actions">
        <Tip id="challenge.tip.buttons" label={t("challenge.tip.buttonsName")} />
        {dirty && (
          <Button variant="secondary" onClick={onReset}>
            {t("challenge.undo")}
          </Button>
        )}
        {draft && !dirty && (
          <Button variant="secondary" loading={discard.isPending} onClick={() => discard.mutate(undefined, { onSuccess: () => onNotice({ tone: "info", text: t("challenge.draftGone") }), onError: failed })}>
            {t("challenge.discard")}
          </Button>
        )}
        {(dirty || !draft) && (
          <Button disabled={!dirty || blocked} loading={save.isPending} onClick={() => save.mutate(body, { onSuccess: () => onNotice({ tone: "success", text: t("challenge.draftSaved") }), onError: failed })}>
            {t("challenge.saveDraft")}
          </Button>
        )}
        {draft && !dirty && rules.can_approve && <Button onClick={() => setAsking(true)}>{t("challenge.approve")}</Button>}
      </div>
      <ConfirmDialog
        open={asking}
        title={t("challenge.approve.title")}
        confirmLabel={t("challenge.approve")}
        cancelLabel={t("common.cancel")}
        busy={approve.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          if (!draft) return;
          if (!why.trim()) return setNoWhy(true);
          approve.mutate(
            { why: why.trim(), draft_updated_at: draft.updated_at },
            {
              onSuccess: (r) => {
                setAsking(false);
                setWhy("");
                onNotice({ tone: "success", text: t("challenge.approved", { n: r.version }) });
              },
              onError: (e) => {
                setAsking(false);
                failed(e);
              },
            },
          );
        }}
      >
        <p>{t("challenge.approve.text")}</p>
        <TextAreaField label={t("challenge.approve.why")} hint={t("challenge.approve.whyHint")} tip={<Tip id="challenge.tip.reason" label={t("challenge.approve.why")} />} {...(noWhy && !why.trim() ? { error: t("challenge.approve.whyMissing") } : {})} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={1000} rows={3} />
      </ConfirmDialog>
    </>
  );
}
