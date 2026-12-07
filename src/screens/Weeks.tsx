import { useMemo, useState } from 'react';
import { billItems, firstTightWeek, live, outlook, payOrder, sum, synopsis, weekRanges, type Outlook, type BillOccurrence, type WeekPlan } from '../engine';
import { markBillPaid, markPaidOn, movePayment, setStartingSpare } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { Icon } from '../ui/icons';
import { SwipeRow } from '../ui/Swipe';
import { Tick, useBillActions } from '../ui/billActions';
import { money, rangeText, shortDate, weekdayDate } from '../ui/format';
import { KIND_ONE } from '../ui/kinds';
import { BillMonthSheet } from '../sheets/BillMonthSheet';
import { IncomeSheet, PaycheckSheet } from '../sheets/EditSheets';
import { CloseWeekSheet } from '../sheets/CloseWeekSheet';
import { StartSheet } from '../sheets/StartSheet';
import { WeekSpendingSheet } from '../sheets/WeekSpendingSheet';
import { ImportStatementSheet } from '../sheets/ImportStatementSheet';
import { PaycheckPlanSheet } from '../sheets/PaycheckPlanSheet';
import { WhatIfSheet } from '../sheets/WhatIfSheet';

const weekName = (i: number, w: WeekPlan) => (i === 0 ? 'This week' : i === 1 ? 'Next week' : `Week of ${shortDate(w.start)}`);

