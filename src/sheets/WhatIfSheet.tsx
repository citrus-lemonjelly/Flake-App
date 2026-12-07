import { useMemo, useState } from 'react';
import { changeOptions, outlook, type Change } from '../engine';
import { applyChanges } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI } from '../state/ui';
import { Segmented, Sheet, Toggle } from '../ui/components';
import { money, shortDate } from '../ui/format';

const WEEKS = 8;
const LESS = ['0', '2500', '5000', '10000'] as const;

/**
 * Try changes on the weeks ahead before making them: cancel a subscription,
 * skip a payment this month, pay on the due date, spend less. Dashed bars are
 * today's plan; nothing is saved until "Make these real".
 */
export function WhatIfSheet() {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const options = useMemo(() => changeOptions(data, today), [data, today]);
  const [on, setOn] = useState<Set<number>>(new Set());
  const [less, setLess] = useState<(typeof LESS)[number]>('0');

  const changes: Change[] = [...options.filter((_, i) => on.has(i)).map((o) => o.change), ...(less !== '0' ? [{ kind: 'spendLess' as const, perWeek: Number(less) }] : [])];
  const base = useMemo(() => outlook(data, today, WEEKS).weeks, [data, today]);
  const next = useMemo(() => outlook(applyChanges(data, changes, today), today, WEEKS).weeks, [data, today, changes.map((c) => JSON.stringify(c)).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const effect = useMemo(
    () => options.map((o) => outlook(applyChanges(data, [o.change], today), today, WEEKS).weeks.at(-1)!.spareEnd - base.at(-1)!.spareEnd),
    [options, data, today, base],
  );
  const endDiff = next.at(-1)!.spareEnd - base.at(-1)!.spareEnd;
  const lowBase = Math.min(...base.map((w) => w.spareEnd));
  const lowNext = Math.min(...next.map((w) => w.spareEnd));
  const max = Math.max(1, ...base.concat(next).map((w) => Math.max(0, w.spareEnd)));
  const h = (v: number) => `${Math.max(2, Math.round((Math.max(0, v) / max) * 92))}px`;

  return (
    <Sheet
      title="What if…"
      onClose={ui.close}
      footer={
        <button
          className="btn primary"
          disabled={!changes.length}
          onClick={() => {
            update((d) => applyChanges(d, changes, today));
            ui.toast(`${changes.length} change${changes.length === 1 ? '' : 's'} made · ${endDiff >= 0 ? '+' : '−'}${money(Math.abs(endDiff), true)} by ${shortDate(next.at(-1)!.end)}`);
            ui.close();
          }}
        >
          {changes.length ? `Make ${changes.length === 1 ? 'this' : `these ${changes.length}`} real` : 'Make these real'}
        </button>
      }
    >
      <section className="dcard" aria-label="Spare after each week, with and without the changes">
        <div className="label">Spare after {shortDate(next.at(-1)!.end)}</div>
        <div className={`big ${next.at(-1)!.spareEnd < 0 ? 'short' : ''}`}>{money(next.at(-1)!.spareEnd, true)}</div>
        <div className="facts">
          <span>{changes.length ? `${endDiff >= 0 ? '+' : '−'}${money(Math.abs(endDiff), true)} compared with today’s plan` : 'Today’s plan. Switch on a change below.'}</span>
          {changes.length > 0 && lowNext !== lowBase && (
            <span>
              Lowest week <b className="num">{money(lowNext, true)}</b> (was {money(lowBase, true)})
            </span>
          )}
        </div>
        <div className="wi-chart">
          {next.map((w, i) => (
            <div className="wi-col" key={w.start} role="img" aria-label={`Week of ${shortDate(w.start)}: ${money(w.spareEnd, true)} spare, today’s plan ${money(base[i]!.spareEnd, true)}`}>
              <span className="bars" aria-hidden="true">
                <i className="base" style={{ height: h(base[i]!.spareEnd) }} />
                <i className={`now ${w.spareEnd < 0 ? 'short' : ''}`} style={{ height: h(w.spareEnd) }} />
              </span>
              <span className="d">{shortDate(w.start)}</span>
            </div>
          ))}
        </div>
        <div className="wi-key">
          <span>
            <i className="base" /> Today’s plan
          </span>
          <span>
            <i className="now" /> With these changes
          </span>
        </div>
      </section>

      <div className="form-section">Try a change</div>
      {options.map((o, i) => (
        <Toggle
          key={o.label}
          label={o.label}
          hint={`${o.sub} · ${effect[i] === 0 ? 'moves it, same total' : `${effect[i]! > 0 ? '+' : '−'}${money(Math.abs(effect[i]!), true)} by ${shortDate(base.at(-1)!.end)}`}`}
          checked={on.has(i)}
          onChange={(v) =>
            setOn((s) => {
              const n = new Set(s);
              if (v) n.add(i);
              else n.delete(i);
              return n;
            })
          }
        />
      ))}
      {!options.length && <p className="faint">No subscriptions or payments to try yet.</p>}
      <div className="field" style={{ marginTop: 12 }}>
        <label>Spend less each week</label>
        <Segmented label="Spend less each week" value={less} onChange={setLess} options={LESS.map((v) => ({ value: v, label: v === '0' ? 'Same' : `${money(Number(v), true)} less` }))} />
        <div className="hint">Made real, every spending budget goes down by the same share.</div>
      </div>
    </Sheet>
  );
}
