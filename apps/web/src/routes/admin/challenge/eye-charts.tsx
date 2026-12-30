/**
 * Eye movement as charts (ADR 0064), in the forms that are usual for eye recordings and that left-right measuring can
 * fill: the position over time with what was on the screen, a heat map across the screen, and facing the screen over
 * time. Every chart also comes as a table. Left is left and time runs left to right in every language.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@emb/ui";
import { heatOf, type Trace } from "../../../challenge/eye/trace.ts";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { useFormat } from "./figures.tsx";
import { StackTable, clock } from "./shared.tsx";

type T = ReturnType<typeof useT>;
const say = (t: T, key: string, values?: Record<string, string | number>) => t(`challenge.eyechart.${key}` as MessageId, values);
const placeText = (t: T, x: number) => say(t, "place", { side: x < 50 ? "left" : x > 50 ? "right" : "middle", n: Math.abs(x - 50) });

export function EyeCharts({ trace, before, game, facingOnly }: { trace: Trace; before: Trace | null; game: boolean; facingOnly: boolean }) {
  const t = useT();
  return (
    <div className="eyechart">
      {trace.eyes ? (
        <>
          <Position trace={trace} eyes={trace.eyes} />
          <Heat trace={trace} before={before} game={game} />
        </>
      ) : (
        !facingOnly && <p className="app-muted">{say(t, "onlyFacing")}</p>
      )}
      <Facing facing={trace.facing} />
    </div>
  );
}

/** The width of a chart's box, and a cursor over `n` steps that the pointer and the arrow keys move. */
function useCursor(n: number) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [at, setAt] = useState<number | null>(null);
  // Screen readers hear a value only when it was chosen with the keyboard, not on every move of the pointer.
  const [byKeys, setByKeys] = useState(false);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    const to = e.key === "ArrowRight" ? (at ?? -1) + 1 : e.key === "ArrowLeft" ? (at ?? n) - 1 : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (e.key === "Escape") setAt(null);
    if (to === null) return;
    e.preventDefault();
    setByKeys(true);
    setAt(Math.min(n - 1, Math.max(0, to)));
  };
  const plot = { left: 0, right: 0 }; // physical-ok: SVG geometry, the plot never mirrors
  return {
    width, at: at !== null && at < n ? at : null, byKeys, plot,
    props: {
      ref: box, dir: "ltr" as const, tabIndex: 0, role: "group", onKeyDown,
      onPointerMove: (e: PointerEvent) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().x - plot.left; // physical-ok: a place in the SVG
        setByKeys(false);
        setAt(Math.min(n - 1, Math.max(0, Math.floor((x / (width - plot.left - plot.right)) * n)))); // physical-ok: SVG
      },
      onPointerLeave: () => setAt(null),
      onBlur: () => setAt(null),
    },
  };
}
const TIP = 210;
function Tip({ x, width, spoken, value, children }: { x: number; width: number; spoken: boolean; value: string; children: ReactNode }) {
  return (
    <div className="trend__tip eyechart__tip" role={spoken ? "status" : undefined} style={{ insetInlineStart: x > width / 2 ? Math.max(0, x - TIP - 12) : Math.min(width - TIP, x + 12) }}>
      <div dir={document.documentElement.dir || "ltr"}>
        <p className="trend__tipvalue">{value}</p>
        {children}
      </div>
    </div>
  );
}
function Key({ items }: { items: Array<[kind: string, label: string]> }) {
  return (
    <ul className="eyechart__key">
      {items.map(([kind, label]) => (
        <li key={kind}>
          <span className={`eyechart__swatch is-${kind}`} aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  );
}
function AsTable({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <details className="pform__more">
      <summary>{t("progress.showTable")}</summary>
      {children}
    </details>
  );
}
/** Time marks that never run into each other. */
function ticks(from: number, to: number, width: number): number[] {
  const step = [5, 10, 15, 30, 60, 120, 300].find((s) => ((to - from) / s) * 52 <= width) ?? 600, out: number[] = [];
  for (let s = Math.ceil(from / step) * step; s <= to; s += step) out.push(s);
  return out;
}

// ---------------------------------------------------------------------------------------------- position over time
const WINDOW_MS = 30_000;
const H = 220, TOP = 10, FLOOR = H - 26, SIDE = 58, END = 12;

function Position({ trace, eyes }: { trace: Trace; eyes: Array<number | null> }) {
  const t = useT();
  const [page, setPage] = useState(0);
  const step = trace.step_ms, total = eyes.length * step, pages = Math.max(1, Math.ceil(total / WINDOW_MS));
  const from = page * WINDOW_MS, to = Math.min(total, from + WINDOW_MS), first = Math.ceil(from / step), here = eyes.slice(first, Math.ceil(to / step));
  const c = useCursor(here.length);
  Object.assign(c.plot, { left: SIDE, right: END }); // physical-ok: SVG geometry
  // Every page has the same scale, so a second is as wide on the last, shorter one.
  const x = (ms: number) => SIDE + ((ms - from) / (pages > 1 ? WINDOW_MS : to - from || 1)) * (c.width - SIDE - END);
  const y = (v: number) => FLOOR - (v / 100) * (FLOOR - TOP);
  if (pages > 1) c.plot.right = c.width - x(to); // physical-ok: SVG geometry
  const inView = <R extends readonly [number, number, ...number[]]>(rows: R[]) => rows.filter(([a, b]) => b > from && a < to).map((r) => [Math.max(from, r[0]), Math.min(to, r[1]), r[2] ?? 0] as const);
  const items = inView(trace.items), searches = inView(trace.searches), cuts = trace.cuts.filter((m) => m > from && m < to);
  const lineAt = (ms: number) => trace.line[Math.floor((ms - trace.line_from) / step)] ?? null;
  const timeAt = (i: number) => (first + i + 0.5) * step;
  const guide = here.map((_, i) => lineAt(timeAt(i)));
  const now = c.at === null ? null : { ms: timeAt(c.at), eyes: here[c.at] ?? null };
  const onScreen = (ms: number) => {
    const line = lineAt(ms), there = trace.items.filter(([a, b]) => ms >= a && ms < b).map(([, , v]) => `${say(t, "object")}: ${placeText(t, v)}`);
    return [...(line === null ? [] : [`${say(t, "key.line")}: ${placeText(t, line)}`]), ...there, ...(trace.searches.some(([a, b]) => ms >= a && ms < b) ? [say(t, "key.search")] : [])];
  };
  const eyesText = (v: number | null) => (v === null ? say(t, "noEyes") : placeText(t, v));
  const range = say(t, "window", { from: clock(from / 1000), to: clock(to / 1000), total: clock(total / 1000) });
  const seconds = Array.from({ length: Math.ceil((to - from) / 1000) }, (_, i) => from + i * 1000);
  return (
    <section>
      <h4>{say(t, "title.trace")}</h4>
      <p>
        {say(t, "about.trace")} {trace.items.length > 0 && say(t, "about.trace.items")} {trace.line.length > 0 && say(t, "about.trace.line")}
      </p>
      <Key
        items={[
          ["eyes", say(t, "key.eyes")],
          ...(trace.items.length ? [["item", say(t, "key.item")] as [string, string]] : []),
          ...(trace.line.length ? [["line", say(t, "key.line")] as [string, string]] : []),
          ...(trace.searches.length ? [["search", say(t, "key.search")] as [string, string]] : []),
          ...(trace.cuts.length ? [["cut", say(t, "key.cut")] as [string, string]] : []),
        ]}
      />
      <div {...c.props} className="trend" aria-label={`${say(t, "title.trace")}, ${range}. ${say(t, "keys")}`}>
        <svg width={c.width} height={H} aria-hidden="true" className="trend__svg">
          {searches.map(([a, b]) => (
            <rect key={a} x={x(a)} width={x(b) - x(a)} y={TOP} height={FLOOR - TOP} className="eyechart__search" />
          ))}
          {([[100, "right"], [50, "middle"], [0, "left"]] as const).map(([v, name]) => (
            <g key={v}>
              <line x1={SIDE} x2={c.width - END} y1={y(v)} y2={y(v)} className="trend__grid" />
              <text x={SIDE - 8} y={y(v)} className="trend__tick" textAnchor="end" dominantBaseline="middle">
                {say(t, name)}
              </text>
            </g>
          ))}
          {ticks(from / 1000, to / 1000, c.width - SIDE - END).map((s) => (
            <text key={s} x={x(s * 1000)} y={FLOOR + 10} className="trend__tick" textAnchor="middle" dominantBaseline="hanging">
              {clock(s)}
            </text>
          ))}
          {cuts.map((m) => (
            <line key={m} x1={x(m)} x2={x(m)} y1={TOP} y2={FLOOR} className="eyechart__cut" />
          ))}
          {items.map(([a, b, v]) => (
            <rect key={`${a}-${v}`} x={x(a)} width={Math.max(2, x(b) - x(a))} y={y(v) - 4} height={8} rx={4} className="eyechart__item" />
          ))}
          <path d={pathOf(guide, (i) => x(timeAt(i)), y)} className="eyechart__line" />
          <path d={pathOf(here, (i) => x(timeAt(i)), y)} className="trend__line" />
          {now && <line x1={x(now.ms)} x2={x(now.ms)} y1={TOP} y2={FLOOR} className="trend__cross" />}
          {now && now.eyes !== null && <circle cx={x(now.ms)} cy={y(now.eyes)} r={5} className="trend__dot" />}
        </svg>
        {now && (
          <Tip x={x(now.ms)} width={c.width} spoken={c.byKeys} value={eyesText(now.eyes)}>
            <p>{clock(Math.floor(now.ms / 1000))}</p>
            {onScreen(now.ms).map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </Tip>
        )}
      </div>
      {pages > 1 && (
        <div className="eyechart__pages" dir="ltr">
          <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)} icon={<ChevronLeft size={18} aria-hidden="true" />}>
            {say(t, "earlier")}
          </Button>
          <span className="emb-tnum" role="status" dir="auto">
            {range}
          </span>
          <Button variant="secondary" disabled={page === pages - 1} onClick={() => setPage(page + 1)} icon={<ChevronRight size={18} aria-hidden="true" />} className="eyechart__later">
            {say(t, "later")}
          </Button>
        </div>
      )}
      <AsTable>
        <p className="app-muted">{say(t, "unit")}</p>
        <StackTable
          caption={`${say(t, "title.trace")}, ${range}`}
          head={[say(t, "time"), say(t, "key.eyes"), say(t, "onScreen")]}
          rows={seconds.map((ms) => {
            const mid = ms + 500, seen = onScreen(mid);
            return { key: ms, cells: [clock(ms / 1000), eyesText(eyes[Math.floor(mid / step)] ?? null), seen.length ? seen.join(", ") : say(t, "none")] };
          })}
        />
      </AsTable>
    </section>
  );
}
/** A line that stops where there is nothing. A lone moment becomes a dot, because the line's ends are round. */
function pathOf(values: Array<number | null>, x: (i: number) => number, y: (v: number) => number): string {
  let d = "";
  values.forEach((v, i) => {
    if (v === null) return;
    const at = `${x(i).toFixed(1)},${y(v).toFixed(1)}`, alone = (values[i - 1] ?? null) === null;
    d += alone ? `M${at}h0` : `L${at}`;
  });
  return d;
}

// ---------------------------------------------------------------------------------------------- the heat map
function Heat({ trace, before, game }: { trace: Trace; before: Trace | null; game: boolean }) {
  const t = useT();
  const f = useFormat();
  const now = heatOf(trace), then = before && heatOf(before);
  const most = Math.max(...(now?.shares ?? [0]), ...(then?.shares ?? [0])), names = [t(game ? "challenge.thisGame" : "challenge.thisRide"), t(game ? "challenge.gameBefore" : "challenge.rideBefore")];
  return (
    <section>
      <h4>{say(t, "title.heat")}</h4>
      {now ? (
        <>
          <p>
            {say(t, "about.heat")} {now.searching && say(t, "about.heat.search")}
          </p>
          <HeatStrip shares={now.shares} most={most} name={then ? names[0]! : null} />
          {then && <HeatStrip shares={then.shares} most={most} name={names[1]!} />}
          <p className="eyechart__scale" dir="ltr">
            <span>{say(t, "less")}</span>
            <span className="eyechart__ramp" aria-hidden="true" />
            <span>{say(t, "more")}</span>
          </p>
          <AsTable>
            <StackTable
              caption={say(t, "title.heat")}
              head={[say(t, "title.heat"), names[0]!, ...(then ? [names[1]!] : [])]}
              rows={now.shares.map((v, i) => ({ key: i, cells: [say(t, "heat.strip", { n: i + 1, of: now.shares.length }), f.pct(v), ...(then ? [f.pct(then.shares[i])] : [])] }))}
            />
          </AsTable>
        </>
      ) : (
        <p className="app-muted">{say(t, "noHeat")}</p>
      )}
    </section>
  );
}
function HeatStrip({ shares, most, name }: { shares: number[]; most: number; name: string | null }) {
  const t = useT();
  const f = useFormat();
  const c = useCursor(shares.length), w = c.width / shares.length;
  return (
    <div className="eyechart__heat">
      {name && <p>{name}</p>}
      <div {...c.props} className="trend" aria-label={`${say(t, "title.heat")}${name ? `, ${name}` : ""}. ${say(t, "keys")}`}>
        <div className="eyechart__cells" aria-hidden="true">
          {shares.map((v, i) => (
            <span key={i} className={c.at === i ? "is-active" : undefined} style={{ background: `color-mix(in oklab, var(--chart-1) ${Math.round((v / most) * 100)}%, var(--chart-band))` }} />
          ))}
        </div>
        {c.at !== null && (
          <Tip x={(c.at + 0.5) * w} width={c.width} spoken={c.byKeys} value={say(t, "heat.share", { share: f.pct(shares[c.at]) })}>
            <p>{say(t, "heat.strip", { n: c.at + 1, of: shares.length })}</p>
          </Tip>
        )}
      </div>
      <p className="eyechart__edges" dir="ltr" aria-hidden="true">
        <span>{say(t, "left")}</span>
        <span>{say(t, "middle")}</span>
        <span>{say(t, "right")}</span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- facing the screen
function Facing({ facing }: { facing: number[] }) {
  const t = useT();
  const c = useCursor(facing.length), total = facing.length, x = (s: number) => (s / total) * c.width;
  const runs: Array<{ from: number; to: number; is: number }> = [];
  facing.forEach((is, i) => {
    const last = runs.at(-1);
    if (last?.is === is) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, is });
  });
  if (!total) return null;
  const until = (r: { from: number; to: number }) => say(t, "until", { from: clock(r.from), to: clock(r.to) });
  const run = c.at === null ? null : runs.find((r) => c.at! < r.to)!;
  return (
    <section>
      <h4>{say(t, "title.facing")}</h4>
      <Key items={[2, 1, 0].filter((k) => k === 2 || facing.includes(k)).map((k) => [`facing${k}`, say(t, `facing.${k}`)])} />
      <div {...c.props} className="trend" aria-label={`${say(t, "title.facing")}. ${say(t, "keys")}`}>
        <svg width={c.width} height={50} aria-hidden="true" className="trend__svg">
          {runs.map((r) => (
            <rect key={r.from} x={x(r.from)} width={Math.max(1.5, x(r.to) - x(r.from) - (r.to < total ? 1.5 : 0))} y={r.is === 2 ? 4 : 0} height={r.is === 2 ? 16 : 24} rx={2} className={`eyechart__facing${r.is}`} />
          ))}
          {ticks(0, total, c.width).map((s) => (
            <text key={s} x={x(s)} y={32} className="trend__tick" textAnchor={s === 0 ? "start" : x(s) > c.width - 16 ? "end" : "middle"} dominantBaseline="hanging">
              {clock(s)}
            </text>
          ))}
        </svg>
        {run && (
          <Tip x={x(c.at! + 0.5)} width={c.width} spoken={c.byKeys} value={say(t, `facing.${run.is}`)}>
            <p>{until(run)}</p>
          </Tip>
        )}
      </div>
      <AsTable>
        {runs.length === 1 && runs[0]!.is === 2 ? (
          <p>{say(t, "allFacing")}</p>
        ) : (
          <StackTable caption={say(t, "title.facing")} head={[say(t, "time"), say(t, "stretch")]} rows={runs.map((r) => ({ key: r.from, cells: [until(r), say(t, `facing.${r.is}`)] }))} />
        )}
      </AsTable>
    </section>
  );
}
