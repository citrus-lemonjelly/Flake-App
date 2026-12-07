import { activeItems, billItems, cancelledSavings, monthlyAmount, renewingSoon, sum, usualChanges } from '../engine';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { endBill } from '../store/actions';
import { money, shortDate } from '../ui/format';
import { scheduleText } from '../ui/kinds';
import { useAdoptUsual } from '../ui/UsualNotice';
import { BillSheet } from '../sheets/EditSheets';
import { CancelSubSheet } from '../sheets/CancelSubSheet';
import { ImportStatementSheet } from '../sheets/ImportStatementSheet';

/** Every subscription: what they cost a month and a year, what renews soon, and a way to cancel. */
export function Subscriptions() {
  const data = useData();
  const today = useToday();
  const ui = useUI();
  const update = useUpdate();
  const adopt = useAdoptUsual();
  const subs = activeItems(data, today).filter((a) => a.item.kind === 'subscription');
  const live = subs.filter((a) => !a.item.endsOn);
  // Cancelled: one last charge still to come, or none.
  const lastCharge = new Map(subs.filter((a) => a.item.endsOn).map((a) => [a.item.itemId, a.next]));
  const stopped = billItems(data).filter((i) => i.kind === 'subscription' && i.endsOn && !live.some((a) => a.item.itemId === i.itemId));
  const month = sum(live.map((a) => monthlyAmount(a.item)));
  const renewing = renewingSoon(data, today, 14);
  const savings = new Map(cancelledSavings(data, today).map((s) => [s.item.itemId, s]));
  const savedTotal = sum(stopped.map((i) => savings.get(i.itemId)?.saved ?? 0));
  const rises = usualChanges(data, today).filter((c) => c.item.kind === 'subscription' && c.amount > c.usual);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Subscriptions</h1>
          <div className="sub">{live.length} running</div>
        </div>
        <div className="actions">
          <button className="btn small" onClick={() => ui.go('add', { addKind: 'subscription' })}>
            + Add
          </button>
        </div>
      </header>

      <div className="stack">
        <section className="dcard" aria-label="What subscriptions cost">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <div>
              <div className="label">Per month</div>
              <div className="big" style={{ fontSize: 32, color: 'var(--on-card)' }}>
                {money(month)}
              </div>
            </div>
            <div>
              <div className="label">Per year</div>
              <div className="big" style={{ fontSize: 32 }}>
                {money(month * 12, true)}
              </div>
            </div>
          </div>
        </section>

        {rises.map((c) => (
          <div className="ask warn" key={c.item.itemId} role="status">
            <h3>
              {c.item.name} went up to {money(c.amount)}
            </h3>
            <p>
              It was {money(c.usual)}. The last {c.count} charges came to {money(c.amount)}: {money(monthlyAmount({ ...c.item, amount: c.amount - c.usual }) * 12)} more a year.
            </p>
            <div className="btns">
              <button className="btn small" onClick={() => adopt(c)}>
                Make {money(c.amount)} the usual
              </button>
              <button className="btn small ghost" onClick={() => ui.open(<CancelSubSheet billId={c.item.itemId} />)}>
                Cancel it
              </button>
            </div>
          </div>
        ))}

        {renewing.map((r) => (
          <div className="ask" key={r.item.itemId}>
            <h3>
              {r.item.name} renews {shortDate(r.date)}
            </h3>
            <p>
              {money(r.item.amount)} for {r.item.every === 12 ? 'the year' : `${r.item.every} months`}. Still want it? Cancel before then to skip the charge.
            </p>
            <div className="btns">
              <button className="btn small ghost" onClick={() => ui.open(<CancelSubSheet billId={r.item.itemId} />)}>
                Cancel it
              </button>
            </div>
          </div>
        ))}

        {live.length ? (
          <div className="sub-grid">
            {live
              .sort((a, b) => monthlyAmount(b.item) - monthlyAmount(a.item))
              .map(({ item, next }) => (
                <article className="sub-tile" key={item.itemId}>
                  <div className="top">
                    <span className="mono" aria-hidden="true">
                      {item.name.trim()[0]?.toUpperCase()}
                    </span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {item.every === 12 ? 'Yearly' : item.every > 1 ? `Every ${item.every} mo` : item.repeat ? scheduleText(item) : 'Monthly'}
                    </span>
                  </div>
                  <b>{item.name}</b>
                  <span className="num">{money(item.amount)}</span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    {next ? `Next ${shortDate(next)}` : 'No date set'}
                    {(item.every > 1 || item.repeat) && ` · ${money(monthlyAmount(item))}/mo`}
                  </span>
                  <div className="btns">
                    <button onClick={() => ui.open(<BillSheet id={item.itemId} />)} aria-label={`Edit ${item.name}`}>
                      Edit
                    </button>
                    <button onClick={() => ui.open(<CancelSubSheet billId={item.itemId} />)} aria-label={`Cancel ${item.name}`}>
                      Cancel
                    </button>
                  </div>
                </article>
              ))}
          </div>
        ) : (
          <div className="ask">
            <h3>No subscriptions yet</h3>
            <p>Streaming, music, phone storage, the gym, apps… Add each one, or let Flake find them in a bank statement.</p>
            <div className="btns">
              <button className="btn small" onClick={() => ui.go('add', { addKind: 'subscription' })}>
                Add a subscription
              </button>
              <button className="btn small ghost" onClick={() => ui.open(<ImportStatementSheet />)}>
                Find them in a statement
              </button>
            </div>
          </div>
        )}

        {stopped.length > 0 && (
          <>
            <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
              <span>Cancelled</span>
              {savedTotal > 0 && (
                <span className="status-paid" style={{ fontSize: 14 }}>
                  Saved {money(savedTotal)} so far
                </span>
              )}
            </div>
            <div className="sub-grid">
              {stopped.map((item) => (
                <article className="sub-tile ended" key={item.itemId}>
                  <b>{item.name}</b>
                  <span className="num">{money(item.amount)}</span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    {lastCharge.get(item.itemId)
                      ? `Last charge ${shortDate(lastCharge.get(item.itemId)!)} · then saves ${money(monthlyAmount(item) * 12, true)} a year`
                      : savings.get(item.itemId)?.skipped
                        ? `Saved ${money(savings.get(item.itemId)!.saved)} so far (${savings.get(item.itemId)!.skipped} charge${savings.get(item.itemId)!.skipped === 1 ? '' : 's'} skipped)`
                        : `Saves ${money(monthlyAmount(item) * 12, true)} a year`}
                  </span>
                  <div className="btns">
                    <button
                      onClick={() => {
                        update((d) => endBill(d, item.itemId, undefined));
                        ui.toast(`${item.name} is back on`);
                      }}
                    >
                      Restart
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
