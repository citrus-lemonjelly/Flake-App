import type { AppData, Cents, Id, ISODate } from '../model/types';
import { addDays, addMonths, daysBetween, makeDate, yearMonth } from './dates';
import { billsDue, type BillOccurrence } from './bills';
import { weeklyBudget } from './flow';
import { live } from './live';
import { sum } from './money';
import { billItems, dueDatesIn, type BillItem } from './outflows';
import { allPaydays } from './payCalendar';
import { findRegularPayments, type FoundPayment } from './statement';
import { activeItems, monthlyAmount, outlook, setAsidePlan, weekOf, type Outlook, type WeekPlan } from './weeks';

/**
 * Planning views built on the weeks: each paycheck's share, what-if changes,
 * the order to pay in when a week runs short, repeat purchases, what
 * cancelling saved, and a synopsis of the week and the month.
 */

// ---------------------------------------------------------------------------
// Paycheck plan
// ---------------------------------------------------------------------------

export interface PaycheckShare {
  date: ISODate;
  /** Paychecks landing that day (two people can be paid on the same day). */
  names: string[];
  amount: Cents;
  /** The day before the next payday: this paycheck covers everything up to here. */
  until: ISODate;
  days: number;
  lines: BillOccurrence[];
  /** The spending plan for those days. */
  spending: Cents;
  /** Weekly set-asides for those days. */
  setAside: Cents;
  covers: Cents;
  /** Spare before this payday (carried from the one before). */
  carried: Cents;
  /** Spare before the next payday. */
  left: Cents;
  /** The payment taking 40% or more of this paycheck, if one does. */
  heavy: BillOccurrence | null;
}

/**
 * Upcoming paydays, each with everything that goes out from that day until the
 * day before the next one: payments, the spending plan and set-asides by day.
 * What's left carries on to the next paycheck.
 */
export function paycheckPlan(data: AppData, today: ISODate, count = 4, o: Outlook = outlook(data, today, 10)): PaycheckShare[] {
  const groups: { date: ISODate; names: string[]; amount: Cents }[] = [];
  for (const p of allPaydays(data, today, addDays(today, 150))) {
    const last = groups.at(-1);
    if (last && last.date === p.payday) {
      last.amount += p.amount;
      last.names.push(p.name);
    } else groups.push({ date: p.payday, names: [p.name], amount: p.amount });
  }
  if (groups.length < 2) return [];
  const daily = (from: ISODate, to: ISODate) => {
    // Spending plan and set-asides, a seventh of the week's for each day.
    let total = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const w = o.weeks.find((x) => d >= x.start && d <= x.end);
      total += ((w?.budget ?? o.budget) + (w?.setAsideTotal ?? 0)) / 7;
    }
    return Math.round(total);
  };
  const pot = setAsidePlan(data, weekOf(data, today), addDays(today, 200)).fromPot;
  const outs = (from: ISODate, to: ISODate) =>
    billsDue(data, addDays(from, -40), addDays(to, 40)).filter((x) => x.payDate >= from && x.payDate <= to && !pot.has(`${x.item.itemKind}:${x.item.itemId}:${x.dueDate}`));

  // Spare on the morning of the first payday: the week's start, then everything before that day.
  const first = groups[0]!;
  const w0 = o.weeks.find((w) => first.date >= w.start && first.date <= w.end) ?? o.weeks[0]!;
  const before = addDays(first.date, -1);
  const inBefore = sum(w0.income.filter((i) => i.date < first.date).map((i) => i.amount));
  const outBefore = sum(w0.lines.filter((l) => l.payDate < first.date && !l.fromPot).map((l) => l.amount));
  let carried = w0.spareStart + inBefore - outBefore - (first.date > w0.start ? daily(w0.start, before) : 0);

  const out: PaycheckShare[] = [];
  for (let i = 0; i < Math.min(count, groups.length - 1); i++) {
    const g = groups[i]!;
    const until = addDays(groups[i + 1]!.date, -1);
    const lines = outs(g.date, until);
    const spendAndSet = daily(g.date, until);
    const days = daysBetween(g.date, until) + 1;
    const spending = Math.round((o.budget * days) / 7);
    const setAside = Math.max(0, spendAndSet - spending);
    const covers = sum(lines.map((l) => l.amount)) + spendAndSet;
    const left = carried + g.amount - covers;
    const big = [...lines].sort((a, b) => b.amount - a.amount)[0];
    out.push({ ...g, until, days, lines, spending, setAside, covers, carried, left, heavy: big && big.amount >= g.amount * 0.4 ? big : null });
    carried = left;
  }
  return out;
}

// ---------------------------------------------------------------------------
// What if
// ---------------------------------------------------------------------------

