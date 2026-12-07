import { emptyData, entity, nowStamp } from '../model/factory';
import type {
  AppData,
  BalanceCheckIn,
  Bill,
  BillPayment,
  Debt,
  Cents,
  CollectionKey,
  Entity,
  Household,
  PaycheckRecord,
  SetAside,
  Id,
  ISODate,
  Settings,
  WeekClose,
} from '../model/types';
import { byId, live } from '../engine/live';
import { weeklyAmount } from '../engine/flow';
import { addDays, addMonths } from '../engine/dates';
import { billsDue } from '../engine/bills';
import { weekday } from '../engine/dates';
import { weeklyBudget } from '../engine/flow';
import type { Change } from '../engine/plans';
import type { FoundPayment } from '../engine/statement';

/**
 * Pure state transitions. Each returns a new AppData and stamps updatedAt on
 * every record it touches, so sync can merge per record later.
 */

type Item<K extends CollectionKey> = AppData[K][number];

export function upsert<K extends CollectionKey>(data: AppData, key: K, record: Item<K>): AppData {
  const list = data[key] as Entity[];
  const stamped = { ...record, updatedAt: nowStamp() };
  const exists = list.some((r) => r.id === record.id);
  return { ...data, [key]: exists ? list.map((r) => (r.id === record.id ? stamped : r)) : [...list, stamped] };
}

export function patch<K extends CollectionKey>(data: AppData, key: K, id: Id, fields: Partial<Item<K>>): AppData {
  const list = data[key] as Entity[];
  return { ...data, [key]: list.map((r) => (r.id === id ? { ...r, ...fields, updatedAt: nowStamp() } : r)) };
}

/** Soft delete: the tombstone lets another device learn about the removal. */
export function remove<K extends CollectionKey>(data: AppData, key: K, id: Id): AppData {
  const stamp = nowStamp();
  const list = data[key] as Entity[];
  return { ...data, [key]: list.map((r) => (r.id === id ? { ...r, deletedAt: stamp, updatedAt: stamp } : r)) };
}

/** Undo a soft delete. A fresh updatedAt makes the restore win over the tombstone on other devices. */
export function restore<K extends CollectionKey>(data: AppData, key: K, id: Id): AppData {
  return patch(data, key, id, { deletedAt: undefined } as Partial<Item<K>>);
}

export function updateSettings(data: AppData, fields: Partial<Settings>): AppData {
  return { ...data, settings: { ...data.settings, ...fields, updatedAt: nowStamp() } };
}

export function updateHousehold(data: AppData, fields: Partial<Household>): AppData {
  return { ...data, household: { ...data.household, ...fields, updatedAt: nowStamp() } };
}

export const ENTITY_KEYS: CollectionKey[] = ['incomes', 'paychecks', 'billPayments', 'setAsides', 'incomeReceived', 'bills', 'categories', 'spending', 'debts', 'debtPayments', 'funds', 'allocations', 'checkIns', 'milestones', 'weekCloses'];

/** Stamp every record as just edited, e.g. after importing a backup, so sync uploads all of it. */
export function touchAll(data: AppData): AppData {
  const stamp = nowStamp();
  const next = { ...data, settings: { ...data.settings, updatedAt: stamp }, household: { ...data.household, updatedAt: stamp } };
  for (const k of ENTITY_KEYS) (next[k] as Entity[]) = (data[k] as Entity[]).map((r) => ({ ...r, updatedAt: stamp }));
  return next;
}

/**
 * Swap in a whole new data set (an imported backup, the demo): the old records
 * are tombstoned and the new ones stamped as fresh edits, so synced devices
 * end up with exactly the new set rather than a mix.
 */
export function replaceEverything(current: AppData, next: AppData): AppData {
  const erased = eraseAll(current);
  const fresh = touchAll(next);
  const out = { ...fresh };
  for (const k of ENTITY_KEYS) {
    const ids = new Set((fresh[k] as Entity[]).map((r) => r.id));
    (out[k] as Entity[]) = [...(erased[k] as Entity[]).filter((r) => !ids.has(r.id)), ...(fresh[k] as Entity[])];
  }
  return out;
}

/**
 * Erase everything, leaving tombstones so the erase reaches other devices
 * through sync instead of being undone by the next pull.
 */
