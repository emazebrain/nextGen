/**
 * A log shown short: the newest few entries in place, and a "Show more" link that opens the whole log, with every
 * detail of each entry, in a dialog.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@emb/ui";
import { useT } from "../../i18n/index.tsx";

export function LogWithMore<T>({
  rows,
  getKey,
  renderRow,
  renderFull,
  title,
  limit = 3,
}: {
  /** Newest first. */
  rows: T[];
  getKey: (row: T) => string;
  /** One line, for the short list. */
  renderRow: (row: T) => ReactNode;
  /** Everything about the entry, for the dialog. */
  renderFull: (row: T) => ReactNode;
  title: string;
  limit?: number;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
    } else if (!open && d.open) {
      if (typeof d.close === "function") d.close();
      else d.removeAttribute("open");
    }
  }, [open]);
  return (
    <>
      <ul className="plainlist billing-people">
        {rows.slice(0, limit).map((row) => (
          <li key={getKey(row)} className="billing-people__row">
            {renderRow(row)}
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <button type="button" className="billing-more" onClick={() => setOpen(true)}>
          {t("billing.log.more", { count: rows.length })}
        </button>
      )}
      <dialog
        ref={ref}
        className="emb-dialog billing-logdialog"
        aria-labelledby={titleId}
        onCancel={(e) => {
          e.preventDefault();
          setOpen(false);
        }}
        // A click on the backdrop (the dialog element itself, outside its content) closes it.
        onClick={(e) => {
          if (e.target === ref.current) setOpen(false);
        }}
      >
        <h2 id={titleId} className="emb-dialog__title">
          {title} <span className="app-muted">· {t("billing.log.count", { count: rows.length })}</span>
        </h2>
        {open && (
          <ol className="plainlist billing-logdialog__list">
            {rows.map((row) => (
              <li key={getKey(row)} className="billing-logdialog__entry">
                {renderFull(row)}
              </li>
            ))}
          </ol>
        )}
        <div className="emb-dialog__actions">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t("common.close")}
          </Button>
        </div>
      </dialog>
    </>
  );
}

/** A labelled fact inside a full log entry. Renders nothing when there is no value. */
export function LogFact({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="billing-logdialog__fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
