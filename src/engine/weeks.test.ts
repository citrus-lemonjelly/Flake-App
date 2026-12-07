import { describe, expect, it } from 'vitest';
import { emptyData, entity } from '../model/factory';
import { parseAppData } from '../model/schema';
import type { AppData, Bill, Category, IncomeSource, Spending } from '../model/types';
import { closeWeek, endBill, markBillPaid, markPaidOn, movePayment, setStartingSpare, upsert } from '../store/actions';
import { closeSummary, firstTightWeek, monthlyAmount, outlook, renewingSoon } from './weeks';
import { billItems } from './outflows';

/**
 * Weeks run Sunday to Saturday. Today is Sunday Dec 6, 2026.
 * Paid $1,500 on the 15th and last day. Rent $1,200 on the 1st, phone $90 on the 8th,
 * daycare $175 every Friday, Netflix $15.49 on the 9th, a yearly $139 on Jan 7.
 * Groceries $200 a week. Bills leave on their due dates.
 */
const TODAY = '2026-12-06';
const bill = (name: string, amount: number, dueDay: number, extra: Partial<Bill> = {}) =>
  entity<Bill>({ name, amount, dueDay, funding: 'due-date', owner: 'A', autopay: false, ...extra });

/** The payments start on `since` (the Sunday before today by default), so nothing older is owed. */
function household(since = '2026-11-29'): AppData {
  const d = emptyData();
  return {
    ...d,
    settings: { ...d.settings, billTiming: 'due-date' },
    incomes: [
      entity<IncomeSource>({ name: 'Pay', owner: 'A', amount: 150_000, schedule: { kind: 'semimonthly', days: [15, 31] }, adjust: 'previousBusinessDay', earlyDepositDays: 0, anchorsPayPeriod: true }),
    ],
    bills: [
      bill('Rent', 120_000, 1),
      bill('Phone', 9_000, 8),
      bill('Daycare', 17_500, 1, { kind: 'other', repeat: { kind: 'weekly', weekday: 5 } }),
      bill('Netflix', 1_549, 9, { kind: 'subscription' }),
      bill('Prime', 13_900, 7, { kind: 'subscription', every: 12, anchor: '2027-01-07' }),
    ].map((b) => ({ ...b, startsOn: since })),
    categories: [entity<Category>({ name: 'Groceries', amount: 20_000, cadence: 'weekly' })],
  };
}

