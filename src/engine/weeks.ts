import type { AppData, Cents, Id, ISODate, WeekClose } from '../model/types';
import { addDays, addMonths, daysBetween, weekday } from './dates';
import { amountRange, billsDue, type BillOccurrence } from './bills';
import { weeklyBudget } from './flow';
import { live } from './live';
import { sum } from './money';
import { billItems, dueDatesIn, type BillItem, type OutKind } from './outflows';
import { allPaydays, type Payday } from './payCalendar';
import { weekRanges } from './budget';

/**
 * Week by week: what comes in, what goes out, and what's spare after each week.
 *
 * No bank balances. Spare starts from the last closed week (or the amount the
 * household started with) and adds up from there: pay in, minus bills,
 * subscriptions, debt payments and other payments on the day they leave,
 * minus the week's spending (the plan, or what's been logged if that's more).
 * Closing a week settles it: what was really paid and spent, and bills that
 * didn't go out move on to the next week.
 */

/** Money coming in on one day: a paycheck, or extra income that was logged. */
export interface WeekIn {
  key: string;
  name: string;
  date: ISODate;
  amount: Cents;
  /** Set for a paycheck. */
  payday?: Payday;
  /** Set for logged extra income. */
  extraId?: Id;
}

export interface WeekPlan {
  start: ISODate;
  end: ISODate;
  /** Before the current week (and not closed yet). */
  past: boolean;
  current: boolean;
  income: WeekIn[];
  inTotal: Cents;
  /** Bills, subscriptions, debt payments and other payments leaving this week, by date. */
  lines: BillOccurrence[];
  billsTotal: Cents;
  byKind: Record<OutKind, Cents>;
  /** The weekly spending plan. */
  budget: Cents;
  /** Spending logged this week. */
  spent: Cents;
  /** Spending this week counts for: the plan, or what's been logged if that's more. */
  spending: Cents;
  /** Weekly set-asides for payments every few months or yearly (those payments then come from the pot). */
  setAsides: SetAsideLine[];
  setAsideTotal: Cents;
  /** How much more the unpaid lines could come to, for payments planned at their high end. */
  highExtra: Cents;
  outTotal: Cents;
  net: Cents;
  spareStart: Cents;
  spareEnd: Cents;
}

export interface Outlook {
  /** The current week and the ones after it. */
  weeks: WeekPlan[];
  /** Weeks that have ended but haven't been closed, oldest first. */
  open: WeekPlan[];
  /** The close (or starting point) the numbers run from; null until the household sets one. */
  from: WeekClose | null;
  budget: Cents;
  /** Recent weeks' spending against the plan, when it's been consistently off. */
  drift: Drift | null;
}

export interface Drift {
  /** How many closed weeks it's from. */
  weeks: number;
  /** Average spending over (+) or under (−) the plan per week. */
  perWeek: Cents;
}

/** One week's set-aside toward a payment due every few months or yearly. */
export interface SetAsideLine {
  item: BillItem;
  dueDate: ISODate;
  amount: Cents;
  /** Set aside for it before this week. */
  saved: Cents;
  /** How many weeks the payment is spread over. */
  weeks: number;
}

/** The first day of the week holding `d`. */
export function weekOf(data: AppData, d: ISODate): ISODate {
  return addDays(d, -((weekday(d) - data.household.weekStartsOn + 7) % 7));
}

/**
 * Set-asides for smoothed payments: an even share every week from the week
 * after the last one was due (or from when set-asides started) up to the week
 * before it's due. The payment is then paid from the pot (`fromPot`). One due
 * too soon to spread is paid the usual way.
 */
