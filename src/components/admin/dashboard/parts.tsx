import { type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

/**
 * Dashboard figures deliberately have no box of their own.
 *
 * The old dashboard drew eight identically bordered tiles, which gave
 * "Gift card sales" the same visual weight as "Today's revenue". These
 * parts carry hierarchy in type size and grouping instead, and the single
 * surrounding Panel supplies the one border that is actually needed.
 */

const SIZE = {
  hero: "text-4xl md:text-5xl",
  lg: "text-2xl",
  md: "text-xl",
} as const;

export function Figure({
  label,
  value,
  sub,
  size = "md",
  children,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  size?: keyof typeof SIZE;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wider text-body/70">{label}</p>
      <p className={`mt-1.5 font-semibold tabular-nums leading-none text-text ${SIZE[size]}`}>{value}</p>
      {(sub || children) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-body">
          {children}
          {sub && <span>{sub}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * Change against a comparison period.
 *
 * With nothing to compare against, this says so rather than printing a
 * confident "+100%" — a first day of trading is not a hundred per cent up.
 */
export function Delta({ current, previous, period }: { current: number; previous: number; period: string }) {
  if (previous <= 0) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-body/60">
        <Minus className="h-3 w-3" aria-hidden />
        no comparison
      </span>
    );
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  const flat = pct === 0;
  const up = pct > 0;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  const tone = flat ? "text-body/70 bg-sand" : up ? "text-[#3a6b2e] bg-[#e7f0e3]" : "text-[#8a2208] bg-[#fbe9e7]";
  return (
    <span className={`inline-flex items-center gap-0.5 whitespace-nowrap rounded-full px-2 py-0.5 font-medium tabular-nums ${tone}`}>
      <Icon className="h-3 w-3" aria-hidden />
      {flat ? "level" : `${up ? "+" : ""}${pct}%`}
      <span className="font-normal opacity-70">&nbsp;vs {period}</span>
    </span>
  );
}

/**
 * A row of lesser figures, separated by rules rather than boxed.
 *
 * Takes its items as an array so it can put the dividing padding on each
 * one; the rules only appear once the row is genuinely side by side, since
 * a vertical rule between stacked items reads as an accident.
 */
export function FigureStrip({ items }: { items: ReactNode[] }) {
  return (
    <div className="grid grid-cols-2 gap-6 border-t border-sand pt-6 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-sand">
      {items.map((item, i) => (
        <div key={i} className="lg:px-6 lg:first:pl-0 lg:last:pr-0">
          {item}
        </div>
      ))}
    </div>
  );
}
