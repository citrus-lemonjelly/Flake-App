import { useMemo, useState } from 'react';
import { paycheckPlan, sum } from '../engine';
import { useData, useToday } from '../state/store';
import { useUI } from '../state/ui';
import { Sheet } from '../ui/components';
import { money, shortDate, weekdayDate } from '../ui/format';
import { KIND_ONE, KINDS } from '../ui/kinds';

/**
 * Each payday and everything it has to cover until the next one: payments,
 * the spending plan for those days and any set-asides. What's left carries on.
 */
export function PaycheckPlanSheet() {
  const data = useData();
  const today = useToday();
  const ui = useUI();
  const plan = useMemo(() => paycheckPlan(data, today, 4), [data, today]);
  const [i, setI] = useState(0);
  const p = plan[i];

  if (!p) {
    return (
      <Sheet title="Paycheck plan" onClose={ui.close}>
        <p className="muted">Add your paychecks first: Flake needs two paydays to know what each one covers.</p>
      </Sheet>
    );
  }
  const byKind = KINDS.map((k) => ({ k, amount: sum(p.lines.filter((l) => l.item.kind === k).map((l) => l.amount)) })).filter((x) => x.amount > 0);
  const parts = [...byKind.map((x) => ({ cls: `k-${x.k}`, label: KIND_ONE[x.k], amount: x.amount })), { cls: 'k-spend', label: 'Spending', amount: p.spending }, ...(p.setAside ? [{ cls: 'k-sa', label: 'Set aside', amount: p.setAside }] : [])];
  const scale = Math.max(p.amount, p.covers);
  const who = p.names.map((n) => n.replace(/[’']s paycheck$/i, '').replace(/ paycheck$/i, '')).join(' + ');

  return (
    <Sheet title="Paycheck plan" onClose={ui.close}>
      <div className="chipbar" role="radiogroup" aria-label="Payday" style={{ marginTop: 0 }}>
        {plan.map((x, k) => (
          <button key={x.date} role="radio" aria-checked={k === i} aria-pressed={k === i} onClick={() => setI(k)}>
            {weekdayDate(x.date)} · <span className="num">{money(x.amount, true)}</span>
          </button>
        ))}
      </div>

      <section className="dcard" aria-label={`${weekdayDate(p.date)} paycheck`} style={{ marginTop: 10 }}>
        <div className="label">
          {who} · {weekdayDate(p.date)}
        </div>
        <div className="big">+{money(p.amount)}</div>
        <div className="facts">
          <span>
            Covers {p.days} days, to {weekdayDate(p.until)}
          </span>
        </div>
        <div className="mixbar" aria-hidden="true">
          {parts.map((x) => (
            <span key={x.label} className={x.cls} style={{ width: `${(x.amount / scale) * 100}%` }} />
          ))}
        </div>
        <div className="mixkey">
          {parts.map((x) => (
            <span key={x.label}>
              <i className={`kdot ${x.cls}`} />
              {x.label} <b className="num">{money(x.amount, true)}</b>
            </span>
          ))}
        </div>
        <div className="rows">
          <div>
            <span>This paycheck minus what it covers</span>
            <span className="num">{money(p.amount - p.covers)}</span>
          </div>
          <div>
            <span>{i === 0 ? 'Spare before this payday' : 'Carried from the payday before'}</span>
            <span className="num">{money(p.carried)}</span>
          </div>
          <div className="total">
            <span>{p.left >= 0 ? 'Spare before the next payday' : 'Short before the next payday'}</span>
            <span className={`num ${p.left < 0 ? 'short' : ''}`}>{money(Math.abs(p.left))}</span>
          </div>
        </div>
      </section>

      {p.heavy && (
        <div className="ask warn" style={{ marginTop: 12 }}>
          <h3>
            {p.heavy.item.name} takes {Math.round((p.heavy.amount / p.amount) * 100)}% of this paycheck
          </h3>
          <p>{plan[i - 1] ? `Setting some of it aside from the ${shortDate(plan[i - 1]!.date)} paycheck would even the two out.` : 'Keeping some back from the paycheck before would even them out.'}</p>
        </div>
      )}

      <div className="form-section">What it pays for</div>
      <ul className="list">
        {p.lines.map((l) => (
          <li key={`${l.item.itemKind}:${l.item.itemId}:${l.dueDate}`}>
            <i className={`kdot k-${l.item.kind}`} aria-hidden="true" />
            <div className="grow">
              {l.item.name}
              <div className="sub">
                {weekdayDate(l.payDate)}
                {l.paid && ' · paid'}
                {l.estimated && ' · estimate'}
              </div>
            </div>
            <span className="num">{money(l.amount)}</span>
          </li>
        ))}
        <li>
          <i className="kdot k-spend" aria-hidden="true" />
          <div className="grow">
            Everyday spending
            <div className="sub">{p.days} days of the weekly plan</div>
          </div>
          <span className="num">{money(p.spending)}</span>
        </li>
        {p.setAside > 0 && (
          <li>
            <i className="kdot k-sa" aria-hidden="true" />
            <div className="grow">
              Set aside for yearly payments
              <div className="sub">Paid from the pot when they’re due</div>
            </div>
            <span className="num">{money(p.setAside)}</span>
          </li>
        )}
      </ul>
    </Sheet>
  );
}
