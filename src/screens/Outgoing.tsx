import { useMemo, useState } from 'react';
import { activeItems, addDays, addMonths, billItems, billsDue, expectedPay, live, makeDate, monthlyAmount, paychecksPerYear, repeatPurchases, setAsidePlan, sum, weekOf, yearMonth, type BillItem, type BillOccurrence, type OutKind } from '../engine';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { Tick, useBillActions } from '../ui/billActions';
import { money, shortDate } from '../ui/format';
import { KINDS, KIND_MANY, KIND_ONE, scheduleText } from '../ui/kinds';
import { BillMonthSheet } from '../sheets/BillMonthSheet';
import { BillSheet, DebtSheet } from '../sheets/EditSheets';
import { ImportStatementSheet } from '../sheets/ImportStatementSheet';
import { addRegular, endBill, ignoreRepeat, setSmooth, toRegular } from '../store/actions';
import { Toggle } from '../ui/components';

type Filter = 'all' | OutKind;

/** Everything that goes out regularly, grouped by kind, with this month ticked off. */
export function Outgoing() {
  const data = useData();
  const today = useToday();
  const ui = useUI();
  const update = useUpdate();
  const act = useBillActions();
  const [filter, setFilter] = useState<Filter>('all');

  const { year, month1 } = yearMonth(today);
  const monthStart = makeDate(year, month1, 1);
  const monthEnd = addDays(addMonths(monthStart, 1), -1);
  const monthName = new Date(`${monthStart}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

  const { items, ended, month, perKind, total, takeHome } = useMemo(() => {
    const active = activeItems(data, today);
    const all = billItems(data);
    const ended = all.filter((i) => i.endsOn && i.itemKind === 'bill' && !active.some((a) => a.item.itemId === i.itemId && a.item.itemKind === 'bill'));
    const month = billsDue(data, monthStart, monthEnd);
    const perKind = Object.fromEntries(KINDS.map((k) => [k, sum(active.filter((a) => a.item.kind === k && !a.item.endsOn).map((a) => monthlyAmount(a.item)))])) as Record<OutKind, number>;
    const takeHome = sum(live(data.incomes).map((s) => Math.round((expectedPay(data, s).amount * paychecksPerYear(s.schedule)) / 12)));
    return { items: active, ended, month, perKind, total: sum(Object.values(perKind)), takeHome };
  }, [data, today, monthStart, monthEnd]);

  const paid = month.filter((o) => o.paid);
  const monthTotal = sum(month.map((o) => o.amount));
  const paidTotal = sum(paid.map((o) => o.amount));
  const share = monthTotal ? paidTotal / monthTotal : 0;
  const C = 2 * Math.PI * 36;

  const occFor = (i: BillItem) => month.filter((o) => o.item.itemKind === i.itemKind && o.item.itemId === i.itemId);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Outgoing</h1>
          <div className="sub">Bills, subscriptions, debt payments and everything else that repeats</div>
        </div>
        <div className="actions">
          <button className="btn small" onClick={() => ui.go('add', { addKind: 'bill' })}>
            + Add
          </button>
        </div>
      </header>

      <div className="plan-grid">
        <div className="card">
          <div className="label">Every month, before spending</div>
          <div className="num" style={{ fontSize: 32 }}>
            {money(total, true)}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            {items.length} regular payments{takeHome ? ` · ${Math.round((total / takeHome) * 100)}% of take-home` : ''}
          </div>
          <div className="mixbar" aria-hidden="true">
            {KINDS.filter((k) => perKind[k] > 0).map((k) => (
              <span key={k} className={`k-${k}`} style={{ width: `${(perKind[k] / (total || 1)) * 100}%` }} />
            ))}
          </div>
          <div className="mixkey">
            {KINDS.filter((k) => perKind[k] > 0).map((k) => (
              <span key={k}>
                <i className={`kdot k-${k}`} />
                {KIND_MANY[k]} <b className="num">{money(perKind[k], true)}</b>
              </span>
            ))}
          </div>
        </div>
        <div className="card summary">
          <svg className="ring" width="88" height="88" viewBox="0 0 88 88" role="img" aria-label={`${Math.round(share * 100)}% of ${monthName}'s payments paid`}>
            <circle className="track" cx="44" cy="44" r="36" fill="none" strokeWidth="11" />
            <circle className="fill" cx="44" cy="44" r="36" fill="none" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${(C * share).toFixed(1)} ${C.toFixed(1)}`} transform="rotate(-90 44 44)" />
            <text x="44" y="50" textAnchor="middle" fontSize="18">
              {Math.round(share * 100)}%
            </text>
          </svg>
          <div>
            <div className="num" style={{ fontSize: 24 }}>
              {money(monthTotal - paidTotal)}
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              still to pay in {monthName}
            </div>
            <div className="faint" style={{ fontSize: 12 }}>
              {money(paidTotal, true)} of {money(monthTotal, true)} paid · {paid.length} of {month.length} payments
            </div>
          </div>
        </div>
      </div>

      <RepeatPurchases />
      <YearlyCard />

      <div className="chipbar" role="group" aria-label="Show">
        {(['all', ...KINDS] as Filter[]).map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : KIND_MANY[f]}
          </button>
        ))}
      </div>

      <div className="plan-grid">
        {KINDS.filter((k) => filter === 'all' || filter === k).map((k) => {
          const list = items.filter((a) => a.item.kind === k).sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999'));
          if (!list.length && filter === 'all') return null;
          return (
            <section key={k}>
              <div className="group-head">
                <i className={`kdot k-${k}`} />
                <b>{KIND_MANY[k]}</b>
                <span className="num">
                  {money(perKind[k], true)}
                  <small> /mo</small>
                </span>
              </div>
              <div className="lines">
                {list.length ? (
                  <ul className="list">
                    {list.map(({ item, next }) => (
                      <Row key={`${item.itemKind}:${item.itemId}`} item={item} next={next} occ={occFor(item)} today={today} onTick={act.togglePaid} />
                    ))}
                  </ul>
                ) : (
                  <div className="empty">
                    No {KIND_MANY[k].toLowerCase()} yet.{' '}
                    <button className="link" onClick={() => ui.go('add', { addKind: k })}>
                      Add one
                    </button>
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {ended.length > 0 && (filter === 'all' || ended.some((e) => e.kind === filter)) && (
        <>
          <div className="section-title">Stopped</div>
          <div className="lines">
            <ul className="list">
              {ended
                .filter((e) => filter === 'all' || e.kind === filter)
                .map((e) => (
                  <li key={e.itemId}>
                    <div className="line-main">
                      <b>{e.name}</b>
                      <span className="sub">
                        {KIND_ONE[e.kind]} · stopped {shortDate(e.endsOn!)}
                      </span>
                    </div>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        update((d) => endBill(d, e.itemId, undefined));
                        ui.toast(`${e.name} is back on`);
                      }}
                    >
                      Restart
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        </>
      )}

      <div style={{ margin: '18px 4px' }}>
        <button className="link" onClick={() => ui.open(<ImportStatementSheet />)}>
          Missing something? Find payments in a bank statement
        </button>
      </div>
    </>
  );
}

/**
 * One regular payment. The tick marks its next payment this month paid, but
 * only once it's due within a week, so a weekly payment can't be ticked off for
 * the end of the month by accident. Tap the name for this time's amount, or to edit it.
 */
function Row({ item, next, occ, today, onTick }: { item: BillItem; next: string | null; occ: BillOccurrence[]; today: string; onTick: (o: BillOccurrence) => void }) {
  const ui = useUI();
  const unpaid = occ.filter((o) => !o.paid);
  const soon = unpaid.find((o) => o.payDate <= addDays(today, 7));
  const lastPaid = [...occ].reverse().find((o) => o.paid);
  const tickable = soon ?? (!unpaid.length ? lastPaid : undefined);
  let status: { text: string; cls: string };
  if (!occ.length) status = { text: next ? `Next ${shortDate(next)}` : 'Not due', cls: 'status-due' };
  else if (!unpaid.length) status = { text: occ.length > 1 ? `All ${occ.length} paid` : 'Paid', cls: 'status-paid' };
  else
    status = {
      text: `${occ.length > 1 ? `${occ.length - unpaid.length} of ${occ.length} · ` : ''}Due ${shortDate(unpaid[0]!.dueDate)}`,
      cls: unpaid[0]!.payDate <= addDays(today, 3) ? 'status-soon' : 'status-due',
    };
  const open = () => {
    const o = soon ?? unpaid[0] ?? lastPaid;
    if (o) ui.open(<BillMonthSheet itemKind={item.itemKind} itemId={item.itemId} dueDate={o.dueDate} />);
    else ui.open(item.itemKind === 'bill' ? <BillSheet id={item.itemId} /> : <DebtSheet id={item.itemId} />);
  };
  return (
    <li>
      {tickable ? (
        <Tick done={tickable.paid} label={tickable.paid ? `Mark ${item.name} not paid` : `Mark ${item.name} paid for ${shortDate(tickable.dueDate)}`} onClick={() => onTick(tickable)} />
      ) : (
        <span className="tick-space" />
      )}
      <button className="line-main" onClick={open}>
        <b>{item.name}</b>
        <span className="sub">
          {scheduleText(item)}
          {item.autoTickSince && ' · autopay'}
          {item.smooth && ' · set aside weekly'}
          {item.estimate && item.estimate !== 'usual' && ' · amount guessed'}
          {item.endsOn && ' · last one'}
        </span>
      </button>
      <span className="line-amt">
        {money(item.amount)}
        <small className={status.cls}>{status.text}</small>
      </span>
    </li>
  );
}

/**
 * Payments every few months or once a year, each with a switch to put a
 * little aside every week so the bill doesn't land on one week.
 */
function YearlyCard() {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const list = activeItems(data, today).filter((a) => a.item.itemKind === 'bill' && a.item.every > 1 && !a.item.endsOn);
  if (!list.length) return null;
  const week = weekOf(data, today);
  const lines = setAsidePlan(data, week, week).byWeek.get(week) ?? [];
  const weekly = sum(lines.map((l) => l.amount));
  return (
    <section className="card" aria-label="Yearly and every-few-months payments" style={{ marginTop: 14 }}>
      <h3>
        Yearly &amp; every few months
        <span className="faint" style={{ fontSize: 13, fontWeight: 600 }}>
          {weekly ? `${money(weekly)} set aside this week` : `${money(sum(list.map((a) => a.item.amount)), true)} a cycle`}
        </span>
      </h3>
      {list
        .sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999'))
        .map(({ item, next }) => {
          const line = lines.find((l) => l.item.itemId === item.itemId);
          const saved = line ? line.saved : 0;
          return (
            <div key={item.itemId} style={{ padding: '6px 0' }}>
              <Toggle
                label={`${item.name} · ${money(item.amount)}${next ? ` on ${shortDate(next)}` : ''}`}
                hint={
                  item.smooth
                    ? line
                      ? `${money(line.amount)} a week for ${line.weeks} weeks · ${money(saved, true)} aside so far`
                      : 'Paid from what’s set aside'
                    : 'Put a little aside each week'
                }
                checked={!!item.smooth}
                onChange={(on) => {
                  update((d) => setSmooth(d, item.itemId, on, today));
                  ui.toast(on ? `${item.name}: set aside weekly from now on` : `${item.name}: paid the usual way`);
                }}
              />
              {item.smooth && line && (
                <div className="pot-bar" aria-hidden="true">
                  <i style={{ width: `${Math.round(((saved + line.amount) / item.amount) * 100)}%` }} />
                </div>
              )}
            </div>
          );
        })}
    </section>
  );
}

/** Purchases logged with the same note on a steady rhythm: offer to track them as a regular payment. */
function RepeatPurchases() {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const found = repeatPurchases(data, today).slice(0, 2);
  const every = { weekly: 'every week', biweekly: 'every other week', monthly: 'every month', quarterly: 'every 3 months', yearly: 'every year' };
  return (
    <>
      {found.map((f) => (
        <div className="ask" key={f.key} style={{ marginTop: 14 }}>
          <h3>
            {f.name} looks regular
          </h3>
          <p>
            Logged {f.count} times, about {every[f.cadence]}, around {money(f.amount)}. Track it as a regular payment so the weeks ahead count it?
          </p>
          <div className="btns">
            <button
              className="btn small"
              onClick={() => {
                update((d) => ignoreRepeat(addRegular(d, toRegular(f, 'other', today)), f.key));
                ui.toast(`${f.name} added · ${money(f.amount)} ${every[f.cadence]}`);
              }}
            >
              Track it
            </button>
            <button
              className="btn small ghost"
              onClick={() => {
                update((d) => ignoreRepeat(d, f.key));
                ui.toast('Got it. Flake won’t suggest that one again.');
              }}
            >
              It’s just spending
            </button>
          </div>
        </div>
      ))}
    </>
  );
}