export function eraseAll(data: AppData): AppData {
  const stamp = nowStamp();
  const blank = emptyData();
  const next = { ...data, settings: { ...blank.settings, updatedAt: stamp }, household: { ...blank.household, updatedAt: stamp } };
  for (const k of ENTITY_KEYS) (next[k] as Entity[]) = (data[k] as Entity[]).map((r) => (r.deletedAt ? r : { ...r, deletedAt: stamp, updatedAt: stamp }));
  return next;
}

/** Parts of the data that Settings → Reset can clear on their own. */
export const RESET_GROUPS = ['pay', 'bills', 'holding', 'spending', 'checkins', 'savings', 'debts', 'settings'] as const;
export type ResetGroup = (typeof RESET_GROUPS)[number];

/**
 * Clear the picked parts of the data, leaving tombstones so the reset reaches
 * other devices through sync. Records about a bill or debt (what was paid,
 * what was set aside) go with that bill or debt.
 */
export function resetData(data: AppData, groups: ResetGroup[]): AppData {
  const g = new Set(groups);
  const stamp = nowStamp();
  const blank = emptyData();
  const gone = <T extends Entity>(list: T[], when: (r: T) => boolean = () => true): T[] => list.map((r) => (r.deletedAt || !when(r) ? r : { ...r, deletedAt: stamp, updatedAt: stamp }));
  const about = (kinds: Set<string>) => (r: { itemKind: string }) => kinds.has(r.itemKind);
  const items = new Set([...(g.has('bills') ? ['bill'] : []), ...(g.has('debts') ? ['debt'] : [])]);
  let out: AppData = { ...data };
  if (g.has('pay')) out = { ...out, incomes: gone(out.incomes), incomeReceived: gone(out.incomeReceived), paychecks: gone(out.paychecks) };
  if (g.has('bills')) out = { ...out, bills: gone(out.bills) };
  if (g.has('debts')) out = { ...out, debts: gone(out.debts), debtPayments: gone(out.debtPayments), milestones: gone(out.milestones) };
  out = { ...out, billPayments: gone(out.billPayments, about(items)), setAsides: g.has('holding') ? gone(out.setAsides) : gone(out.setAsides, about(items)) };
  if (g.has('spending')) out = { ...out, spending: gone(out.spending), categories: gone(out.categories) };
  if (g.has('checkins')) out = { ...out, checkIns: gone(out.checkIns), weekCloses: gone(out.weekCloses) };
  if (g.has('savings')) out = { ...out, funds: gone(out.funds), allocations: gone(out.allocations) };
  if (g.has('settings')) out = { ...out, settings: { ...blank.settings, updatedAt: stamp }, household: { ...blank.household, updatedAt: stamp } };
  return out;
}

export function logSpending(data: AppData, s: { date: ISODate; amount: Cents; categoryId: Id | null; note?: string; inferred?: boolean; by?: string; planned?: boolean }): AppData {
  const { by, ...rest } = s;
  return upsert(data, 'spending', entity({ ...rest, note: s.note ?? '', ...(by && { by }) }));
}

export function logBonus(data: AppData, b: { date: ISODate; amount: Cents; sourceId?: Id | null; note?: string }): AppData {
  return upsert(data, 'incomeReceived', entity({ date: b.date, amount: b.amount, sourceId: b.sourceId ?? null, kind: 'bonus', note: b.note ?? '' }));
}

/**
 * Save hours and/or the confirmed take-home for one paycheck. One record per
 * source and payday; leaving a field undefined keeps what's already there.
 */
export function recordPaycheck(data: AppData, p: { sourceId: Id; payday: ISODate; hours?: number | null; amount?: Cents | null }): AppData {
  const existing = data.paychecks.find((r) => !r.deletedAt && r.sourceId === p.sourceId && r.payday === p.payday);
  const fields = { ...(p.hours !== undefined && { hours: p.hours }), ...(p.amount !== undefined && { amount: p.amount }) };
  if (existing) return patch(data, 'paychecks', existing.id, fields);
  return upsert(data, 'paychecks', entity<PaycheckRecord>({ sourceId: p.sourceId, payday: p.payday, hours: null, amount: null, ...fields }));
}

