import { useRef, useState } from 'react';
import { billItems, findRegularPayments, parseStatement, type Cadence, type FoundPayment } from '../engine';
import type { BillKind } from '../model/types';
import { addRegular, toRegular } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { Sheet } from '../ui/components';
import { money, shortDate } from '../ui/format';

const CADENCE: Record<Cadence, string> = { weekly: 'Weekly', biweekly: 'Every other week', monthly: 'Monthly', quarterly: 'Every 3 months', yearly: 'Yearly' };

/**
 * Find regular payments in a bank statement (a CSV download from online
 * banking). The file is read here on the device and never uploaded; only the
 * payments picked are kept: name, amount and schedule.
 */
export function ImportStatementSheet() {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const file = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<FoundPayment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, BillKind | false>>({});

  const read = async (f: File) => {
    try {
      const rows = parseStatement(await f.text());
      const list = findRegularPayments(rows, billItems(data).map((i) => i.name));
      setFound(list);
      setPicked(Object.fromEntries(list.map((x) => [x.key, x.kind])));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t read that file.');
      setFound(null);
    }
  };
  const chosen = (found ?? []).filter((f) => picked[f.key]);

  return (
    <Sheet
      title="Find payments in a statement"
      onClose={ui.close}
      footer={
        found && found.length ? (
          <button
            className="btn primary"
            disabled={!chosen.length}
            onClick={() => {
              update((d) => chosen.reduce((acc, f) => addRegular(acc, toRegular(f, picked[f.key] as BillKind, today)), d));
              ui.toast(`Added ${chosen.length} regular payment${chosen.length === 1 ? '' : 's'}`);
              ui.close();
            }}
          >
            Add {chosen.length} payment{chosen.length === 1 ? '' : 's'}
          </button>
        ) : undefined
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Download a few months of transactions from your bank as a CSV file, then pick it here. Flake looks for payments that repeat (weekly, monthly, yearly) and that you aren’t tracking yet.
      </p>
      <p className="faint" style={{ fontSize: 13 }}>The file is read on this device and isn’t saved or uploaded. Only the payments you pick are kept: their name, amount and schedule.</p>
      <button className="btn block ghost" onClick={() => file.current?.click()}>
        {found ? 'Pick another file' : 'Pick a CSV file'}
      </button>
      <input
        ref={file}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void read(f);
        }}
      />
      {error && (
        <p role="alert" style={{ color: 'var(--bad)', fontSize: 14 }}>
          {error}
        </p>
      )}
      {found && !found.length && <p className="muted">No repeating payments found that aren’t already in Flake. A file with two or three months in it works best.</p>}
      {found && found.length > 0 && (
        <div className="found-list" style={{ marginTop: 14 }}>
          <ul className="list">
            {found.map((f) => (
              <li key={f.key}>
                <input
                  type="checkbox"
                  id={`f-${f.key}`}
                  checked={!!picked[f.key]}
                  onChange={(e) => setPicked((p) => ({ ...p, [f.key]: e.target.checked ? f.kind : false }))}
                />
                <label className="grow" htmlFor={`f-${f.key}`}>
                  <b>{f.name}</b>
                  <div className="sub">
                    {CADENCE[f.cadence]} · {f.count} charges · next about {shortDate(f.next)}
                  </div>
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <span className="num">{money(f.amount)}</span>
                  <select
                    aria-label={`What ${f.name} is`}
                    value={picked[f.key] || f.kind}
                    disabled={!picked[f.key]}
                    onChange={(e) => setPicked((p) => ({ ...p, [f.key]: e.target.value as BillKind }))}
                    style={{ fontSize: 12, padding: '4px 6px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)' }}
                  >
                    <option value="bill">Bill</option>
                    <option value="subscription">Subscription</option>
                    <option value="other">Other payment</option>
                  </select>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
