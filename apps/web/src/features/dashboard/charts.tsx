"use client";
import type { PacedBar } from "@places/contracts";
import { fromDecimal } from "@places/domain";

/** The owners' dashboard's target gauge (design-lab «modern bento»): plain SVG, no chart library, with a sentence for screen readers. */

/**
 * The quarter's target as a half ring (design-lab «تارجت الربع»): black up to what's achieved (coral when behind the
 * pace), and a tick where «المفروض نكون هنا النهارده».
 */
export function Gauge({ bar, label, markTitle }: { bar: PacedBar; label: string; markTitle: string }) {
  const goal = fromDecimal(bar.goal), pct = bar.percent ?? 0;
  const mark = bar.expected ? Math.min(100, (fromDecimal(bar.expected) / goal) * 100) : null, behind = mark != null && pct < mark;
  const R = 52, C = Math.PI * R, at = (f: number, r: number) => [65 - r * Math.cos(Math.PI * f), 66 - r * Math.sin(Math.PI * f)] as const;
  const [x1, y1] = mark == null ? [0, 0] : at(mark / 100, 42), [x2, y2] = mark == null ? [0, 0] : at(mark / 100, 62);
  return (
    <svg viewBox="0 0 130 74" className={`gauge ${pct >= 100 ? "done" : behind ? "behind" : ""}`} role="img" aria-label={label}>
      <path d="M13 66 A52 52 0 0 1 117 66" className="trk" />
      {pct > 0 && <path d="M13 66 A52 52 0 0 1 117 66" className="val" strokeDasharray={`${((Math.min(100, pct) / 100) * C).toFixed(1)} ${C.toFixed(1)}`} />}
      {mark != null && <line x1={x1} y1={y1} x2={x2} y2={y2} className="mark"><title>{markTitle}</title></line>}
    </svg>
  );
}