/** Record when one month's bill or debt payment actually leaves (or left) the bank. */
export function recordBillPayment(data: AppData, p: { itemKind: 'bill' | 'debt'; itemId: Id; dueDate: ISODate; paidOn: ISODate; amount?: Cents | null }): AppData {
  const existing = data.billPayments.find((r) => !r.deletedAt && r.itemKind === p.itemKind && r.itemId === p.itemId && r.dueDate === p.dueDate);
  if (existing) return patch(data, 'billPayments', existing.id, { paidOn: p.paidOn, ...(p.amount !== undefined && { amount: p.amount }) });
  return upsert(data, 'billPayments', entity<BillPayment>({ itemKind: p.itemKind, itemId: p.itemId, dueDate: p.dueDate, paidOn: p.paidOn, amount: p.amount ?? null }));
}

type Occurrence = { itemKind: 'bill' | 'debt'; itemId: Id; dueDate: ISODate };
const findPayment = (data: AppData, p: Occurrence) =>
  data.billPayments.find((r) => !r.deletedAt && r.itemKind === p.itemKind && r.itemId === p.itemId && r.dueDate === p.dueDate);

/**
 * Mark one month's bill or debt payment paid (or not). Paid ahead of plan, it's dated today;
 * otherwise it keeps its planned date. Unmarking goes back to plan, but keeps a changed
 * amount, and remembers that an autopay tick was undone so it isn't ticked again.
 */
export function markBillPaid(data: AppData, p: Occurrence & { planned: ISODate; today: ISODate }, paid: boolean): AppData {
  const existing = findPayment(data, p);
  if (!paid) {
    if (!existing) return data;
    if (existing.amount === null && !existing.auto && !existing.autoSkip) return remove(data, 'billPayments', existing.id);
    return patch(data, 'billPayments', existing.id, { paid: false, paidOn: p.planned, ...(existing.auto && { auto: false, autoSkip: true }) });
  }
  const paidOn = p.today < p.planned ? p.today : p.planned;
  const next = recordBillPayment(data, { itemKind: p.itemKind, itemId: p.itemId, dueDate: p.dueDate, paidOn: existing?.paid ? existing.paidOn : paidOn });
  return patch(next, 'billPayments', findPayment(next, p)!.id, { paid: true, autoSkip: false });
}

/** Autopay: tick these off as paid on their planned dates, marked as done automatically. */
export function autoTickBills(data: AppData, list: (Occurrence & { planned: ISODate })[]): AppData {
  let next = data;
  for (const o of list) {
    next = recordBillPayment(next, { itemKind: o.itemKind, itemId: o.itemId, dueDate: o.dueDate, paidOn: o.planned });
    next = patch(next, 'billPayments', findPayment(next, o)!.id, { paid: true, auto: true });
  }
  return next;
}

/** This month's amount for a bill that changes (null goes back to the usual amount). */
export function setBillAmount(data: AppData, p: Occurrence & { planned: ISODate }, amount: Cents | null): AppData {
  const existing = findPayment(data, p);
  if (existing) {
    if (amount === null && !existing.paid && !existing.autoSkip) return remove(data, 'billPayments', existing.id);
    return patch(data, 'billPayments', existing.id, { amount });
  }
  if (amount === null) return data;
  return recordBillPayment(data, { itemKind: p.itemKind, itemId: p.itemId, dueDate: p.dueDate, paidOn: p.planned, amount });
}

/**
 * Make a bill's new amount its usual one. Earlier months that came to the old
 * amount keep it (recorded on the month), so history and trends stay true.
 */
export function adoptUsualAmount(data: AppData, billId: Id, amount: Cents, since: ISODate): AppData {
  const bill = data.bills.find((b) => b.id === billId && !b.deletedAt);
  if (!bill) return data;
  let next = data;
  const earlier = billsDue(data, addMonths(since, -12), addDays(since, -1)).filter((o) => o.item.itemKind === 'bill' && o.item.itemId === billId && !o.changed);
  for (const o of earlier) {
    const rec = findPayment(next, { itemKind: 'bill', itemId: billId, dueDate: o.dueDate });
    if (rec?.amount != null) continue;
    next = setBillAmount(next, { itemKind: 'bill', itemId: billId, dueDate: o.dueDate, planned: o.planned }, bill.amount);
  }
  return patch(next, 'bills', billId, { amount, keepUsualOver: undefined });
}