describe('week by week', () => {
  it('adds up each week from the starting spare, on the days money moves', () => {
    const data = setStartingSpare(household(TODAY), '2026-12-06', 50_000);
    const o = outlook(data, TODAY, 4);
    const [w1, w2, w3, w4] = o.weeks;
    expect(o.open).toEqual([]);
    expect(w1!.start).toBe('2026-12-06');
    // Week 1: phone, Netflix, daycare Friday the 11th, groceries. No pay.
    expect(w1!.lines.map((l) => l.item.name)).toEqual(['Phone', 'Netflix', 'Daycare']);
    expect(w1!.inTotal).toBe(0);
    expect(w1!.byKind).toEqual({ bill: 9_000, subscription: 1_549, debt: 0, other: 17_500 });
    expect(w1!.spareEnd).toBe(50_000 - 9_000 - 1_549 - 17_500 - 20_000);
    // Week 2: payday on Tue the 15th.
    expect(w2!.inTotal).toBe(150_000);
    expect(w2!.spareStart).toBe(w1!.spareEnd);
    // Week 4 (Dec 27–Jan 2): Dec 31 pay, rent Jan 1, daycare Fri Jan 1.
    expect(w4!.lines.map((l) => l.item.name)).toEqual(['Daycare', 'Rent']);
    expect(w4!.inTotal).toBe(150_000);
    expect(w3!.spareEnd).toBe(w2!.spareEnd - 17_500 - 20_000);
  });

  it('carries payments from before the start that were never ticked into the first week', () => {
    let data = setStartingSpare(household(), '2026-12-06', 50_000);
    let [w1] = outlook(data, TODAY, 1).weeks;
    // Rent (Tue Dec 1) and daycare (Fri Dec 4) were due last week and aren't ticked: still owed.
    const carried = w1!.lines.filter((l) => l.carried);
    expect(carried.map((l) => [l.item.name, l.dueDate, l.payDate])).toEqual([
      ['Rent', '2026-12-01', TODAY],
      ['Daycare', '2026-12-04', TODAY],
    ]);
    expect(w1!.spareEnd).toBe(50_000 - 120_000 - 17_500 - 9_000 - 1_549 - 17_500 - 20_000);
    // Rent was paid before the start after all: it comes off without counting twice.
    const rent = carried[0]!;
    data = markPaidOn(data, { itemKind: 'bill', itemId: rent.item.itemId, dueDate: rent.dueDate }, rent.planned);
    // Daycare is paid now: it counts this week.
    const daycare = carried[1]!;
    data = markBillPaid(data, { itemKind: 'bill', itemId: daycare.item.itemId, dueDate: daycare.dueDate, planned: daycare.payDate, today: TODAY }, true);
    [w1] = outlook(data, TODAY, 1).weeks;
    expect(w1!.lines.filter((l) => l.item.name === 'Rent')).toEqual([]);
    expect(w1!.lines.find((l) => l.dueDate === '2026-12-04')).toMatchObject({ paid: true, payDate: TODAY });
    expect(w1!.spareEnd).toBe(50_000 - 17_500 - 9_000 - 1_549 - 17_500 - 20_000);
  });

  it('does not carry autopay or payments older than five weeks', () => {
    const data = setStartingSpare(household('2026-09-01'), '2026-12-06', 0);
    const carried = outlook(data, TODAY, 1).weeks[0]!.lines.filter((l) => l.carried);
    expect(carried.every((l) => l.dueDate >= '2026-11-01')).toBe(true);
    const auto = { ...data, bills: data.bills.map((b) => ({ ...b, autoTick: true, autoTickSince: '2026-09-01' })) };
    expect(outlook(auto, TODAY, 1).weeks[0]!.lines.filter((l) => l.carried)).toEqual([]);
  });

  it('counts logged spending when it runs over the plan', () => {
    let data = setStartingSpare(household(), '2026-12-06', 50_000);
    data = upsert(data, 'spending', entity<Spending>({ date: '2026-12-06', amount: 26_000, categoryId: null, note: 'Big shop' }));
    const [w1] = outlook(data, TODAY, 1).weeks;
    expect(w1!.spent).toBe(26_000);
    expect(w1!.spending).toBe(26_000);
  });

  it('starts at $0 with nothing set', () => {
    const o = outlook(household(), TODAY, 1);
    expect(o.from).toBeNull();
    expect(o.weeks[0]!.spareStart).toBe(0);
  });

  it('carries a closed week into the next, moving payments that did not go out', () => {
    let data = setStartingSpare(household(), '2026-11-29', 40_000);
    // Today is in the week of Dec 6; the week of Nov 29 has ended and isn't closed.
    let o = outlook(data, TODAY, 2);
    expect(o.open.map((w) => w.start)).toEqual(['2026-11-29']);
    const last = o.open[0]!;
    // Rent (Dec 1) was paid; daycare on Fri Dec 4 wasn't.
    const rent = last.lines.find((l) => l.item.name === 'Rent')!;
    data = markBillPaid(data, { itemKind: 'bill', itemId: rent.item.itemId, dueDate: rent.dueDate, planned: rent.payDate, today: '2026-12-01' }, true);
    o = outlook(data, TODAY, 2);
    const week = o.open[0]!;
    const s = closeSummary(week, 18_000);
    expect(s.paid.map((p) => p.item.name)).toEqual(['Rent']);
    expect(s.unpaid.map((p) => p.item.name)).toEqual(['Daycare']);
    // 40,000 + pay on Mon Nov 30 (the 31st doesn't exist) − rent − spending
    expect(s.spare).toBe(40_000 + 150_000 - 120_000 - 18_000);
    data = closeWeek(data, { weekStart: week.start, spare: s.spare, spending: 18_000, unpaid: s.unpaid.map((u) => ({ itemKind: u.item.itemKind, itemId: u.item.itemId, dueDate: u.dueDate })), moveTo: '2026-12-06' });
    o = outlook(data, TODAY, 1);
    expect(o.open).toEqual([]);
    expect(o.weeks[0]!.spareStart).toBe(s.spare);
    // The daycare payment that didn't go out is now expected this week, alongside this Friday's.
    expect(o.weeks[0]!.lines.filter((l) => l.item.name === 'Daycare').map((l) => l.dueDate)).toEqual(['2026-12-04', '2026-12-11']);
  });

  it('flags the first tight week and what could wait for its due date', () => {
    let data: AppData = { ...household(TODAY), settings: { ...household().settings, billTiming: 'payday' } };
    data = setStartingSpare(data, '2026-12-06', 30_000);
    const tight = firstTightWeek(outlook(data, TODAY, 6));
    expect(tight?.level).toBe('short');
    // Paid on payday (Nov 30), the phone and Netflix aren't due until the 8th and 9th.
    expect(tight).not.toBeNull();
    const moved = tight!.canWait[0];
    if (moved) {
      const next = movePayment(data, { itemKind: 'bill', itemId: moved.o.item.itemId, dueDate: moved.o.dueDate }, moved.until);
      const after = outlook(next, TODAY, 6).weeks.flatMap((w) => w.lines).find((l) => l.item.itemId === moved.o.item.itemId && l.dueDate === moved.o.dueDate);
      expect(after?.payDate).toBe(moved.until);
    }
  });

  it('stops a cancelled subscription after its last charge', () => {
    const data = household();
    const netflix = data.bills.find((b) => b.name === 'Netflix')!;
    const next = endBill(data, netflix.id, '2026-12-08');
    const lines = outlook(next, TODAY, 6).weeks.flatMap((w) => w.lines).filter((l) => l.item.name === 'Netflix');
    expect(lines).toEqual([]);
  });

  it('works out per-month amounts and yearly renewals', () => {
    const items = billItems(household());
    const by = (n: string) => items.find((i) => i.name === n)!;
    expect(monthlyAmount(by('Daycare'))).toBe(Math.round(17_500 * (365.25 / 7 / 12)));
    expect(monthlyAmount(by('Prime'))).toBe(Math.round(13_900 / 12));
    expect(monthlyAmount(by('Rent'))).toBe(120_000);
    expect(renewingSoon(household(), '2026-12-28', 14).map((r) => r.item.name)).toEqual(['Prime']);
  });

  it('loads older data without week closes or bill kinds', () => {
    const raw = JSON.parse(JSON.stringify(household())) as Record<string, unknown>;
    delete raw.weekCloses;
    const data = parseAppData(raw);
    expect(data.weekCloses).toEqual([]);
    expect(billItems(data).find((i) => i.name === 'Rent')!.kind).toBe('bill');
  });
});
