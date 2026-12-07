import { useState } from 'react';
import { addDays, closeSummary, outlook } from '../engine';
import type { Cents } from '../model/types';
import { closeWeek } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { MoneyField, Segmented, Sheet } from '../ui/components';
import { Tick, useBillActions } from '../ui/billActions';
import { minus, money, rangeText, shortDate, weekdayDate } from '../ui/format';
import { PaycheckSheet } from './EditSheets';

type Choice = 'logged' | 'plan' | 'other';

/**
 * Close a week that's ended: tick what really went out, check the pay that came
 * in, and say what was spent. What's left becomes next week's starting spare.
 * Payments not ticked move on to the next week.
 */
export function CloseWeekSheet({ weekStart }: { weekStart: string }) {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const act = useBillActions();
  const o = outlook(data, today, 1);
  const week = o.open.find((w) => w.start === weekStart) ?? o.open[0];
  const [choice, setChoice] = useState<Choice>(() => (week && week.spent > 0 ? 'logged' : 'plan'));
  const [other, setOther] = useState<Cents | null>(null);
  if (!week) {
    return (
      <Sheet title="Close the week" onClose={ui.close}>
        <p className="muted">That week is already closed.</p>
      </Sheet>
    );
  }
  const spending = choice === 'logged' ? week.spent : choice === 'plan' ? week.budget : (other ?? 0);
  const s = closeSummary(week, spending);
  const next = addDays(week.end, 1);

  return (
    <Sheet
      title={`Close ${rangeText(week.start, week.end)}`}
      onClose={ui.close}
      footer={
        <button
          className="btn primary"
          disabled={choice === 'other' && other === null}
          onClick={() => {
            update((d) =>
              closeWeek(d, {
                weekStart: week.start,
                spare: s.spare,
                spending,
                unpaid: s.unpaid.map((u) => ({ itemKind: u.item.itemKind, itemId: u.item.itemId, dueDate: u.dueDate })),
                moveTo: next,
              }),
            );
            ui.toast(`Week closed · ${money(s.spare)} spare${s.unpaid.length ? ` · ${s.unpaid.length} moved to next week` : ''}`);
            ui.close();
          }}
        >
          Close the week · {money(s.spare, true)} spare
        </button>
      }
    >
      <div className="form-section" style={{ marginTop: 0 }}>
        What went out
      </div>
      {week.lines.length ? (
        <ul className="list">
          {week.lines.map((l) => (
            <li key={`${l.item.itemKind}:${l.item.itemId}:${l.dueDate}`}>
              <Tick done={l.paid} label={l.paid ? `Mark ${l.item.name} not paid` : `Mark ${l.item.name} paid`} onClick={() => act.togglePaid(l)} />
              <div className="grow">
                {l.item.name}
                <div className="sub">
                  {l.carried && !l.paid && `Was due ${shortDate(l.dueDate)} · `}
                  {l.fromPot && 'From set-aside · '}
                  {l.paid ? `Paid ${shortDate(l.payDate)}` : `Not ticked: moves to ${weekdayDate(next)}`}
                </div>
              </div>
              <span className="num">{money(l.amount)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="faint">Nothing was due to go out.</p>
      )}
      <p className="faint" style={{ fontSize: 12, margin: '6px 0 0' }}>
        Came to a different amount? Tap it on the Weeks page first, or tick it and use “Different amount?”.
      </p>

      <div className="form-section">Pay that came in</div>
      {week.income.length ? (
        <ul className="list">
          {week.income.map((i) => (
            <li key={i.key}>
              <div className="grow">
                {i.name}
                <div className="sub">
                  {weekdayDate(i.date)}
                  {i.payday && i.payday.basis !== 'actual' && (
                    <>
                      {' · '}
                      <button className="link" style={{ fontSize: 12 }} onClick={() => ui.open(<PaycheckSheet sourceId={i.payday!.sourceId} payday={i.payday!.payday} focus="amount" />)}>
                        Different amount?
                      </button>
                    </>
                  )}
                </div>
              </div>
              <span className="num">+{money(i.amount)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="faint">No pay this week.</p>
      )}

      <div className="form-section">Spending</div>
      <Segmented
        label="Spending to count"
        value={choice}
        onChange={setChoice}
        options={[
          { value: 'logged', label: `Logged ${money(week.spent, true)}` },
          { value: 'plan', label: `The plan ${money(week.budget, true)}` },
          { value: 'other', label: 'Other' },
        ]}
      />
      <p className="faint" style={{ fontSize: 12 }}>Didn’t log everything? Count the plan, or put in your best guess.</p>
      {choice === 'other' && <MoneyField label="What you spent" value={other} allowEmpty onChange={setOther} />}

      <div className="def-block close-math" style={{ marginTop: 12 }}>
        <div className="row">
          <span className="muted">Spare at the start</span>
          <span className="num">{money(week.spareStart)}</span>
        </div>
        <div className="row">
          <span className="muted">Pay in</span>
          <span className="num">+{money(s.inTotal)}</span>
        </div>
        <div className="row">
          <span className="muted">Paid out</span>
          <span className="num">{minus(s.paidTotal)}</span>
        </div>
        <div className="row">
          <span className="muted">Spending</span>
          <span className="num">{minus(spending)}</span>
        </div>
        {s.setAside > 0 && (
          <div className="row">
            <span className="muted">Set aside for yearly payments</span>
            <span className="num">{minus(s.setAside)}</span>
          </div>
        )}
        <div className="row total">
          <span>Spare after the week</span>
          <span className="num">{money(s.spare)}</span>
        </div>
      </div>
    </Sheet>
  );
}
