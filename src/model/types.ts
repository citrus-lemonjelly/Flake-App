/**
 * Flake data model.
 *
 * Conventions:
 * - Money is always integer cents (`Cents`). Never store floats for money.
 * - Dates are ISO calendar dates ('YYYY-MM-DD') with no time zone.
 * - Interest rates are annual percentages (6.625 means 6.625% APR).
 * - Every stored record carries `updatedAt` (and `deletedAt` once removed) so the
 *   later Supabase sync can merge per record with last-write-wins.
 */

export type Cents = number;
export type ISODate = string;
export type Id = string;

export interface Entity {
  id: Id;
  updatedAt: string; // ISO timestamp of the last edit
  /** When the record was first made; never changes. Older records fall back to updatedAt. */
  createdAt?: string;
  deletedAt?: string; // tombstone for sync; filtered out of every calculation
}

/** When a record was first logged (stable across edits). */
export const loggedAt = (r: Entity): string => r.createdAt ?? r.updatedAt;

/** A person in the household, or 'joint'. Free text so households can rename. */
export type Owner = string;

// ---------------------------------------------------------------------------
// Income
// ---------------------------------------------------------------------------

export type PaySchedule =
  | { kind: 'weekly'; weekday: number } // 0 = Sunday … 6 = Saturday
  | { kind: 'biweekly'; anchorDate: ISODate } // any known payday
  | { kind: 'semimonthly'; days: [number, number] } // day > month length clamps to the last day
  | { kind: 'monthly'; day: number };

/** What happens when a scheduled payday lands on a weekend or bank holiday. */
export type PaydayAdjust = 'none' | 'previousBusinessDay' | 'nextBusinessDay';

/**
 * Hourly pay: each paycheck is estimated as hours × rate × take-home %, where
 * take-home % is net ÷ gross from a real paystub (taxes and deductions).
 */
export interface HourlyPay {
  rate: Cents; // gross per hour
  usualHours: number; // per paycheck, used until hours are logged
  takeHomePct: number; // 0–100
}

export interface IncomeSource extends Entity {
  name: string;
  owner: Owner;
  /** Take-home per paycheck. For hourly pay this is only the fallback before any estimate. */
  amount: Cents;
  schedule: PaySchedule;
  adjust: PaydayAdjust;
  /** The bank may post this deposit up to N business days before payday. Display only; plans use payday. */
  earlyDepositDays: number;
  /** Pay periods are built from the paydays of anchoring sources (e.g. the 15th and 30th). */
  anchorsPayPeriod: boolean;
  startDate?: ISODate;
  endDate?: ISODate;
  /** Set for hourly pay; absent for a fixed paycheck. */
  hourly?: HourlyPay;
  /** Ask for the real amount after each payday (on by default for hourly pay). */
  confirmOnPayday?: boolean;
}

/**
 * What one specific paycheck actually was: hours logged before payday,
 * and/or the real take-home amount confirmed after it landed.
 */
export interface PaycheckRecord extends Entity {
  sourceId: Id;
  payday: ISODate; // the adjusted payday this record belongs to
  hours: number | null;
  amount: Cents | null; // actual take-home, once confirmed
}

/** Money that actually arrived outside the regular plan: commission bonuses, refunds, gifts. */
export interface IncomeReceived extends Entity {
  date: ISODate;
  amount: Cents;
  sourceId: Id | null;
  kind: 'bonus' | 'other';
  note: string;
}

// ---------------------------------------------------------------------------
// Outflows
// ---------------------------------------------------------------------------

/**
 * How a monthly amount is funded across pay periods:
 * - 'due-date': the whole amount comes from the period that contains the due date.
 * - 'split': the amount is divided evenly across the periods that start in that month.
 */
export type Funding = 'due-date' | 'split';

/**
 * When a bill or debt payment actually leaves the bank:
 * - 'payday': the day the paycheck that covers it lands ("I pay bills as soon as I get paid")
 * - 'due-date': on its due date (autopay)
 */
