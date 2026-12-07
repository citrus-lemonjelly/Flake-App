import { activeItems, addDays, byId } from '../engine';
import { endBill } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { Sheet } from '../ui/components';
import { money, weekdayDate } from '../ui/format';

/**
 * Cancel a subscription (or any regular payment). Cancelling usually stops the
 * next charge, but some services charge once more: pick which.
 */
export function CancelSubSheet({ billId }: { billId: string }) {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const bill = byId(data.bills, billId);
  const next = activeItems(data, today).find((a) => a.item.itemKind === 'bill' && a.item.itemId === billId)?.next ?? null;
  if (!bill) return null;
  const stop = (lastDue: string, msg: string) => {
    update((d) => endBill(d, billId, lastDue));
    ui.toast(msg, { label: 'Undo', onClick: () => update((d) => endBill(d, billId, undefined)) });
    ui.close();
  };
  return (
    <Sheet title={`Cancel ${bill.name}?`} onClose={ui.close}>
      <p className="muted" style={{ marginTop: 0 }}>
        Flake takes it out of the weeks ahead. Remember to cancel it with {bill.name} too: Flake can’t do that for you.
      </p>
      {next ? (
        <>
          <button className="choice" onClick={() => stop(addDays(next, -1), `${bill.name} stopped. No more charges from ${weekdayDate(next)}.`)}>
            <span className="t">Stop before the next charge</span>
            <span className="d">
              No {money(bill.amount)} on {weekdayDate(next)}.
            </span>
          </button>
          <button className="choice" onClick={() => stop(next, `${bill.name} stops after the ${weekdayDate(next)} charge.`)}>
            <span className="t">One more charge, then stop</span>
            <span className="d">
              {money(bill.amount)} still goes out {weekdayDate(next)}, then nothing after.
            </span>
          </button>
        </>
      ) : (
        <button className="btn block" onClick={() => stop(today, `${bill.name} stopped.`)}>
          Stop it
        </button>
      )}
    </Sheet>
  );
}
