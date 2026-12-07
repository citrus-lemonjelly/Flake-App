import { useState } from 'react';
import { addDays, live, weekRanges, weekSpending, weekday } from '../engine';
import type { Bill } from '../model/types';
import { addDebtPayment, addRegular, logBonus, logSpending } from '../store/actions';
import { useData, useToday, useUpdate } from '../state/store';
import { useUI, type RouteParams } from '../state/ui';
import { DateField, SelectField, TextField } from '../ui/components';
import { getMe, setMe } from '../ui/me';
import { money, shortDate, weekdayDate } from '../ui/format';
import { dayOptions, useOwners } from '../sheets/EditSheets';
import { ImportStatementSheet } from '../sheets/ImportStatementSheet';

type AddKind = NonNullable<RouteParams['addKind']>;
type Freq = 'monthly' | 'weekly' | 'biweekly' | 'semimonthly' | 'yearly';

const TYPES: { value: AddKind; label: string }[] = [
  { value: 'spend', label: 'Spending' },
  { value: 'bill', label: 'Bill' },
  { value: 'subscription', label: 'Subscription' },
  { value: 'debt', label: 'Debt payment' },
  { value: 'other', label: 'Other payment' },
  { value: 'in', label: 'Extra income' },
];
const FREQS: { value: Freq; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'semimonthly', label: 'Twice a month' },
  { value: 'yearly', label: 'Yearly' },
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'];
const NAME_HINT: Partial<Record<AddKind, string>> = {
  bill: 'e.g. Rent, Power, Car insurance',
  subscription: 'e.g. Netflix, Spotify, Gym',
  debt: 'e.g. Visa, Car loan',
  other: 'e.g. Daycare, Child support, Savings transfer',
};

/**
 * Add anything in one place: a purchase, a regular payment (bill, subscription,
 * debt payment or other) on any schedule, or extra money in.
 */
