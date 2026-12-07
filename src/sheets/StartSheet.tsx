import { useState } from 'react';
import { weekCloses, weekRanges } from '../engine';
import type { Cents } from '../model/types';
import { setStartingSpare } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { MoneyField, Sheet } from '../ui/components';
import { money } from '../ui/format';

/** Where the numbers start: what's left from the last paycheck. Not a bank balance. */
export function StartSheet() {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const start = weekCloses(data).find((c) => c.start);
  const [amount, setAmount] = useState<Cents | null>(start?.spare ?? null);
  const weekStart = weekRanges(data, today, 1)[0]!.start;
  return (
    <Sheet
      title="Where you’re starting from"
      onClose={ui.close}
      footer={
        <button
          className="btn primary"
          disabled={amount === null}
          onClick={() => {
            update((d) => setStartingSpare(d, weekStart, amount!));
            ui.toast(`Starting from ${money(amount!)}`);
            ui.close();
          }}
        >
          Save
        </button>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Roughly what’s left from your last paycheck, after the bills it already paid. This week adds up from here: pay in, minus everything going out and your spending.
      </p>
      <MoneyField label="Left from the last paycheck" value={amount} allowEmpty placeholder="0" onChange={setAmount} hint="A rough number is fine. Each week you close keeps it on track." />
      {weekCloses(data).some((c) => !c.start) && (
        <p className="faint" style={{ fontSize: 13 }}>
          You’ve closed weeks since you started, so the numbers run from the latest one. This only matters if you reopen them.
        </p>
      )}
    </Sheet>
  );
}