/** A change to try before making it real. Applied by applyChanges in the store. */
export type Change =
  | { kind: 'cancel'; billId: Id; name: string; from: ISODate }
  | { kind: 'skipMonth'; itemKind: 'bill' | 'debt'; itemId: Id; name: string; month: string }
  | { kind: 'onDueDate'; itemKind: 'bill' | 'debt'; itemId: Id; name: string }
  | { kind: 'spendLess'; perWeek: Cents };

export interface ChangeOption {
  change: Change;
  label: string;
  sub: string;
}

/**
 * Changes worth trying, from the household's own payments: cancelling the
 * biggest subscriptions, skipping an "other" payment this month, and paying a
 * payment on its due date instead of payday when that's later.
 */
export function changeOptions(data: AppData, today: ISODate): ChangeOption[] {
  const out: ChangeOption[] = [];
  const active = activeItems(data, today).filter((a) => !a.item.endsOn);
  for (const { item, next } of active.filter((a) => a.item.kind === 'subscription' && a.next).sort((a, b) => monthlyAmount(b.item) - monthlyAmount(a.item)).slice(0, 4))
    out.push({ change: { kind: 'cancel', billId: item.itemId, name: item.name, from: next! }, label: `Cancel ${item.name}`, sub: `${money(item.amount)} next on ${short(next!)}` });
  const { year, month1 } = yearMonth(today);
  const monthEnd = addDays(addMonths(makeDate(year, month1, 1), 1), -1);
  const thisMonth = billsDue(data, today, monthEnd).filter((o) => !o.paid);
  for (const item of active.map((a) => a.item).filter((i) => i.kind === 'other')) {
    const left = thisMonth.filter((o) => o.item.itemKind === item.itemKind && o.item.itemId === item.itemId);
    if (left.length)
      out.push({
        change: { kind: 'skipMonth', itemKind: item.itemKind, itemId: item.itemId, name: item.name, month: today.slice(0, 7) },
        label: `Skip ${item.name} this month`,
        sub: `${money(sum(left.map((o) => o.amount)))} left this month`,
      });
  }
  const soon = billsDue(data, today, addDays(today, 42)).filter((o) => !o.paid && !o.auto && !o.item.autoTickSince && !o.item.repeat && daysBetween(o.payDate, o.dueDate) >= 3);
  const seen = new Set<string>();
  for (const o of soon) {
    const k = `${o.item.itemKind}:${o.item.itemId}`;
    if (seen.has(k) || seen.size >= 3) continue;
    seen.add(k);
    out.push({
      change: { kind: 'onDueDate', itemKind: o.item.itemKind, itemId: o.item.itemId, name: o.item.name },
      label: `Pay ${o.item.name} on its due date`,
      sub: `Not on payday: the ${ordinal(Number(o.dueDate.slice(8)))}, not ${short(o.payDate)}`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// When a week runs short: what to pay first
// ---------------------------------------------------------------------------

export type PayReason = 'autopay' | 'debt' | 'bill' | 'other' | 'subscription' | 'not-due';

export interface PayStep {
  o: BillOccurrence;
  reason: PayReason;
  /** Fits in what's left this week, in this order. */
  covered: boolean;
}

const RANK: Record<PayReason, number> = { autopay: 0, debt: 1, bill: 2, other: 3, subscription: 4, 'not-due': 5 };

/**
 * The order to pay a week's unpaid payments in when money is short: autopay
 * first (it goes out anyway), then debt payments (late fees and credit), bills,
 * other payments and subscriptions (easiest to pause), and last anything not
 * due until after the week. Each is marked covered while what's left lasts.
 */
export function payOrder(week: WeekPlan): { available: Cents; steps: PayStep[]; short: Cents } {
  const paidOut = sum(week.lines.filter((l) => l.paid && !l.fromPot).map((l) => l.amount));
  const available = week.spareStart + week.inTotal - week.spending - week.setAsideTotal - paidOut;
  const reason = (o: BillOccurrence): PayReason =>
    o.auto || o.item.autoTickSince ? 'autopay' : o.dueDate > week.end ? 'not-due' : o.item.kind === 'debt' ? 'debt' : o.item.kind === 'subscription' ? 'subscription' : o.item.kind === 'other' ? 'other' : 'bill';
  let left = available;
  const steps = week.lines
    .filter((l) => !l.paid && !l.fromPot)
    .map((o) => ({ o, reason: reason(o) }))
    .sort((a, b) => RANK[a.reason] - RANK[b.reason] || a.o.dueDate.localeCompare(b.o.dueDate))
    .map((s) => {
      const covered = left >= s.o.amount;
      if (covered) left -= s.o.amount;
      return { ...s, covered };
    });
  return { available, steps, short: sum(steps.filter((s) => !s.covered).map((s) => s.o.amount)) };
}

// ---------------------------------------------------------------------------
// Repeat purchases that look like regular payments
// ---------------------------------------------------------------------------

/**
 * Logged purchases with the same note on a steady rhythm (three or more,
 * weekly to monthly, the last one recent): maybe a payment to track instead.
 * Leaves out names already tracked and ones the household dismissed.
 */
export function repeatPurchases(data: AppData, today: ISODate): FoundPayment[] {
  const rows = live(data.spending)
    .filter((s) => s.note.trim() && s.date >= addDays(today, -120) && s.date <= today)
    .map((s) => ({ date: s.date, description: s.note, amount: s.amount }));
  const ignored = new Set(data.settings.ignoredRepeats ?? []);
  const step = { weekly: 7, biweekly: 14, monthly: 31, quarterly: 92, yearly: 366 };
  return findRegularPayments(
    rows,
    billItems(data).map((i) => i.name),
  )
    .filter((f) => f.count >= 3 && (f.cadence === 'weekly' || f.cadence === 'biweekly' || f.cadence === 'monthly'))
    .filter((f) => daysBetween(f.last, today) <= step[f.cadence] * 1.5 && !ignored.has(f.key))
    .map((f) => ({ ...f, kind: f.kind === 'bill' ? 'other' : f.kind }));
}

// ---------------------------------------------------------------------------
// What cancelling has saved
// ---------------------------------------------------------------------------

export interface Saving {
  item: BillItem;
  /** Charges that would have gone out since it stopped, up to today. */
  skipped: number;
  saved: Cents;
}

/** For each stopped payment: the charges skipped since it ended, and what they'd have cost. */
export function cancelledSavings(data: AppData, today: ISODate): Saving[] {
  return billItems(data)
    .filter((i) => i.endsOn && i.endsOn < today)
    .map((item) => {
      const skipped = dueDatesIn({ ...item, endsOn: undefined }, addDays(item.endsOn!, 1), today).length;
      return { item, skipped, saved: skipped * item.amount };
    });
}

// ---------------------------------------------------------------------------
// Synopsis: this week and this month at a glance
// ---------------------------------------------------------------------------

export interface Synopsis {
  week: {
    start: ISODate;
    end: ISODate;
    in: Cents;
    out: Cents;
    spareEnd: Cents;
    toPay: number;
    toPayAmount: Cents;
    paid: number;
    spent: Cents;
    budget: Cents;
    daysLeft: number;
  };
  month: {
    name: string;
    start: ISODate;
    end: ISODate;
    /** Pay received so far, and still to come. */
    inSoFar: Cents;
    inToCome: Cents;
    paid: number;
    payments: number;
    paidAmount: Cents;
    toPayAmount: Cents;
    spent: Cents;
    /** The spending plan for the month so far (weekly plan × days gone). */
    planSoFar: Cents;
    /** Spare at the end of the week the month ends in. */
    spareEnd: Cents;
    daysLeft: number;
  };
}

export function synopsis(data: AppData, today: ISODate, o: Outlook): Synopsis {
  const w = o.weeks[0]!;
  const lines = w.lines.filter((l) => !l.fromPot);
  const { year, month1 } = yearMonth(today);
  const start = makeDate(year, month1, 1);
  const end = addDays(addMonths(start, 1), -1);
  const pays = allPaydays(data, start, end);
  const extras = live(data.incomeReceived).filter((r) => r.date >= start && r.date <= end);
  const moneyIn = [...pays.map((p) => ({ date: p.payday, amount: p.amount })), ...extras];
  const due = billsDue(data, start, end);
  const spentMonth = sum(live(data.spending).filter((s) => s.date >= start && s.date <= today).map((s) => s.amount));
  const endWeek = o.weeks.find((x) => end >= x.start && end <= x.end) ?? o.weeks.at(-1)!;
  return {
    week: {
      start: w.start,
      end: w.end,
      in: w.inTotal,
      out: w.outTotal,
      spareEnd: w.spareEnd,
      toPay: lines.filter((l) => !l.paid).length,
      toPayAmount: sum(lines.filter((l) => !l.paid).map((l) => l.amount)),
      paid: lines.filter((l) => l.paid).length,
      spent: w.spent,
      budget: w.budget,
      daysLeft: daysBetween(today, w.end),
    },
    month: {
      name: new Date(`${start}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }),
      start,
      end,
      inSoFar: sum(moneyIn.filter((m) => m.date <= today).map((m) => m.amount)),
      inToCome: sum(moneyIn.filter((m) => m.date > today).map((m) => m.amount)),
      paid: due.filter((d) => d.paid).length,
      payments: due.length,
      paidAmount: sum(due.filter((d) => d.paid).map((d) => d.amount)),
      toPayAmount: sum(due.filter((d) => !d.paid).map((d) => d.amount)),
      spent: spentMonth,
      planSoFar: Math.round((weeklyBudget(data) * (daysBetween(start, today) + 1)) / 7),
      spareEnd: endWeek.spareEnd,
      daysLeft: daysBetween(today, end),
    },
  };
}

// Small formatting for option labels (the engine has no UI helpers).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (d: ISODate) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;
const money = (c: Cents) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