export type PaidOn = 'payday' | 'due-date';

/**
 * One part of a bill saved for in pieces: set aside from the paycheck that
 * covers `day` (day of the month), in the month before the bill is due.
 */
export interface SavePart {
  day: number; // 1–31, clamps to month end
  amount: Cents;
}

/** What kind of regular payment a bill is. Debt payments live on debts. */
export type BillKind = 'bill' | 'subscription' | 'other';

/** Schedules a bill can repeat on besides monthly (or every few months): weekly, every other week, twice a month. */
export type BillRepeat = Extract<PaySchedule, { kind: 'weekly' | 'biweekly' | 'semimonthly' }>;

export interface Bill extends Entity {
  name: string;
  /** Bill, subscription, or another regular payment (daycare, savings transfer). Missing means 'bill'. */
  kind?: BillKind;
  /** Repeats weekly, every other week or twice a month instead of on dueDay each month. */
  repeat?: BillRepeat;
  /** Nothing is due before this date (when it was added part-way through a month). */
  startsOn?: ISODate;
  /** Nothing is due after this date (a cancelled subscription). */
  endsOn?: ISODate;
  amount: Cents; // per month
  dueDay: number; // 1–31, clamps to month end
  funding: Funding;
  owner: Owner;
  autopay: boolean;
  /** Overrides the household's bill timing for this bill. */
  paidOn?: PaidOn;
  /**
   * Saved for in parts: each part comes out of a paycheck into a bucket, and
   * the whole payment leaves the bucket on the due date. Parts add up to the amount.
   */
  parts?: SavePart[];
  /** How often it's due, in months (1 = monthly, 3, 6, 12 = yearly). Missing means monthly. */
  every?: number;
  /** For bills due less often than monthly: one due date in the cycle (the month and day it falls on). */
  anchor?: ISODate;
  /** For bills due less often than monthly: save an even share from every paycheck between due dates. */
  savePerPaycheck?: boolean;
  /** Autopay: ticks itself off as paid on its date, starting from autoTickSince. */
  autoTick?: boolean;
  autoTickSince?: ISODate;
  /** The household kept the usual amount over this new one; Flake doesn't suggest it again. */
  keepUsualOver?: Cents;
  /** How amounts not set yet are guessed: the usual amount, the last three, or the same month last year. */
  estimate?: Estimate;
  /** Tight-week warnings count it at the most it's come to lately. */
  planHigh?: boolean;
  /** For payments every few months or yearly: put an even share aside each week, then pay it from that. */
  smooth?: boolean;
  /** When weekly set-asides started (the first cycle counts from here). */
  smoothSince?: ISODate;
}

export type Estimate = 'usual' | 'avg3' | 'lastYear';

export type CategoryCadence = 'weekly' | 'per-period' | 'monthly';

/** A spending envelope, e.g. Groceries $150 every week. Real purchases are logged against it. */
export interface Category extends Entity {
  name: string;
  amount: Cents;
  cadence: CategoryCadence;
  icon?: string;
  /** What's left at the end of a week carries into the next (overspending comes out of it), from rolloverSince. */
  rollover?: boolean;
  rolloverSince?: ISODate;
}

export interface Spending extends Entity {
  date: ISODate;
  amount: Cents;
  categoryId: Id | null;
  note: string;
  /** Worked out at a check-in rather than logged; counts against the budgets as a whole. */
  inferred?: boolean;
  /** Who logged it (a name from the household). */
  by?: string;
  /** Whether the purchase was planned. Unset until someone says. */
  planned?: boolean;
}

// ---------------------------------------------------------------------------
// Debts
// ---------------------------------------------------------------------------

export type DebtKind = 'credit-card' | 'auto' | 'loan' | 'student' | 'medical' | 'mortgage' | 'other';

export type MinPayment =
  | { type: 'fixed'; amount: Cents }
  /** Typical card minimum: a percent of the balance, never below the floor. */
  | { type: 'percent'; percent: number; floor: Cents };

