import { describe, expect, it } from 'vitest';
import { emptyData, entity } from '../model/factory';
import type { AppData, Bill, Category, IncomeSource, Spending, WeekClose } from '../model/types';
import { applyChanges, markPaidOn, recordBillPayment, setStartingSpare, upsert } from '../store/actions';
import { billsDue } from './bills';
import { cancelledSavings, changeOptions, payOrder, paycheckPlan, repeatPurchases, synopsis } from './plans';
import { closeSummary, firstTightWeek, outlook, spendingDrift } from './weeks';

/**
 * Today is Sunday Dec 6, 2026; weeks run Sunday to Saturday. Paid $1,500 on
 * the 15th and last day. Groceries $200 a week. Payments start Nov 29.
 */
const TODAY = '2026-12-06';
const bill = (name: string, amount: number, dueDay: number, extra: Partial<Bill> = {}) =>
  entity<Bill>({ name, amount, dueDay, funding: 'due-date', owner: 'A', autopay: false, startsOn: '2026-11-29', ...extra });

function household(bills: Bill[]): AppData {
  const d = emptyData();
  return {
    ...d,
    settings: { ...d.settings, billTiming: 'due-date' },
    incomes: [
      entity<IncomeSource>({ name: 'Pay', owner: 'A', amount: 150_000, schedule: { kind: 'semimonthly', days: [15, 31] }, adjust: 'previousBusinessDay', earlyDepositDays: 0, anchorsPayPeriod: true }),
    ],
    bills,
    categories: [entity<Category>({ name: 'Groceries', amount: 20_000, cadence: 'weekly' })],
  };
}
const paid = (data: AppData, b: Bill, dueDate: string, amount: number) => {
  let d = recordBillPayment(data, { itemKind: 'bill', itemId: b.id, dueDate, paidOn: dueDate, amount });
  d = markPaidOn(d, { itemKind: 'bill', itemId: b.id, dueDate }, dueDate);
  return d;
};

describe('amounts that change', () => {
  const power = bill('Power', 12_000, 3, { startsOn: '2025-01-01' });
  let data = household([power]);
  for (const [due, amt] of [['2025-12-03', 15_000], ['2026-09-03', 9_000], ['2026-10-03', 12_000], ['2026-11-03', 10_500]] as const) data = paid(data, power, due, amt);
  const next = (d: AppData) => billsDue(d, '2026-12-01', '2026-12-31')[0]!;

  it('uses the usual amount unless told otherwise', () => {
    expect(next(data)).toMatchObject({ amount: 12_000 });
    expect(next(data).estimated).toBeUndefined();
  });
  it('guesses from the last three', () => {
    const d = { ...data, bills: [{ ...power, estimate: 'avg3' as const }] };
    expect(next(d)).toMatchObject({ amount: 10_500, estimated: true });
  });
  it('guesses from the same month last year', () => {
    const d = { ...data, bills: [{ ...power, estimate: 'lastYear' as const }] };
    expect(next(d)).toMatchObject({ amount: 15_000, estimated: true });
  });
  it('warns about a tight week at the high end when asked', () => {
    const base = setStartingSpare({ ...data, bills: [{ ...power, startsOn: '2026-12-01' }] }, TODAY, 0);
    const high = { ...base, bills: [{ ...power, startsOn: '2026-12-01', planHigh: true }] };
    const o = outlook(high, TODAY, 6);
    const jan = o.weeks.find((w) => w.start === '2027-01-03')!;
    // The most it's been lately is $150 (last December), $30 over the usual.
    expect(jan.highExtra).toBe(3_000);
    expect(firstTightWeek(outlook(base, TODAY, 6))?.highExtra ?? 0).toBe(0);
  });
});