/** Keep a bill's usual amount: don't suggest this new one again. */
export function keepUsualAmount(data: AppData, billId: Id, over: Cents): AppData {
  return patch(data, 'bills', billId, { keepUsualOver: over });
}

/** Mark one part of a bill saved for in parts as set aside into its bucket (or undo it). */
export function setAsidePart(
  data: AppData,
  p: { itemKind: 'bill' | 'debt'; itemId: Id; dueDate: ISODate; part: number; date: ISODate; amount: Cents },
  on: boolean,
): AppData {
  const existing = data.setAsides.find((r) => !r.deletedAt && r.itemKind === p.itemKind && r.itemId === p.itemId && r.dueDate === p.dueDate && r.part === p.part);
  if (!on) return existing ? remove(data, 'setAsides', existing.id) : data;
  if (existing) return data;
  return upsert(data, 'setAsides', entity<SetAside>({ ...p }));
}

/** Turn every per-paycheck and monthly budget into the same money per week. */
export function budgetsToWeekly(data: AppData): AppData {
  let next = data;
  for (const c of live(data.categories)) if (c.cadence !== 'weekly') next = patch(next, 'categories', c.id, { cadence: 'weekly', amount: weeklyAmount(data, c) });
  return next;
}

export function checkIn(data: AppData, c: { date: ISODate; balance: Cents; note?: string }): { data: AppData; checkIn: BalanceCheckIn } {
  const rec = entity<BalanceCheckIn>({ date: c.date, balance: c.balance, note: c.note ?? '' });
  return { data: upsert(data, 'checkIns', rec), checkIn: rec };
}

/** What a check-in found for one bill: it went out (at this amount, if different), or not yet. */
export interface BillOutcome {
  occurrence: Occurrence & { planned: ISODate };
  went: boolean;
  /** This month's real amount, when it differs from the usual. */
  amount?: Cents;
}

/**
 * A check-in: the bank balance, and for each bill that was due to leave, whether it
 * did. Bills that went out are marked paid; ones that haven't move to the next day,
 * so the balance carried forward still expects them.
 */
export function checkInWithBills(data: AppData, c: { date: ISODate; balance: Cents; bills: BillOutcome[] }): AppData {
  return checkIn(applyBillOutcomes(data, c.date, c.bills), { date: c.date, balance: c.balance }).data;
}

/** The bill half of a check-in on its own, so the sheet can show Flake's estimate with the answers counted. */
export function applyBillOutcomes(data: AppData, date: ISODate, bills: BillOutcome[]): AppData {
  let next = data;
  for (const { occurrence: o, went, amount } of bills) {
    if (went) {
      if (amount !== undefined) next = setBillAmount(next, o, amount);
      next = markBillPaid(next, { ...o, today: date }, true);
    } else next = recordBillPayment(next, { itemKind: o.itemKind, itemId: o.itemId, dueDate: o.dueDate, paidOn: addDays(date, 1) });
  }
  return next;
}

/** Record a payment and lower the debt's balance. */
export function logDebtPayment(
  data: AppData,
  p: { debtId: Id; date: ISODate; amount: Cents; kind: 'minimum' | 'extra'; note?: string },
): AppData {
  const debt = byId(data.debts, p.debtId);
  if (!debt) throw new Error(`Unknown debt ${p.debtId}`);
  let next = upsert(data, 'debtPayments', entity({ ...p, note: p.note ?? '' }));
  if (debt.balance !== null) next = patch(next, 'debts', debt.id, { balance: Math.max(0, debt.balance - p.amount) });
  return recordPayoffs(next, p.date);
}

/** Statement arrived: set the true balance (interest included). */
export function setDebtBalance(data: AppData, debtId: Id, balance: Cents, asOf: ISODate): AppData {
  const debt = byId(data.debts, debtId);
  if (!debt) throw new Error(`Unknown debt ${debtId}`);
  const next = patch(data, 'debts', debtId, {
    balance,
    balanceAsOf: asOf,
    originalBalance: debt.originalBalance ?? debt.balance ?? balance,
  });
  return recordPayoffs(next, asOf);
}

/**
 * Stamp "paid off" milestones with the real date once a balance actually hits $0.
 * Projections never set achievedOn; only real balances do.
 */