export interface Debt extends Entity {
  name: string;
  kind: DebtKind;
  owner: Owner;
  /** null until the user fills it in; the debt's payment still counts as a bill. */
  balance: Cents | null;
  balanceAsOf: ISODate;
  /** null until known; the planner then uses an assumed rate and flags the result as an estimate. */
  apr: number | null;
  /** null when unknown; treated as $0 required, so all payoff money comes from extra payments. */
  minPayment: MinPayment | null;
  dueDay: number | null;
  funding: Funding;
  /** Intro / promotional rate. With deferredInterest, back interest hits if not cleared by endsOn. */
  promo?: { apr: number; endsOn: ISODate; deferredInterest: boolean };
  /** Mortgage only: escrow collected with the payment (taxes, insurance). Never reduces principal. */
  escrow?: Cents;
  /** Mortgage or loan: extra principal paid every month on top of the payment. */
  extraPrincipal?: Cents;
  /** Whether the payoff planner may direct extra money at this debt. Mortgages default to false. */
  includeInPlan: boolean;
  /** Original amount, for progress bars. Defaults to the balance when first entered. */
  originalBalance?: Cents;
  /** Overrides the household's bill timing for this payment. */
  paidOn?: PaidOn;
  /** Saved for in parts from paychecks, then paid in one go (see Bill.parts). */
  parts?: SavePart[];
  /** Autopay: ticks itself off as paid on its date, starting from autoTickSince. */
  autoTick?: boolean;
  autoTickSince?: ISODate;
}

/**
 * One month of a bill or debt payment that didn't follow its usual timing:
 * paid early, not paid yet at a check-in, or a different amount.
 */
export interface BillPayment extends Entity {
  itemKind: 'bill' | 'debt';
  itemId: Id;
  dueDate: ISODate; // which month's occurrence
  paidOn: ISODate; // when it actually left (or is expected to)
  amount: Cents | null; // when different from usual
  /** Marked paid for that month on the Bills page. */
  paid?: boolean;
  /** Ticked off by autopay rather than by hand. */
  auto?: boolean;
  /** Autopay was undone for this month: don't tick it again. */
  autoSkip?: boolean;
}

/** One part of a bill saved for in parts, marked as set aside into its bucket. */
export interface SetAside extends Entity {
  itemKind: 'bill' | 'debt';
  itemId: Id;
  dueDate: ISODate; // the payment it's saving for
  part: number; // index into the item's parts
  date: ISODate; // when it was set aside
  amount: Cents;
}

export interface DebtPayment extends Entity {
  date: ISODate;
  debtId: Id;
  amount: Cents;
  /** 'minimum' payments are already counted as bills; 'extra' payments come out of the pot. */
  kind: 'minimum' | 'extra';
  note: string;
}

// ---------------------------------------------------------------------------
// Savings, the pot, and milestones
// ---------------------------------------------------------------------------

export type FundKind = 'savings' | 'emergency' | 'planned-expense';

/**
 * A savings fund. With a target and target date it becomes a planned expense:
 * the planner sets aside an even amount each pay period to reach it on time.
 */
export interface Fund extends Entity {
  name: string;
  kind: FundKind;
  balance: Cents;
  target: Cents | null;
  targetDate: ISODate | null;
  /** 'checking' means the money sits in the main account, so it is not safe to assign. */
  heldIn: 'checking' | 'separate';
}

export type AllocationTarget =
  | { type: 'debt'; id: Id }
  | { type: 'fund'; id: Id }
  | { type: 'category'; id: Id };

/** One assignment of pot money, planned for a pay period and later marked done. */
export interface Allocation extends Entity {
  periodStart: ISODate;
  target: AllocationTarget;
  amount: Cents;
  status: 'planned' | 'done';
  doneOn?: ISODate;
  /** When it was marked done (stable across later edits). */
  doneAt?: string;
  note: string;
}