describe('yearly costs, set aside each week', () => {
  // $260 due Sun Jan 31 2027, set-asides from Dec 6: weeks of Dec 6 … Jan 24 = 8 weeks.
  const reg = bill('Registration', 26_000, 31, { every: 12, anchor: '2027-01-31', smooth: true, smoothSince: TODAY, startsOn: TODAY });
  const data = setStartingSpare(household([reg]), TODAY, 50_000);

  it('spreads it over the weeks before it is due and pays it from the pot', () => {
    const o = outlook(data, TODAY, 10);
    // The next year's set-asides start the week after (Feb 7); these are this year's.
    const weeks = o.weeks.filter((w) => w.setAsideTotal > 0 && w.start < '2027-01-31');
    expect(weeks.map((w) => w.start)).toEqual(['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27', '2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24']);
    expect(weeks.reduce((s, w) => s + w.setAsideTotal, 0)).toBe(26_000);
    const due = o.weeks.find((w) => w.start === '2027-01-31')!;
    expect(due.lines[0]).toMatchObject({ fromPot: true });
    expect(due.billsTotal).toBe(0);
    expect(o.weeks[0]!.setAsides[0]).toMatchObject({ weeks: 8, saved: 0, amount: 3_250 });
  });

  it('counts the set-aside when a week is closed', () => {
    const w = outlook(data, TODAY, 1).weeks[0]!;
    expect(closeSummary(w, 20_000).spare).toBe(50_000 - 20_000 - 3_250);
  });
});

describe('recent spending against the plan', () => {
  const closes = (overs: number[]) =>
    overs.reduce(
      (d, over, i) => upsert(d, 'weekCloses', entity<WeekClose>({ weekStart: `2026-11-${String(1 + 7 * i).padStart(2, '0')}`, spare: 10_000, spending: 20_000 + over, note: '' })),
      household([]),
    );
  it('needs two weeks and a real difference', () => {
    expect(spendingDrift(closes([5_000]))).toBeNull();
    expect(spendingDrift(closes([500, 300]))).toBeNull();
    expect(spendingDrift(closes([4_000, 6_000, 5_000]))).toEqual({ weeks: 3, perWeek: 5_000 });
  });
  it('makes a tight-week warning come sooner', () => {
    const rent = bill('Rent', 100_000, 1);
    const plain = setStartingSpare(household([rent]), TODAY, 60_000);
    const before = firstTightWeek(outlook(plain, TODAY, 6));
    const drifting = [0, 1, 2].reduce((d, i) => upsert(d, 'weekCloses', entity<WeekClose>({ weekStart: `2026-11-${String(8 + 7 * i).padStart(2, '0')}`, spare: 0, spending: 35_000, note: '' })), plain);
    // The starting point (week of Nov 29) stays the newest close before this week.
    const after = firstTightWeek(outlook(drifting, TODAY, 6));
    expect(after).not.toBeNull();
    expect(after!.drift).toBeGreaterThan(0);
    expect(before === null || after!.week.start <= before.week.start).toBe(true);
  });
});

describe('what to pay first when short', () => {
  it('pays autopay, debt and bills before subscriptions, and leaves what is not due yet for last', () => {
    const data = setStartingSpare(
      household([
        bill('Netflix', 900, 7, { kind: 'subscription' }),
        bill('Phone', 9_000, 8),
        bill('Daycare', 20_000, 9, { kind: 'other' }),
        bill('Insurance', 16_000, 25, { paidOn: 'payday' }),
      ]),
      TODAY,
      30_000,
    );
    const w = outlook(data, TODAY, 1).weeks[0]!;
    const p = payOrder(w);
    expect(p.available).toBe(30_000 - 20_000);
    expect(p.steps.map((s) => s.o.item.name)).toEqual(['Phone', 'Daycare', 'Netflix']);
    expect(p.steps.map((s) => s.covered)).toEqual([true, false, true]);
    expect(p.short).toBe(20_000);
  });
});

describe('paycheck plan', () => {
  it('shares out each paycheck and carries what is left', () => {
    const data = setStartingSpare(household([bill('Rent', 120_000, 1), bill('Phone', 9_000, 20)]), TODAY, 30_000);
    const [a, b] = paycheckPlan(data, TODAY, 2);
    expect(a!.date).toBe('2026-12-15');
    expect(a!.until).toBe('2026-12-30');
    expect(a!.lines.map((l) => l.item.name)).toEqual(['Phone']);
    expect(b!.lines.map((l) => l.item.name)).toEqual(['Rent']);
    expect(b!.heavy?.item.name).toBe('Rent');
    expect(b!.carried).toBe(a!.left);
    expect(a!.left).toBe(a!.carried + 150_000 - a!.covers);
  });
});