export function setAsidePlan(data: AppData, from: ISODate, to: ISODate): { byWeek: Map<ISODate, SetAsideLine[]>; fromPot: Set<string> } {
  const byWeek = new Map<ISODate, SetAsideLine[]>();
  const fromPot = new Set<string>();
  for (const item of billItems(data)) {
    if (!item.smooth) continue;
    const since = weekOf(data, item.smoothSince ?? from);
    for (const due of dueDatesIn(item, from, addDays(to, 400))) {
      const start = [since, addDays(weekOf(data, addMonths(due, -item.every)), 7)].sort().at(-1)!;
      const end = addDays(weekOf(data, due), -7);
      const weeks = Math.floor(daysBetween(start, end) / 7) + 1;
      if (weeks <= 0) continue;
      fromPot.add(`${item.itemKind}:${item.itemId}:${due}`);
      const each = Math.round(item.amount / weeks);
      for (let i = 0, w = start; w <= end; i++, w = addDays(w, 7)) {
        if (w < from || w > to) continue;
        const amount = i === weeks - 1 ? item.amount - each * (weeks - 1) : each;
        byWeek.set(w, [...(byWeek.get(w) ?? []), { item, dueDate: due, amount, saved: each * i, weeks }]);
      }
    }
  }
  return { byWeek, fromPot };
}

/**
 * Spending in the last four closed weeks against today's plan, when two or
 * more were closed and they ran over or under by more than $10 (or 5%) a week on average.
 */
export function spendingDrift(data: AppData): Drift | null {
  const budget = weeklyBudget(data);
  const closes = weekCloses(data).filter((c) => !c.start && c.spending !== null).slice(0, 4);
  if (closes.length < 2) return null;
  const perWeek = Math.round(sum(closes.map((c) => c.spending! - budget)) / closes.length);
  if (Math.abs(perWeek) < Math.max(1_000, budget * 0.05)) return null;
  return { weeks: closes.length, perWeek };
}

const noKinds = (): Record<OutKind, Cents> => ({ bill: 0, subscription: 0, debt: 0, other: 0 });

/** The furthest back unclosed weeks are carried. Older gaps start from the last close's spare. */
const MAX_OPEN_WEEKS = 8;

/** How far back before the first week shown an unpaid payment is still carried in as owed. */
export const CARRY_DAYS = 35;

/**
 * Payments that should have gone out before `first` but aren't marked paid:
 * still owed, so they're counted on the first week's first day. Autopay ones
 * are left out (autopay ticks them), and so is anything older than CARRY_DAYS.
 */
export function carriedPayments(data: AppData, first: ISODate): BillOccurrence[] {
  return billsDue(data, addDays(first, -CARRY_DAYS - 70), addDays(first, 70))
    .filter((o) => !o.paid && o.payDate < first && o.dueDate >= addDays(first, -CARRY_DAYS))
    .filter((o) => !(o.item.autoTickSince && o.dueDate >= o.item.autoTickSince))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.item.name.localeCompare(b.item.name))
    .map((o) => ({ ...o, payDate: first, carried: true }));
}

/** Closes and starting points, newest first. */
export function weekCloses(data: AppData): WeekClose[] {
  return live(data.weekCloses).sort((a, b) => b.weekStart.localeCompare(a.weekStart));
}