export function Add() {
  const data = useData();
  const today = useToday();
  const update = useUpdate();
  const ui = useUI();
  const owners = useOwners();
  const [kind, setKind] = useState<AddKind>(ui.params.addKind ?? 'spend');
  const [digits, setDigits] = useState('');
  const cents = parseInt(digits || '0', 10);
  const [note, setNote] = useState('');
  const [name, setName] = useState('');

  // Spending
  const buckets = live(data.categories);
  const [catId, setCatId] = useState<string | null>(buckets[0]?.id ?? null);
  const [date, setDate] = useState(today);
  const [picking, setPicking] = useState(false);
  const people = data.household.people.filter((p) => p && p !== 'Me');
  const [by, setBy] = useState<string | null>(() => {
    const me = getMe();
    return me && people.includes(me) ? me : people.length === 1 ? people[0]! : null;
  });

  // Regular payments
  const [freq, setFreq] = useState<Freq>('monthly');
  const [day, setDay] = useState(String(Number(today.slice(8))));
  const [wd, setWd] = useState(weekday(today));
  const [next, setNext] = useState(today);
  const [days, setDays] = useState<[string, string]>(['1', '15']);
  const [owner, setOwner] = useState('joint');

  const recurring = kind === 'bill' || kind === 'subscription' || kind === 'other' || kind === 'debt';
  const ready = cents > 0 && (!recurring || name.trim().length > 0);

  const press = (k: string) => setDigits((d) => (k === '⌫' ? d.slice(0, -1) : (d + k).replace(/^0+/, '').slice(0, 8)));
  const reset = () => {
    setDigits('');
    setNote('');
    setName('');
  };

  const save = () => {
    if (!ready) return;
    if (kind === 'spend') {
      update((d) => logSpending(d, { date, amount: cents, categoryId: catId, note, by: by ?? undefined }));
      if (by) setMe(by);
      const left = wk.budget - wk.spent - cents;
      ui.toast(`Logged ${money(cents)} · ${left >= 0 ? `${money(left)} left this week` : `${money(-left)} over this week`}`);
    } else if (kind === 'in') {
      update((d) => logBonus(d, { date, amount: cents, note: note || 'Extra income' }));
      ui.toast(`Added ${money(cents)} coming in ${weekdayDate(date)}`);
    } else if (kind === 'debt') {
      update((d) => addDebtPayment(d, { name: name.trim(), amount: cents, dueDay: Number(day), owner, today }));
      ui.toast(`${name.trim()} added · ${money(cents)} a month`);
      ui.go('outgoing');
    } else {
      const base = { name: name.trim(), kind, amount: cents, owner, startsOn: today } as const;
      let repeat: Bill['repeat'] | undefined;
      if (freq === 'weekly') repeat = { kind: 'weekly', weekday: wd };
      if (freq === 'biweekly') repeat = { kind: 'biweekly', anchorDate: next };
      if (freq === 'semimonthly') repeat = { kind: 'semimonthly', days: [Number(days[0]), Number(days[1])].sort((a, b) => a - b) as [number, number] };
      update((d) =>
        addRegular(d, freq === 'yearly' ? { ...base, every: 12, anchor: next } : freq === 'monthly' ? { ...base, dueDay: Number(day) } : { ...base, repeat }),
      );
      ui.toast(`${name.trim()} added · ${money(cents)} ${FREQS.find((f) => f.value === freq)!.label.toLowerCase()}`);
      ui.go(kind === 'subscription' ? 'subs' : 'outgoing');
    }
    reset();
  };

  const [range] = weekRanges(data, date, 1);
  const wk = weekSpending(data, range!, false);
  const wkPct = wk.budget ? Math.min(100, Math.round(((wk.spent + cents) / wk.budget) * 100)) : 0;
  const yesterday = addDays(today, -1);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Add</h1>
          <div className="sub">Spending, a payment that repeats, or money in</div>
        </div>
      </header>

      <div className="add-wrap">
        <div className="pick" role="radiogroup" aria-label="What to add">
          {TYPES.map((t) => (
            <button
              key={t.value}
              role="radio"
              aria-checked={kind === t.value}
              aria-pressed={kind === t.value}
              onClick={() => {
                setKind(t.value);
                if (t.value === 'debt') setFreq('monthly');
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="amount-card" aria-live="polite">
          <div className="label faint">{kind === 'spend' ? 'Spent' : kind === 'in' ? 'Coming in' : 'Each time'}</div>
          <div className={`big ${cents ? '' : 'empty'}`}>{money(cents)}</div>
        </div>

        {recurring && <TextField label="Name" value={name} placeholder={NAME_HINT[kind]} onChange={setName} />}

        <div className="keypad">
          {KEYS.map((k) => (
            <button key={k} onClick={() => press(k)} aria-label={k === '⌫' ? 'Delete' : k}>
              {k}
            </button>
          ))}
        </div>

        <div style={{ marginTop: 14 }}>
          {kind === 'spend' && (
            <>
              {buckets.length > 0 && (
                <div className="field">
                  <label>Category</label>
                  <div className="pick" role="radiogroup" aria-label="Category">
                    {[...buckets.map((c) => ({ id: c.id as string | null, name: c.name })), { id: null, name: 'Other' }].map((c) => (
                      <button key={c.id ?? 'other'} role="radio" aria-checked={catId === c.id} aria-pressed={catId === c.id} onClick={() => setCatId(c.id)}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <WhenPick date={date} today={today} yesterday={yesterday} picking={picking} setPicking={setPicking} setDate={setDate} />
              {people.length > 1 && (
                <div className="field">
                  <label>Who</label>
                  <div className="pick" role="radiogroup" aria-label="Who spent it">
                    {people.map((p) => (
                      <button key={p} role="radio" aria-checked={by === p} aria-pressed={by === p} onClick={() => setBy(by === p ? null : p)}>
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <TextField label="Note" value={note} placeholder="Optional, e.g. Costco" onChange={setNote} />
              {wk.budget > 0 && (
                <div className="field">
                  <div className="row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span className="muted">This week’s spending</span>
                    <span className="num">
                      {money(wk.spent + cents, true)} of {money(wk.budget, true)}
                    </span>
                  </div>
                  <span className={`mini-bar ${wk.spent + cents > wk.budget ? 'over' : ''}`} aria-hidden="true">
                    <i style={{ width: `${wkPct}%` }} />
                  </span>
                </div>
              )}
            </>
          )}

          {kind === 'in' && (
            <>
              <WhenPick date={date} today={today} yesterday={yesterday} picking={picking} setPicking={setPicking} setDate={setDate} future />
              <TextField label="What it is" value={note} placeholder="e.g. Tax refund, side job, gift" onChange={setNote} />
            </>
          )}

          {recurring && (
            <>
              {kind !== 'debt' && (
                <div className="field">
                  <label>How often</label>
                  <div className="pick" role="radiogroup" aria-label="How often">
                    {FREQS.map((f) => (
                      <button key={f.value} role="radio" aria-checked={freq === f.value} aria-pressed={freq === f.value} onClick={() => setFreq(f.value)}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {freq === 'monthly' && <SelectField label="Due on the" value={day} options={dayOptions} onChange={setDay} />}
              {freq === 'weekly' && (
                <div className="field">
                  <label>Goes out on</label>
                  <div className="pick" role="radiogroup" aria-label="Weekday">
                    {WEEKDAYS.map((w, i) => (
                      <button key={w} role="radio" aria-checked={wd === i} aria-pressed={wd === i} onClick={() => setWd(i)}>
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {freq === 'biweekly' && <DateField label="Next one" value={next} onChange={setNext} hint="Then every two weeks after." />}
              {freq === 'yearly' && <DateField label="Next renewal" value={next} onChange={setNext} hint={`Then every year on ${shortDate(next)}.`} />}
              {freq === 'semimonthly' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <SelectField label="First day" value={days[0]} options={dayOptions} onChange={(v) => setDays([v, days[1]])} />
                  <SelectField label="Second day" value={days[1]} options={dayOptions} onChange={(v) => setDays([days[0], v])} />
                </div>
              )}
              {owners.length > 2 && <SelectField label="Whose" value={owner} options={owners} onChange={setOwner} />}
              {kind === 'debt' && <p className="faint" style={{ fontSize: 13, marginTop: 0 }}>Add the balance and rate later in Debt payoff to see when it’s paid off.</p>}
            </>
          )}

          <button className="btn primary block" disabled={!ready} onClick={save} style={{ marginTop: 8 }}>
            {kind === 'spend' ? `Log ${money(cents)}` : kind === 'in' ? `Add ${money(cents)}` : `Add ${name.trim() || TYPES.find((t) => t.value === kind)!.label.toLowerCase()}`}
          </button>

          {recurring && (
            <div style={{ margin: '16px 4px' }}>
              <button className="link" onClick={() => ui.open(<ImportStatementSheet />)}>
                Lots to add? Find them in a bank statement
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function WhenPick({
  date,
  today,
  yesterday,
  picking,
  setPicking,
  setDate,
  future,
}: {
  date: string;
  today: string;
  yesterday: string;
  picking: boolean;
  setPicking: (v: boolean) => void;
  setDate: (d: string) => void;
  future?: boolean;
}) {
  const other = picking || (date !== today && date !== yesterday);
  return (
    <div className="field">
      <label>When</label>
      <div className="pick" role="radiogroup" aria-label="When">
        <button role="radio" aria-checked={!other && date === today} aria-pressed={!other && date === today} onClick={() => (setPicking(false), setDate(today))}>
          Today
        </button>
        {!future && (
          <button role="radio" aria-checked={!other && date === yesterday} aria-pressed={!other && date === yesterday} onClick={() => (setPicking(false), setDate(yesterday))}>
            Yesterday
          </button>
        )}
        <button role="radio" aria-checked={other} aria-pressed={other} onClick={() => setPicking(true)}>
          {other && date !== today && date !== yesterday ? shortDate(date) : 'Pick a date'}
        </button>
      </div>
      {other && (
        <input aria-label="Date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ marginTop: 8 }} />
      )}
    </div>
  );
}