/** Home: spare after each of the next six weeks, and everything in the week you pick. */
export function Weeks() {
  const data = useData();
  const today = useToday();
  const ui = useUI();
  const update = useUpdate();
  const o = useMemo(() => outlook(data, today, 6), [data, today]);
  const [sel, setSel] = useState(0);
  const [allCarried, setAllCarried] = useState(false);
  const w = o.weeks[Math.min(sel, o.weeks.length - 1)]!;
  const tight = firstTightWeek(o);
  const nothingYet = live(data.incomes).length === 0 && billItems(data).length === 0;
  const curStart = weekRanges(data, today, 1)[0]!.start;
  // Unticked payments from before the weeks start, counted in this week (when there's no week to close first).
  const carried = o.open.length ? [] : o.weeks[0]!.lines.filter((l) => l.carried && !l.paid);
  const paidAlready = (list: BillOccurrence[]) => {
    update((d) => list.reduce((acc, l) => markPaidOn(acc, { itemKind: l.item.itemKind, itemId: l.item.itemId, dueDate: l.dueDate }, l.planned), d));
    ui.toast(list.length === 1 ? `${list[0]!.item.name} marked paid before this week` : `${list.length} payments marked paid before this week`, {
      label: 'Undo',
      onClick: () =>
        update((d) => list.reduce((acc, l) => markBillPaid(acc, { itemKind: l.item.itemKind, itemId: l.item.itemId, dueDate: l.dueDate, planned: l.planned, today }, false), d)),
    });
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Week by week</h1>
          <div className="sub">{weekdayDate(today)}</div>
        </div>
      </header>

      <div className="stack">
        {nothingYet && (
          <div className="ask">
            <h3>Add what comes in and what goes out</h3>
            <p>Your paychecks, then every bill, subscription and regular payment. Flake works out each week from those.</p>
            <div className="btns">
              <button className="btn small" onClick={() => ui.open(<IncomeSheet />)}>
                Add a paycheck
              </button>
              <button className="btn small ghost" onClick={() => ui.go('add')}>
                Add a payment
              </button>
              <button className="btn small ghost" onClick={() => ui.open(<ImportStatementSheet />)}>
                Find them in a statement
              </button>
            </div>
          </div>
        )}

        {!o.from && !nothingYet && (
          <div className="ask">
            <h3>Where are you starting from?</h3>
            <p>What’s left from your last paycheck, after anything already paid. Every week adds up from here. No bank details needed.</p>
            <div className="btns">
              <button className="btn small" onClick={() => ui.open(<StartSheet />)}>
                Enter an amount
              </button>
              <button
                className="btn small ghost"
                onClick={() => {
                  update((d) => setStartingSpare(d, curStart, 0));
                  ui.toast('Starting from $0');
                }}
              >
                Start from $0
              </button>
            </div>
          </div>
        )}

        {o.open.length > 0 && (
          <div className="ask">
            <h3>Close the week of {rangeText(o.open[0]!.start, o.open[0]!.end)}</h3>
            <p>
              Tick what went out and say what you spent, so {o.open.length > 1 ? 'the weeks after start' : 'this week starts'} from the right number.
              {o.open.length > 1 && ` ${o.open.length} weeks to close.`}
            </p>
            <div className="btns">
              <button className="btn small" onClick={() => ui.open(<CloseWeekSheet weekStart={o.open[0]!.start} />)}>
                Close the week
              </button>
            </div>
          </div>
        )}

        {carried.length > 0 && (
          <div className="ask warn" role="status">
            <h3>
              {carried.length === 1 ? `${carried[0]!.item.name} isn’t ticked off` : `${carried.length} earlier payments aren’t ticked off`}
            </h3>
            <p>
              {carried.length === 1 ? 'It was' : 'They were'} due before this week, so {carried.length === 1 ? 'it’s' : `all ${money(sum(carried.map((l) => l.amount)), true)} is`} counted now as still to
              pay. Paid already? Mark {carried.length === 1 ? 'it' : 'it here'} and it comes off without counting twice.
            </p>
            {(allCarried ? carried : carried.slice(0, 3)).map((l) => (
              <div className="opt" key={`${l.item.itemKind}:${l.item.itemId}:${l.dueDate}`}>
                <span>
                  {l.item.name} · {money(l.amount)} · due {shortDate(l.dueDate)}
                </span>
                <button className="btn small ghost" onClick={() => paidAlready([l])}>
                  Paid already
                </button>
              </div>
            ))}
            {carried.length > 1 && (
              <div className="btns">
                <button className="btn small" onClick={() => paidAlready(carried)}>
                  All {carried.length} paid already
                </button>
                {carried.length > 3 && (
                  <button className="link" onClick={() => setAllCarried(!allCarried)}>
                    {allCarried ? 'Show fewer' : `Show all ${carried.length}`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {!nothingYet && <Glance o={o} />}

        <Hero o={o.weeks} sel={sel} onPick={setSel} />

        {!nothingYet && (
          <div className="tool-row">
            <button className="btn ghost" onClick={() => ui.open(<PaycheckPlanSheet />)}>
              Paycheck plan
            </button>
            <button className="btn ghost" onClick={() => ui.open(<WhatIfSheet />)}>
              What if…
            </button>
          </div>
        )}

        {tight && (
          <div className="ask warn" role="status">
            <h3>
              {tight.level === 'short'
                ? `${weekName(o.weeks.indexOf(tight.week), tight.week)} could run ${money(-tight.spare, true)} short`
                : `${weekName(o.weeks.indexOf(tight.week), tight.week)} is tight: ${money(tight.spare, true)} spare`}
            </h3>
            {(tight.drift !== 0 || tight.highExtra > 0) && (
              <p>
                {tight.drift > 0 && `Spending has run about ${money(o.drift!.perWeek, true)} a week over the plan lately, so this counts that. `}
                {tight.drift < 0 && `Spending has run about ${money(-o.drift!.perWeek, true)} a week under the plan lately, so this counts that. `}
                {tight.highExtra > 0 && `It also plans ${money(tight.highExtra, true)} more for payments set to their high end.`}
              </p>
            )}
            {tight.canWait.length > 0 ? (
              <>
                <p>These are set to go out on payday but aren’t due until later. Paying them on their due date costs nothing:</p>
                {tight.canWait.map(({ o: line, until }) => (
                  <div className="opt" key={`${line.item.itemId}:${line.dueDate}`}>
                    <span>
                      {line.item.name} · {money(line.amount)} on {weekdayDate(until)}
                    </span>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        update((d) => movePayment(d, { itemKind: line.item.itemKind, itemId: line.item.itemId, dueDate: line.dueDate }, until));
                        ui.toast(`${line.item.name} now goes out ${weekdayDate(until)}`);
                      }}
                    >
                      Move
                    </button>
                  </div>
                ))}
              </>
            ) : tight.level === 'short' && tight.week === o.weeks[0] ? (
              <PayOrder o={o} />
            ) : (
              <p>
                {tight.level === 'short'
                  ? `Spending ${money(tight.gap, true)} less that week, or moving a payment to the next payday, would cover it.`
                  : `Less than half a week’s spending to spare. Worth keeping an eye on.`}
              </p>
            )}
            {o.weeks.indexOf(tight.week) !== sel && (
              <div className="btns">
                <button className="link" onClick={() => setSel(o.weeks.indexOf(tight.week))}>
                  See that week
                </button>
              </div>
            )}
          </div>
        )}

        <WeekList w={w} title={weekName(sel, w)} drift={o.drift?.perWeek ?? 0} />
      </div>
    </>
  );
}

function Hero({ o, sel, onPick }: { o: WeekPlan[]; sel: number; onPick: (i: number) => void }) {
  const w = o[sel]!;
  const max = Math.max(1, ...o.map((x) => Math.abs(x.spareEnd)));
  const label = sel === 0 ? 'this week' : sel === 1 ? 'next week' : `the week of ${shortDate(w.start)}`;
  return (
    <section className="dcard" aria-label="Spare after each week">
      <div className="label">Spare after {label}</div>
      <div className={`big ${w.spareEnd < 0 ? 'short' : ''}`}>{money(w.spareEnd, true)}</div>
      <div className="facts">
        <span>
          In <b className="num in">{money(w.inTotal, true)}</b>
        </span>
        <span>
          Out <b className="num out">{money(w.outTotal, true)}</b>
        </span>
        <span>
          Started with <b className="num">{money(w.spareStart, true)}</b>
        </span>
      </div>
      <div className="wk-chart">
        {o.map((x, i) => {
          const h = `${Math.round((Math.abs(x.spareEnd) / max) * 100)}%`;
          return (
            <button key={x.start} className="wk-col" aria-pressed={i === sel} aria-label={`Week of ${rangeText(x.start, x.end)}: ${money(x.spareEnd, true)} spare after`} onClick={() => onPick(i)}>
              <span className={`v ${x.spareEnd < 0 ? 'short' : ''}`}>{money(x.spareEnd, true).replace('.00', '')}</span>
              <span className="plot" aria-hidden="true">
                <span className="up">{x.spareEnd >= 0 && <i style={{ height: h }} />}</span>
                <span className="down">{x.spareEnd < 0 && <i style={{ height: h }} />}</span>
              </span>
              <span className="d">{shortDate(x.start)}</span>
              <span className={`pd ${x.inTotal > 0 ? '' : 'none'}`} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="wk-key">
        <span>
          <i /> Payday that week
        </span>
        <span>Tap a week to see it</span>
      </div>
    </section>
  );
}

function WeekList({ w, title, drift }: { w: WeekPlan; title: string; drift: number }) {
  const ui = useUI();
  const act = useBillActions();
  const left = w.lines.filter((l) => !l.paid).length;
  const open = (l: BillOccurrence) => ui.open(<BillMonthSheet itemKind={l.item.itemKind} itemId={l.item.itemId} dueDate={l.dueDate} />);
  const over = w.spent > w.budget;
  return (
    <section aria-label={title}>
      <div className="wk-title">
        <h2>
          {title} · {rangeText(w.start, w.end)}
        </h2>
        <span>{w.lines.length ? `${left} of ${w.lines.length} to pay` : 'Nothing due'}</span>
      </div>
      <div className="lines">
        <ul className="list">
          {w.income.map((i) => (
            <li key={i.key}>
              <span className="line-ic">
                <Icon name="up" size={20} stroke={2.4} />
              </span>
              <button className="line-main" onClick={() => i.payday && ui.open(<PaycheckSheet sourceId={i.payday.sourceId} payday={i.payday.payday} focus="amount" />)}>
                <b>{i.name}</b>
                <span className="sub">
                  {weekdayDate(i.date)} · {i.extraId ? 'Extra income' : i.payday?.basis === 'actual' ? 'Pay, confirmed' : 'Pay'}
                </span>
              </button>
              <span className="line-amt in">+{money(i.amount)}</span>
            </li>
          ))}
          {w.lines.map((l) => (
            <SwipeRow key={`${l.item.itemKind}:${l.item.itemId}:${l.dueDate}`} label={l.paid ? 'Not paid' : 'Paid'} onSwipe={() => act.togglePaid(l)} className={l.paid ? 'undo' : ''}>
              <Tick done={l.paid} label={l.paid ? `Mark ${l.item.name} not paid` : `Mark ${l.item.name} paid`} onClick={() => act.togglePaid(l)} />
              <button className={`line-main ${l.paid ? 'done' : ''}`} onClick={() => open(l)}>
                <b>{l.item.name}</b>
                <span className="sub">
                  <span className={`kdot k-${l.item.kind}`} aria-hidden="true" />
                  {KIND_ONE[l.item.kind]} ·{' '}
                  {l.carried && !l.paid ? <span className="status-soon">overdue, was due {shortDate(l.dueDate)}</span> : l.paid ? `paid ${shortDate(l.payDate)}` : l.payDate === l.dueDate ? weekdayDate(l.dueDate) : `${weekdayDate(l.payDate)}, due ${shortDate(l.dueDate)}`}
                  {l.auto && ' · autopay'}
                  {l.fromPot && ' · from set-aside'}
                </span>
              </button>
              <span className="line-amt" style={l.fromPot ? { color: 'var(--ink3)' } : undefined}>
                {money(l.amount)}
                {l.changed && <small className="faint">this time</small>}
                {l.estimated && <small className="faint">estimate</small>}
              </span>
            </SwipeRow>
          ))}
          {w.setAsides.map((s) => (
            <li key={`sa:${s.item.itemId}:${s.dueDate}`}>
              <span className="line-ic spend" aria-hidden="true">
                <i className="kdot k-sa" style={{ width: 10, height: 10 }} />
              </span>
              <div className="line-main">
                <b>Set aside for {s.item.name}</b>
                <span className="sub">
                  Pot reaches {money(s.saved + s.amount, true)} of {money(s.item.amount, true)} · due {shortDate(s.dueDate)}
                </span>
                <span className="mini-bar" aria-hidden="true">
                  <i style={{ width: `${Math.round(((s.saved + s.amount) / s.item.amount) * 100)}%` }} />
                </span>
              </div>
              <span className="line-amt">{money(s.amount)}</span>
            </li>
          ))}
          <li>
            <span className="line-ic spend">
              <Icon name="money" size={20} />
            </span>
            <button className="line-main" onClick={() => ui.open(<WeekSpendingSheet start={w.start} end={w.end} />)}>
              <b>Everyday spending</b>
              <span className="sub">
                {w.spent ? `${money(w.spent)} logged of ${money(w.budget, true)} planned` : `${money(w.budget, true)} planned`}
                {drift !== 0 && ` · lately about ${money(w.budget + drift, true)}`}
              </span>
              <span className={`mini-bar ${over ? 'over' : ''}`} aria-hidden="true">
                <i style={{ width: `${w.budget ? Math.min(100, Math.round((w.spent / w.budget) * 100)) : w.spent ? 100 : 0}%` }} />
              </span>
            </button>
            <span className="line-amt">{money(w.spending)}</span>
          </li>
        </ul>
      </div>
    </section>
  );
}

/** This week and this month at a glance. */
function Glance({ o }: { o: Outlook }) {
  const data = useData();
  const today = useToday();
  const s = synopsis(data, today, o);
  const w = s.week;
  const m = s.month;
  return (
    <section className="glance" aria-label="At a glance">
      <div className="card">
        <h3>
          This week <span>{w.daysLeft ? `${w.daysLeft} day${w.daysLeft === 1 ? '' : 's'} left` : 'Last day'}</span>
        </h3>
        <div className={`num big ${w.spareEnd < 0 ? 'over' : ''}`}>{money(w.spareEnd, true)}</div>
        <div className="faint" style={{ fontSize: 12 }}>spare after the week</div>
        <div className="row">
          <span>In / out</span>
          <b>
            {money(w.in, true)} / {money(w.out, true)}
          </b>
        </div>
        <div className="row">
          <span>{w.toPay ? `${w.toPay} to pay` : 'All paid'}</span>
          <b>{w.toPay ? money(w.toPayAmount, true) : '✓'}</b>
        </div>
        <div className="row">
          <span>Spent</span>
          <b className={w.spent > w.budget ? 'over' : ''}>
            {money(w.spent, true)} of {money(w.budget, true)}
          </b>
        </div>
      </div>
      <div className="card">
        <h3>
          {m.name} <span>{m.daysLeft} days left</span>
        </h3>
        <div className={`num big ${m.spareEnd < 0 ? 'over' : ''}`}>{money(m.spareEnd, true)}</div>
        <div className="faint" style={{ fontSize: 12 }}>spare at the end of the month</div>
        <div className="row">
          <span>Pay in</span>
          <b>{money(m.inSoFar, true)}</b>
        </div>
        {m.inToCome > 0 && (
          <div className="row">
            <span>Still to come</span>
            <b>{money(m.inToCome, true)}</b>
          </div>
        )}
        <div className="row">
          <span>{m.payments - m.paid ? `${m.payments - m.paid} to pay` : 'All paid'}</span>
          <b>{m.payments - m.paid ? money(m.toPayAmount, true) : '✓'}</b>
        </div>
        <div className="row">
          <span>Spent</span>
          <b className={m.spent > m.planSoFar ? 'over' : ''}>
            {money(m.spent, true)} of {money(m.planSoFar, true)}
          </b>
        </div>
      </div>
    </section>
  );
}

/** When this week is short: what to pay first, what fits, and what can wait. */
function PayOrder({ o }: { o: Outlook }) {
  const p = payOrder(o.weeks[0]!);
  const why = { autopay: 'autopay, goes out anyway', debt: 'late fees and credit', bill: 'bill', other: 'other payment', subscription: 'easy to pause', 'not-due': 'not due until later' };
  return (
    <>
      <p>
        About {money(Math.max(0, p.available), true)} is left for payments this week after spending. If it runs out, pay in this order:
      </p>
      {p.steps.map((s, i) => (
        <div className="opt" key={`${s.o.item.itemId}:${s.o.dueDate}`}>
          <span>
            {i + 1}. {s.o.item.name} · {money(s.o.amount)}
            <span className="faint" style={{ display: 'block', fontSize: 12 }}>
              {why[s.reason]}
              {s.reason === 'not-due' && `: due ${shortDate(s.o.dueDate)}`}
            </span>
          </span>
          <span className={s.covered ? 'status-paid' : 'status-soon'} style={{ fontSize: 13, fontWeight: 700 }}>
            {s.covered ? 'Covered' : 'Doesn’t fit'}
          </span>
        </div>
      ))}
    </>
  );
}