describe('what if', () => {
  const gym = bill('Gym', 4_000, 20, { kind: 'subscription' });
  const allowance = bill('Allowance', 2_000, 1, { kind: 'other', repeat: { kind: 'weekly', weekday: 6 } });
  const data = setStartingSpare(household([gym, allowance, bill('Phone', 9_000, 28, { paidOn: 'payday' })]), TODAY, 30_000);

  it('offers changes from the household’s own payments', () => {
    const opts = changeOptions(data, TODAY).map((o) => o.label);
    expect(opts).toContain('Cancel Gym');
    expect(opts).toContain('Skip Allowance this month');
    expect(opts).toContain('Pay Phone on its due date');
  });
  it('applies them the same way as doing them by hand', () => {
    const opts = changeOptions(data, TODAY);
    const next = applyChanges(data, [...opts.map((o) => o.change), { kind: 'spendLess', perWeek: 5_000 }], TODAY);
    const dec = billsDue(next, TODAY, '2026-12-31');
    expect(dec.filter((o) => o.item.name === 'Gym')).toEqual([]);
    expect(dec.filter((o) => o.item.name === 'Allowance').every((o) => o.amount === 0)).toBe(true);
    expect(dec.find((o) => o.item.name === 'Phone')!.payDate).toBe('2026-12-28');
    expect(next.categories[0]!.amount).toBe(15_000);
    const gain = outlook(next, TODAY, 4).weeks[3]!.spareEnd - outlook(data, TODAY, 4).weeks[3]!.spareEnd;
    expect(gain).toBeGreaterThan(0);
  });
});

describe('repeat purchases', () => {
  it('spots the same purchase on a steady rhythm', () => {
    const buys = ['2026-11-13', '2026-11-20', '2026-11-27', '2026-12-04'].map((date) => entity<Spending>({ date, amount: 2_500, categoryId: null, note: 'Piano lesson' }));
    const data = { ...household([]), spending: [...buys, entity<Spending>({ date: '2026-12-01', amount: 900, categoryId: null, note: 'Coffee' })] };
    const found = repeatPurchases(data, TODAY);
    expect(found.map((f) => [f.name, f.cadence, f.kind])).toEqual([['Piano Lesson', 'weekly', 'other']]);
    const ignored = { ...data, settings: { ...data.settings, ignoredRepeats: [found[0]!.key] } };
    expect(repeatPurchases(ignored, TODAY)).toEqual([]);
  });
});

describe('cancelled savings', () => {
  it('counts the charges skipped since it stopped', () => {
    const data = household([bill('Hulu', 1_800, 10, { kind: 'subscription', startsOn: '2026-01-01', endsOn: '2026-09-09' })]);
    expect(cancelledSavings(data, TODAY)).toMatchObject([{ skipped: 3, saved: 5_400 }]);
  });
});

describe('synopsis', () => {
  it('sums up the week and the month', () => {
    const rent = bill('Rent', 120_000, 1);
    let data = setStartingSpare(household([rent, bill('Phone', 9_000, 8)]), TODAY, 30_000);
    data = markPaidOn(data, { itemKind: 'bill', itemId: rent.id, dueDate: '2026-12-01' }, '2026-12-01');
    data = upsert(data, 'spending', entity<Spending>({ date: '2026-12-02', amount: 4_000, categoryId: null, note: '' }));
    const s = synopsis(data, TODAY, outlook(data, TODAY, 6));
    expect(s.month).toMatchObject({ name: 'December', paid: 1, payments: 2, paidAmount: 120_000, toPayAmount: 9_000, spent: 4_000, inSoFar: 0, inToCome: 300_000, daysLeft: 25 });
    expect(s.week).toMatchObject({ toPay: 1, toPayAmount: 9_000, daysLeft: 6 });
  });
});