/**
 * A week that's been closed: what was really spent and what was left over.
 * The next week starts from `spare`. A `start` record is where a household
 * began: what was left from the last paycheck when they started using Flake.
 * No bank balances: spare is worked out from pay, bills paid and spending.
 */
export interface WeekClose extends Entity {
  weekStart: ISODate;
  spare: Cents;
  /** Spending counted for the week (null for a start record). */
  spending: Cents | null;
  start?: boolean;
  note: string;
}

export interface BalanceCheckIn extends Entity {
  date: ISODate;
  balance: Cents;
  note: string;
}

export type MilestoneRule =
  | { type: 'debt-paid'; debtId: Id }
  | { type: 'debt-free'; includeMortgage: boolean }
  | { type: 'total-debt-below'; amount: Cents; includeMortgage: boolean }
  | { type: 'fund-reached'; fundId: Id; amount: Cents | null } // null = the fund's target
  | { type: 'mortgage-below'; debtId: Id; amount: Cents };

export interface Milestone extends Entity {
  name: string;
  rule: MilestoneRule;
  achievedOn?: ISODate;
}

// ---------------------------------------------------------------------------
// Settings and the document
// ---------------------------------------------------------------------------

export type Strategy = 'avalanche' | 'snowball' | 'custom';

export const PALETTE_IDS = ['ocean', 'ember', 'forest', 'rose', 'graphite', 'violet'] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];

export interface GuideState {
  started?: boolean;
  dismissed?: boolean;
  /** Steps that can't be detected from data, confirmed by the user (e.g. 'timing', 'keep'). */
  confirmed?: string[];
}

export interface Settings {
  strategy: Strategy;
  /** Debt ids, highest priority first, used when strategy is 'custom'. */
  customOrder: Id[];
  /** Extra money per month aimed at debt on top of minimums. */
  monthlyExtraForDebt: Cents;
  /** Money always kept in checking (a floor); the balance projection warns before going under it. */
  cashBuffer: Cents;
  /** The household chose its floor (including choosing none). Until then there's no floor and Home asks. */
  floorSet?: boolean;
  /** Rates assumed for debts whose APR has not been entered yet. */
  assumedApr: Partial<Record<DebtKind, number>>;
  theme: 'system' | 'light' | 'dark';
  /** Accent color scheme. */
  palette: PaletteId;
  /** Show the estimated debt-free card on Home. */
  showDebtOnHome: boolean;
  /** When bills leave the bank unless a bill says otherwise. */
  billTiming: PaidOn;
  /** The setup guide: started from the welcome screen, hidden, and steps confirmed by hand. */
  guide?: GuideState;
  /** Repeat purchases the household said aren't regular payments (payee keys). */
  ignoredRepeats?: string[];
  /** Last edit, for sync (settings sync as one record). */
  updatedAt?: string;
}

export interface Household {
  name: string;
  people: string[];
  /** First day of the week for weekly views and buckets (0 = Sunday). */
  weekStartsOn: number;
  /** Set once the week start is settled; older data started on Thursday and moves to Sunday once. */
  weekStartChosen?: boolean;
  /** Last edit, for sync. */
  updatedAt?: string;
}

export const SCHEMA_VERSION = 1;

export interface AppData {
  version: typeof SCHEMA_VERSION;
  household: Household;
  settings: Settings;
  incomes: IncomeSource[];
  incomeReceived: IncomeReceived[];
  paychecks: PaycheckRecord[];
  billPayments: BillPayment[];
  setAsides: SetAside[];
  bills: Bill[];
  categories: Category[];
  spending: Spending[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  funds: Fund[];
  allocations: Allocation[];
  checkIns: BalanceCheckIn[];
  milestones: Milestone[];
  weekCloses: WeekClose[];
}

/** Collections of AppData that hold Entity records. */
export type CollectionKey = {
  [K in keyof AppData]: AppData[K] extends Entity[] ? K : never;
}[keyof AppData];
