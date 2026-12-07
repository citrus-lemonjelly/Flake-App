import { addDays, amountRange, billItems, billsDue, estimateFrom, live, pastAmounts } from '../engine';
import type { Estimate } from '../model/types';
import { upsert } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { Segmented, Sheet, Toggle } from '../ui/components';
import { money, shortDate } from '../ui/format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const mon = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1]!;

/**
 * A payment whose amount changes (power, water): what it's come to lately,
 * how Flake guesses the next one, and whether tight weeks plan for the high end.
 */
export function AmountSheet({ billId }: { billId: string }) {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const bill = live(data.bills).find((b) => b.id === billId);
  const item = billItems(data).find((i) => i.itemKind === 'bill' && i.itemId === billId);
  if (!bill || !item) return null;
  const range = amountRange(data, item);
  const history = pastAmounts(live(data.billPayments), item);
  const next = billsDue(data, today, addDays(today, 400)).find((o) => o.item.itemId === billId && !o.paid);
  const mode: Estimate = bill.estimate ?? 'usual';
  const guessFor = (m: Estimate) => (m === 'usual' || !next ? item.amount : (estimateFrom(history, { ...item, estimate: m }, next.dueDate) ?? item.amount));
  const guess = guessFor(mode);
  const max = Math.max(1, guess, ...range.recent.map((r) => r.amount));
  const set = (fields: Partial<typeof bill>) => update((d) => upsert(d, 'bills', { ...bill, ...fields }));

  return (
    <Sheet title={`${bill.name}: amounts`} onClose={ui.close}>
      <div className="label">{next ? `Next one, ${shortDate(next.dueDate)}` : 'Next one'}</div>
      <div className="num" style={{ fontSize: 34 }}>
        {money(guess)}
      </div>
      <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>
        {bill.planHigh
          ? `The weeks use this. Tight-week warnings plan for ${money(Math.max(guess, range.high))}, the most it’s been lately.`
          : guess === item.amount
            ? `The usual amount${range.recent.length > 1 ? `. Lately ${money(range.low, true)} to ${money(range.high, true)}.` : '.'}`
            : `${money(Math.abs(guess - item.amount))} ${guess > item.amount ? 'more' : 'less'} than the usual ${money(item.amount, true)}.`}
      </p>

      {range.recent.length > 0 ? (
        <div className="hist" role="img" aria-label={`Last ${range.recent.length}: ${range.recent.map((r) => `${mon(r.dueDate)} ${money(r.amount, true)}`).join(', ')}. Next: ${money(guess, true)}`}>
          {[...range.recent.map((r) => ({ m: mon(r.dueDate), v: r.amount, guess: false })), ...(next ? [{ m: mon(next.dueDate), v: guess, guess: true }] : [])].map((b, i) => (
            <div key={i}>
              <span className="v">{money(b.v, true)}</span>
              <i className={b.guess ? 'guess' : ''} style={{ height: `${Math.max(4, Math.round((b.v / max) * 90))}px` }} />
              {b.m}
            </div>
          ))}
        </div>
      ) : (
        <p className="faint" style={{ fontSize: 13 }}>No amounts yet. Tick it paid (and use “Different amount?”) and its history builds up here.</p>
      )}

      <div className="field">
        <label>Guess the next one from</label>
        <Segmented
          label="Guess the next one from"
          value={mode}
          onChange={(estimate) => set({ estimate: estimate === 'usual' ? undefined : estimate })}
          options={[
            { value: 'usual', label: `Usual ${money(guessFor('usual'), true)}` },
            { value: 'avg3', label: `Last 3 ${money(guessFor('avg3'), true)}` },
            { value: 'lastYear', label: `A year ago ${money(guessFor('lastYear'), true)}` },
          ]}
        />
        <div className="hint">The weeks ahead use the guess until you set the real amount. “A year ago” uses the usual amount until there’s a year of history.</div>
      </div>
      <Toggle
        label="Plan tight weeks for the high end"
        hint={`Warn about tight weeks as if it comes to ${money(range.high)}. The weeks still show the guess.`}
        checked={!!bill.planHigh}
        onChange={(planHigh) => set({ planHigh: planHigh || undefined })}
      />
    </Sheet>
  );
}