export function outlook(data: AppData, today: ISODate, ahead = 6): Outlook {
  const [cur] = weekRanges(data, today, 1);
  const curStart = cur!.start;
  const from = weekCloses(data).find((c) => c.weekStart < curStart) ?? null;
  let first = from ? addDays(from.weekStart, 7) : curStart;
  if (daysBetween(first, curStart) > MAX_OPEN_WEEKS * 7) first = addDays(curStart, -MAX_OPEN_WEEKS * 7);
  const last = addDays(curStart, ahead * 7 - 1);

  const kindOf = new Map(billItems(data).map((i) => [`${i.itemKind}:${i.itemId}`, i.kind]));
  const pot = setAsidePlan(data, first, last);
  const occ = [...carriedPayments(data, first), ...billsDue(data, addDays(first, -70), addDays(last, 70)).filter((o) => o.payDate >= first && o.payDate <= last)].map((o) =>
    pot.fromPot.has(`${o.item.itemKind}:${o.item.itemId}:${o.dueDate}`) ? { ...o, fromPot: true } : o,
  );
  const highs = new Map(billItems(data).filter((i) => i.planHigh).map((i) => [`${i.itemKind}:${i.itemId}`, amountRange(data, i).high]));
  const pays: WeekIn[] = allPaydays(data, first, last).map((p) => ({ key: `pay:${p.sourceId}:${p.payday}`, name: p.name, date: p.payday, amount: p.amount, payday: p }));
  const extras: WeekIn[] = live(data.incomeReceived)
    .filter((r) => r.date >= first && r.date <= last)
    .map((r) => ({ key: `in:${r.id}`, name: r.note || 'Extra income', date: r.date, amount: r.amount, extraId: r.id }));
  const spending = live(data.spending).filter((s) => s.date >= first && s.date <= last);
  const budget = weeklyBudget(data);

  const all: WeekPlan[] = [];
  let spare = from?.spare ?? 0;
  for (let start = first; start <= last; start = addDays(start, 7)) {
    const end = addDays(start, 6);
    const inWeek = <T extends { date: ISODate }>(x: T) => x.date >= start && x.date <= end;
    const income = [...pays.filter(inWeek), ...extras.filter(inWeek)].sort((a, b) => a.date.localeCompare(b.date));
    const lines = occ.filter((o) => o.payDate >= start && o.payDate <= end);
    const byKind = noKinds();
    for (const o of lines) byKind[kindOf.get(`${o.item.itemKind}:${o.item.itemId}`) ?? 'bill'] += o.amount;
    const spent = sum(spending.filter(inWeek).map((s) => s.amount));
    const spendingCounted = Math.max(budget, spent);
    const inTotal = sum(income.map((i) => i.amount));
    const billsTotal = sum(lines.filter((o) => !o.fromPot).map((o) => o.amount));
    const setAsides = pot.byWeek.get(start) ?? [];
    const setAsideTotal = sum(setAsides.map((s) => s.amount));
    const highExtra = sum(lines.filter((o) => !o.paid && !o.fromPot).map((o) => Math.max(0, (highs.get(`${o.item.itemKind}:${o.item.itemId}`) ?? 0) - o.amount)));
    const outTotal = billsTotal + spendingCounted + setAsideTotal;
    const net = inTotal - outTotal;
    all.push({
      start,
      end,
      past: start < curStart,
      current: start === curStart,
      income,
      inTotal,
      lines,
      billsTotal,
      byKind,
      budget,
      spent,
      spending: spendingCounted,
      setAsides,
      setAsideTotal,
      highExtra,
      outTotal,
      net,
      spareStart: spare,
      spareEnd: spare + net,
    });
    spare += net;
  }
  return { weeks: all.filter((w) => !w.past), open: all.filter((w) => w.past), from, budget, drift: spendingDrift(data) };
}

// ---------------------------------------------------------------------------
// Closing a week
// ---------------------------------------------------------------------------

export type SpendingChoice = 'logged' | 'plan' | 'other';

export interface CloseSummary {
  paid: BillOccurrence[];
  /** Due to go out this week but not marked paid: these move on to the next week. */
  unpaid: BillOccurrence[];
  paidTotal: Cents;
  inTotal: Cents;
  setAside: Cents;
  /** Spare after the week once it's closed this way. */
  spare: Cents;
}

/** What closing a week would leave: pay in, minus what was really paid, minus the spending counted. */
export function closeSummary(week: WeekPlan, spending: Cents): CloseSummary {
  const paid = week.lines.filter((o) => o.paid);
  const unpaid = week.lines.filter((o) => !o.paid);
  // Payments from the pot were set aside in earlier weeks; this week's set-asides go into it.
  const paidTotal = sum(paid.filter((o) => !o.fromPot).map((o) => o.amount));
  return { paid, unpaid, paidTotal, inTotal: week.inTotal, setAside: week.setAsideTotal, spare: week.spareStart + week.inTotal - paidTotal - spending - week.setAsideTotal };
}

// ---------------------------------------------------------------------------
// Tight weeks
// ---------------------------------------------------------------------------