function recordPayoffs(data: AppData, date: ISODate): AppData {
  const paid = new Set(data.debts.filter((d) => !d.deletedAt && d.balance === 0).map((d) => d.id));
  let next = data;
  for (const m of data.milestones)
    if (!m.deletedAt && !m.achievedOn && m.rule.type === 'debt-paid' && paid.has(m.rule.debtId))
      next = patch(next, 'milestones', m.id, { achievedOn: date });
  return next;
}

/** Mark a planned assignment done: pays the debt, fills the fund, or tops up the envelope. */
export function completeAllocation(data: AppData, allocationId: Id, date: ISODate): AppData {
  const a = byId(data.allocations, allocationId);
  if (!a || a.status === 'done') return data;
  let next = patch(data, 'allocations', a.id, { status: 'done', doneOn: date, doneAt: nowStamp() });
  if (a.target.type === 'debt') {
    next = logDebtPayment(next, { debtId: a.target.id, date, amount: a.amount, kind: 'extra', note: a.note });
  } else if (a.target.type === 'fund') {
    const f = byId(next.funds, a.target.id);
    if (f) next = patch(next, 'funds', f.id, { balance: f.balance + a.amount });
  }
  return next;
}

export function planAllocation(
  data: AppData,
  a: { periodStart: ISODate; target: Item<'allocations'>['target']; amount: Cents; note?: string },
): AppData {
  return upsert(data, 'allocations', entity({ ...a, status: 'planned', note: a.note ?? '' }));
}

// ---------------------------------------------------------------------------
// Weeks: starting point, closing a week, moving a payment
// ---------------------------------------------------------------------------

/**
 * Where the numbers start: what was left from the last paycheck when the
 * household started, recorded against the week before `weekStart`.
 */
export function setStartingSpare(data: AppData, weekStart: ISODate, spare: Cents): AppData {
  const before = addDays(weekStart, -7);
  const existing = data.weekCloses.find((c) => !c.deletedAt && c.weekStart === before);
  if (existing) return patch(data, 'weekCloses', existing.id, { spare, start: true });
  return upsert(data, 'weekCloses', entity<WeekClose>({ weekStart: before, spare, spending: null, start: true, note: '' }));
}

/**
 * Close a week: record what was spent and what's spare after it, and move
 * payments that didn't go out on to `moveTo` (the next week's first day), so
 * the next week still expects them.
 */
export function closeWeek(
  data: AppData,
  c: { weekStart: ISODate; spare: Cents; spending: Cents; unpaid: Occurrence[]; moveTo: ISODate; note?: string },
): AppData {
  let next = data;
  for (const o of c.unpaid) next = recordBillPayment(next, { itemKind: o.itemKind, itemId: o.itemId, dueDate: o.dueDate, paidOn: c.moveTo });
  const existing = next.weekCloses.find((r) => !r.deletedAt && r.weekStart === c.weekStart);
  const fields = { spare: c.spare, spending: c.spending, note: c.note ?? '', start: false };
  if (existing) return patch(next, 'weekCloses', existing.id, fields);
  return upsert(next, 'weekCloses', entity<WeekClose>({ weekStart: c.weekStart, ...fields }));
}

/** Mark a payment paid on a given day: "paid already", for one that went out before Flake's weeks start. */
export function markPaidOn(data: AppData, o: Occurrence, paidOn: ISODate): AppData {
  const next = recordBillPayment(data, { ...o, paidOn });
  return patch(next, 'billPayments', findPayment(next, o)!.id, { paid: true, autoSkip: false });
}

/** Move one payment to another day (pay it on its due date instead of payday, or next week). */
export function movePayment(data: AppData, o: Occurrence, to: ISODate): AppData {
  return recordBillPayment(data, { ...o, paidOn: to });
}

/** Stop a regular payment: nothing is due after `lastDue` (the day before the next charge to skip it). */
export function endBill(data: AppData, billId: Id, lastDue: ISODate | undefined): AppData {
  return patch(data, 'bills', billId, { endsOn: lastDue });
}

