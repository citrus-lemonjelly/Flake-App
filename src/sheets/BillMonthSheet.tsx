import { useState } from 'react';
import { billsDue, usualChanges, weekRanges } from '../engine';
import type { Cents } from '../model/types';
import { movePayment, setBillAmount } from '../store/actions';
import { useData, useDerived, useStore, useUpdate } from '../state/store';
import { useAdoptUsual } from '../ui/UsualNotice';
import { useUI } from '../state/ui';
import { MoneyField, Sheet } from '../ui/components';
import { money, monthYear, shortDate, weekdayDate } from '../ui/format';
import { useBillActions } from '../ui/billActions';
import { AmountSheet } from './AmountSheet';

/**
 * One payment of a regular payment: what it comes to this time (for ones that
 * change), paid or not, moving it to next week, and a way to edit it.
 */
export function BillMonthSheet({ itemKind, itemId, dueDate }: { itemKind: 'bill' | 'debt'; itemId: string; dueDate: string }) {
  const data = useData();
  const update = useUpdate();
  const ui = useUI();
  const act = useBillActions();
  const store = useStore();
  const { today } = useDerived();
  const adopt = useAdoptUsual();
  const o = billsDue(data, dueDate, dueDate).find((b) => b.item.itemKind === itemKind && b.item.itemId === itemId);
  const [amount, setAmount] = useState<Cents | null>(o?.amount ?? null);
  if (!o) return null;
  const usual = o.item.amount;
  const nextWeek = weekRanges(data, o.payDate, 2)[1]!.start;
  const save = () => {
    const next = amount === null || amount === usual ? null : amount;
    if (next !== (o.changed ? o.amount : null)) update((d) => setBillAmount(d, { itemKind, itemId, dueDate, planned: o.planned }, next));
  };
  return (
    <Sheet
      title={`${o.item.name} · ${o.item.repeat ? shortDate(dueDate) : monthYear(dueDate)}`}
      onClose={ui.close}
      footer={
        <>
          <button
            className="btn ghost"
            onClick={() => {
              save();
              act.edit(o.item);
            }}
          >
            Edit
          </button>
          <button
            className="btn primary"
            disabled={amount === null}
            onClick={() => {
              save();
              const c = usualChanges(store.get(), today).find((u) => u.item.itemKind === itemKind && u.item.itemId === itemId);
              if (c) ui.toast(`${o.item.name} has been ${money(c.amount)} ${c.count} times in a row`, { label: `Make it the usual`, onClick: () => adopt(c) });
              else ui.toast(amount !== usual ? `${o.item.name} is ${money(amount!)} this time` : 'Saved');
              ui.close();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div className="def-block" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 13 }}>
        <div>
          <div className="faint">Due</div>
          <b>{weekdayDate(o.dueDate)}</b>
        </div>
        <div>
          <div className="faint">{o.paid ? 'Paid' : 'Paid on'}</div>
          <b>
            {weekdayDate(o.payDate)}
            {o.auto && ' · autopay'}
          </b>
        </div>
      </div>
      {o.item.saves ? (
        <p className="muted" style={{ fontSize: 13 }}>This one is saved for in parts, so its amount is set on the payment. Use Edit to change it.</p>
      ) : (
        <MoneyField
          label="This time's amount"
          value={amount}
          onChange={setAmount}
          hint={
            <>
              {o.estimated ? `A guess from earlier ones; usually ${money(usual)}.` : `Usually ${money(usual)}.`} Change it when it's different this time, like a high power bill.{' '}
              {amount !== usual && (
                <button className="link" style={{ fontSize: 12 }} onClick={() => setAmount(usual)}>
                  Use {money(usual)}
                </button>
              )}
            </>
          }
        />
      )}
      {itemKind === 'bill' && (
        <p style={{ margin: '0 0 12px' }}>
          <button className="link" onClick={() => ui.open(<AmountSheet billId={itemId} />)}>
            See past amounts and how the next one is guessed
          </button>
        </p>
      )}
      <button
        className={`btn block ${o.paid ? 'ghost' : ''}`}
        onClick={() => {
          save();
          act.togglePaid({ ...o, amount: amount ?? o.amount });
          ui.close();
        }}
      >
        {o.paid ? 'Mark not paid' : 'Mark paid'}
      </button>
      {!o.paid && (
        <button
          className="btn block ghost"
          style={{ marginTop: 8 }}
          onClick={() => {
            save();
            update((d) => movePayment(d, { itemKind, itemId, dueDate }, nextWeek));
            ui.toast(`${o.item.name} moved to ${weekdayDate(nextWeek)}`);
            ui.close();
          }}
        >
          Move to next week ({shortDate(nextWeek)})
        </button>
      )}
    </Sheet>
  );
}