export interface TightWeek {
  week: WeekPlan;
  /** 'short': spare goes below $0. 'tight': less than half a week's spending to spare. */
  level: 'short' | 'tight';
  /** How much more it would take to get back to $0 spare (short) or half a week's spending (tight). */
  gap: Cents;
  /** Payments going out early (on payday) that could wait for their due date instead, at no cost. */
  canWait: { o: BillOccurrence; until: ISODate }[];
  /** Spare after the week as the warning counts it: with recent spending drift and high-end amounts. */
  spare: Cents;
  /** What the warning added: recent weeks' overspending (to this week) and high-end amounts. */
  drift: Cents;
  highExtra: Cents;
}

/**
 * The first week ahead that runs short or tight, with payments that could wait
 * for their due date. Counts recent spending drift (each week it carries on)
 * and payments planned at their high end.
 */
export function firstTightWeek(o: Outlook): TightWeek | null {
  const cushion = Math.round(o.budget / 2);
  let high = 0;
  for (const [i, week] of o.weeks.entries()) {
    high += week.highExtra;
    const drift = o.drift ? o.drift.perWeek * (i + 1) : 0;
    const spare = week.spareEnd - drift - high;
    const level = spare < 0 ? 'short' : spare < cushion ? 'tight' : null;
    if (!level) continue;
    const gap = (level === 'short' ? 0 : cushion) - spare;
    const canWait = week.lines
      .filter((l) => !l.paid && !l.fromPot && !l.auto && !l.item.autoTickSince && l.dueDate > week.end)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 3)
      .map((l) => ({ o: l, until: l.dueDate }));
    return { week, level, gap, canWait, spare, drift, highExtra: high };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Regular payments: per-month amounts and what's coming up
// ---------------------------------------------------------------------------

const WEEKS_PER_MONTH = 365.25 / 7 / 12;

/** What a regular payment comes to per month on average (weekly ones ×4.35, yearly ones ÷12). */
export function monthlyAmount(item: BillItem): Cents {
  const r = item.repeat;
  if (r?.kind === 'weekly') return Math.round(item.amount * WEEKS_PER_MONTH);
  if (r?.kind === 'biweekly') return Math.round((item.amount * WEEKS_PER_MONTH) / 2);
  if (r?.kind === 'semimonthly') return item.amount * 2;
  return Math.round(item.amount / Math.max(1, item.every));
}

/**
 * Regular payments still going out on or after `today`, each with its next due
 * date. A cancelled one stays until its last charge has gone (`item.endsOn` set).
 */
export function activeItems(data: AppData, today: ISODate): { item: BillItem; next: ISODate | null }[] {
  const due = billsDue(data, today, addDays(today, 400));
  return billItems(data)
    .map((item) => {
      const next = due.find((o) => o.item.itemKind === item.itemKind && o.item.itemId === item.itemId)?.dueDate ?? null;
      return { item, next };
    })
    .filter(({ item, next }) => !item.endsOn || (item.endsOn >= today && next !== null));
}

/** Subscriptions charged once every few months or once a year, renewing within `days`. */
export function renewingSoon(data: AppData, today: ISODate, days = 14): { item: BillItem; date: ISODate }[] {
  return activeItems(data, today)
    .filter(({ item, next }) => item.kind === 'subscription' && !item.endsOn && item.every >= 3 && next && daysBetween(today, next) <= days)
    .map(({ item, next }) => ({ item, date: next! }));
}

/** How schedule reads in a list: "Monthly on the 8th", "Every Friday", "Yearly on Jan 7". */
export function scheduleParts(item: BillItem): { kind: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'every'; weekday?: number; days?: number[]; every?: number; anchor?: ISODate } {
  const r = item.repeat;
  if (r?.kind === 'weekly') return { kind: 'weekly', weekday: r.weekday };
  if (r?.kind === 'biweekly') return { kind: 'biweekly', anchor: r.anchorDate };
  if (r?.kind === 'semimonthly') return { kind: 'semimonthly', days: [...r.days] };
  if (item.every > 1) return { kind: 'every', every: item.every, anchor: item.anchor };
  return { kind: 'monthly', days: [item.dueDay] };
}
