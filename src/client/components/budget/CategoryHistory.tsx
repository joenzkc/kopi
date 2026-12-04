import { useId } from 'react';
import type { BudgetHistoryPoint } from '@shared/types';
import { useFinancialValues } from '../../lib/valueVisibility';

const muted = { color: 'var(--text-muted)' };

function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Colour for one month of history, shared by the panel chart and the Budget table's Last 3 mo column. */
export function historyBarColor(p: BudgetHistoryPoint): string {
  if (!p) return 'var(--bg-subtle)';
  // Ended overspent, as Actual counts it (carry-in included).
  if (p.balance < 0) return 'var(--negative)';
  // Something happened and it didn't end overspent: spending, a refund, or money set aside with nothing spent.
  if (p.spent !== 0 || p.budgeted !== 0) return 'var(--budget-ok)';
  return 'var(--bg-subtle)';
}

function shortMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-SG', { month: 'short' });
}

/** Bars of spending per month, with a tick at what was budgeted. Red only where the month ended overspent (negative
 *  balance, as Actual counts it): spending past the month's budget that earlier savings covered isn't overspending. */
export function CategoryHistory({ months, points, baseCurrency }: { months: string[]; points: BudgetHistoryPoint[]; baseCurrency: string }) {
  const headingId = useId();
  const { formatMoney, formatWhole } = useFinancialValues();
  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);
  const compactAmount = (cents: number) =>
    Math.abs(cents) >= 100_000 ? formatMoney(cents / 100, baseCurrency, true) : formatWhole(cents / 100, baseCurrency);
  const scale = Math.max(1, ...points.map((p) => Math.max(p?.spent ?? 0, p?.budgeted ?? 0)));
  const hasBudgetLine = points.some((p) => (p?.budgeted ?? 0) > 0);
  // Averages leave out the month in progress, which would drag them down.
  const thisMonth = monthKey();
  const done = points.filter((p, i): p is NonNullable<BudgetHistoryPoint> => p !== null && months[i] < thisMonth);
  const avg = (key: 'spent' | 'budgeted') => Math.round(done.reduce((s, p) => s + p[key], 0) / done.length);

  return (
    <section className="flex flex-col gap-2.5" aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-label" style={muted}>
          Last {months.length} months
        </h3>
        {hasBudgetLine && (
          <span className="inline-flex items-center gap-1.5 text-caption" style={muted}>
            <span aria-hidden="true" className="inline-block h-0.5 w-3 rounded-full" style={{ backgroundColor: 'var(--text-secondary)' }} />
            Budget
          </span>
        )}
      </div>
      <div
        role="img"
        aria-label={months.map((m, i) => `${shortMonth(m)} ${points[i] ? `${money(points[i]!.spent)} spent of ${money(points[i]!.budgeted)}${points[i]!.balance < 0 ? ', overspent' : ''}` : 'no data'}`).join(', ')}
        className="flex h-32 items-end justify-between gap-3 pt-1"
      >
        {months.map((m, i) => {
          const p = points[i];
          return (
            <div key={m} className="flex h-full min-w-0 flex-1 flex-col items-center gap-1.5">
              <span className="text-[11px] font-medium tabular-nums" style={{ color: p && p.balance < 0 ? 'var(--negative)' : 'var(--text-secondary)' }}>
                {p ? compactAmount(p.spent) : '—'}
              </span>
              <div className="relative w-full max-w-[3rem] flex-1">
                {p && (
                  <>
                    {/* A month with nothing spent still gets a stub, so money set aside shows as lime. */}
                    <span
                      className="absolute inset-x-0 bottom-0 rounded-lg"
                      style={{
                        height: `${Math.max(0, (p.spent / scale) * 100)}%`,
                        minHeight: 4,
                        backgroundColor: historyBarColor(p),
                      }}
                    />
                    {p.budgeted > 0 && (
                      <span
                        className="absolute -inset-x-1 h-0.5 rounded-full"
                        style={{
                          bottom: `${(p.budgeted / scale) * 100}%`,
                          backgroundColor: 'var(--text-primary)',
                          boxShadow: '0 0 0 1px var(--bg-surface)',
                        }}
                      />
                    )}
                  </>
                )}
              </div>
              <span className="text-caption" style={muted}>
                {shortMonth(m)}
              </span>
            </div>
          );
        })}
      </div>
      {done.length > 0 && (
        <span className="text-caption tabular-nums" style={muted}>
          Average {money(avg('spent'))} spent · {money(avg('budgeted'))} budgeted
        </span>
      )}
    </section>
  );
}