/** A new regular payment, from the Add page or a statement. */
export interface NewRegular {
  name: string;
  kind: 'bill' | 'subscription' | 'other';
  amount: Cents;
  /** monthly: dueDay. weekly/biweekly/semimonthly: repeat. every N months: anchor (next due) and every. */
  dueDay?: number;
  repeat?: Bill['repeat'];
  every?: number;
  anchor?: ISODate;
  owner?: string;
  startsOn: ISODate;
}

export function addRegular(data: AppData, r: NewRegular): AppData {
  const every = r.every && r.every > 1 ? r.every : undefined;
  return upsert(
    data,
    'bills',
    entity<Bill>({
      name: r.name,
      kind: r.kind,
      amount: r.amount,
      dueDay: every && r.anchor ? Number(r.anchor.slice(8)) : (r.dueDay ?? 1),
      funding: 'due-date',
      owner: r.owner ?? 'joint',
      autopay: false,
      startsOn: r.startsOn,
      ...(r.repeat && { repeat: r.repeat }),
      ...(every && { every, anchor: r.anchor }),
    }),
  );
}

/** A new debt payment: a debt with only its monthly payment and due day known. */
export function addDebtPayment(data: AppData, d: { name: string; amount: Cents; dueDay: number; owner?: string; today: ISODate }): AppData {
  return upsert(
    data,
    'debts',
    entity<Debt>({
      name: d.name,
      kind: 'other',
      owner: d.owner ?? 'joint',
      balance: null,
      balanceAsOf: d.today,
      apr: null,
      minPayment: { type: 'fixed', amount: d.amount },
      dueDay: d.dueDay,
      funding: 'due-date',
      includeInPlan: true,
    }),
  );
}

/**
 * Make what-if changes real, as the same edits made by hand: cancel before the
 * next charge, set this month's remaining payments to $0, pay on the due date,
 * or lower every spending budget by the same share.
 */
export function applyChanges(data: AppData, changes: Change[], today: ISODate): AppData {
  let next = data;
  for (const c of changes) {
    if (c.kind === 'cancel') next = endBill(next, c.billId, addDays(c.from, -1));
    else if (c.kind === 'onDueDate') next = patch(next, c.itemKind === 'bill' ? 'bills' : 'debts', c.itemId, { paidOn: 'due-date' });
    else if (c.kind === 'skipMonth') {
      const end = addDays(addMonths(`${c.month}-01`, 1), -1);
      for (const o of billsDue(next, today, end).filter((o) => o.item.itemKind === c.itemKind && o.item.itemId === c.itemId && !o.paid))
        next = setBillAmount(next, { itemKind: c.itemKind, itemId: c.itemId, dueDate: o.dueDate, planned: o.planned }, 0);
    } else if (c.kind === 'spendLess' && c.perWeek > 0) {
      const total = weeklyBudget(next);
      if (!total) continue;
      const f = Math.max(0, total - c.perWeek) / total;
      for (const cat of live(next.categories)) next = patch(next, 'categories', cat.id, { amount: Math.round(cat.amount * f) });
    }
  }
  return next;
}

/** A payment found in a statement (or in logged spending) as a regular payment, on the same rhythm. */
export function toRegular(f: FoundPayment, kind: NewRegular['kind'], today: ISODate): NewRegular {
  const base = { name: f.name, kind, amount: f.amount, startsOn: today };
  switch (f.cadence) {
    case 'weekly':
      return { ...base, repeat: { kind: 'weekly', weekday: weekday(f.next) } };
    case 'biweekly':
      return { ...base, repeat: { kind: 'biweekly', anchorDate: f.next } };
    case 'quarterly':
      return { ...base, every: 3, anchor: f.next };
    case 'yearly':
      return { ...base, every: 12, anchor: f.next };
    default:
      return { ...base, dueDay: Number(f.last.slice(8)) };
  }
}

/** A repeat purchase the household says isn't a regular payment: don't suggest it again. */
export function ignoreRepeat(data: AppData, key: string): AppData {
  return updateSettings(data, { ignoredRepeats: [...new Set([...(data.settings.ignoredRepeats ?? []), key])] });
}

/** Weekly set-asides on or off for a payment every few months or yearly, counting from `today`. */
export function setSmooth(data: AppData, billId: Id, on: boolean, today: ISODate): AppData {
  return patch(data, 'bills', billId, on ? { smooth: true, smoothSince: today } : { smooth: false });
}
