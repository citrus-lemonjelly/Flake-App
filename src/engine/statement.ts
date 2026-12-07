import type { BillKind, Cents, ISODate } from '../model/types';
import { addDays, daysBetween, makeDate } from './dates';

/**
 * Find regular payments in a bank statement export (CSV), so nothing gets
 * missed. The file is read on the device and only the payment names, amounts
 * and dates it finds are kept, never account numbers or balances.
 */

export interface StatementRow {
  date: ISODate;
  description: string;
  /** Money out, as a positive amount. Money in is left out. */
  amount: Cents;
}

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';

export interface FoundPayment {
  key: string;
  name: string;
  amount: Cents;
  cadence: Cadence;
  /** The latest charge in the file. */
  last: ISODate;
  /** When the next one should be, from the gap between charges. */
  next: ISODate;
  count: number;
  kind: BillKind;
}

/** Split one CSV line, honoring quotes ("Netflix, Inc."). */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** "2026-11-08", "11/08/2026", "11/8/26" → '2026-11-08'. */
export function parseStatementDate(text: string): ISODate | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return makeDate(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(t);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    if (+m[1]! < 1 || +m[1]! > 12 || +m[2]! < 1 || +m[2]! > 31) return null;
    return makeDate(y, +m[1]!, +m[2]!);
  }
  return null;
}

function parseAmount(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '');
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
  const n = Number(t.replace(/[()\-+]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const has = (h: string, words: string[]) => words.some((w) => h.includes(w));

/**
 * Read a CSV export. Finds the date, description and amount columns from the
 * header (or a separate debit column), and keeps money going out.
 */
export function parseStatement(text: string): StatementRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error('That file has no rows.');
  const head = splitCsv(lines[0]!).map((h) => h.toLowerCase());
  const col = (words: string[], skip: number[] = []) => head.findIndex((h, i) => !skip.includes(i) && has(h, words));
  const dateCol = col(['date']);
  const descCol = col(['description', 'payee', 'merchant', 'name', 'memo', 'details', 'transaction']);
  const debitCol = col(['debit', 'withdrawal', 'money out', 'paid out']);
  const amountCol = col(['amount'], [debitCol]);
  if (dateCol < 0 || descCol < 0 || (amountCol < 0 && debitCol < 0)) throw new Error('Couldn’t find date, description and amount columns in that file.');

  const rows: { date: ISODate; description: string; value: number }[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsv(line);
    const date = parseStatementDate(cells[dateCol] ?? '');
    const description = (cells[descCol] ?? '').trim();
    if (!date || !description) continue;
    if (debitCol >= 0) {
      const d = parseAmount(cells[debitCol] ?? '');
      if (d) rows.push({ date, description, value: -Math.abs(d) });
      else if (amountCol < 0) continue;
      else {
        const a = parseAmount(cells[amountCol] ?? '');
        if (a !== null) rows.push({ date, description, value: a });
      }
    } else {
      const a = parseAmount(cells[amountCol] ?? '');
      if (a !== null) rows.push({ date, description, value: a });
    }
  }
  // Most banks show money out as negative. Some show it positive with deposits negative: go by the majority.
  const negatives = rows.filter((r) => r.value < 0).length;
  const outSign = debitCol >= 0 || negatives >= rows.length / 2 ? -1 : 1;
  return rows
    .filter((r) => Math.sign(r.value) === outSign)
    .map((r) => ({ date: r.date, description: r.description, amount: Math.round(Math.abs(r.value) * 100) }));
}

/** "NETFLIX.COM 866-579-7172 CA #4471" → "netflix.com". Digits, card numbers and reference codes go. */
export function payeeKey(description: string): string {
  return description
    .toLowerCase()
    .replace(/(pos|debit|purchase|recurring|ach|card|payment|pmt|autopay|withdrawal|online|web|pre-?authorized)\b/g, ' ')
    .replace(/[#*]\S*/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z.&' ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 3)
    .join(' ')
    .trim();
}

const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\.Com\b/, '');

const SUBSCRIPTION_WORDS = [
  'netflix', 'spotify', 'hulu', 'disney', 'prime', 'apple', 'icloud', 'google', 'youtube', 'xbox', 'playstation', 'nintendo', 'adobe',
  'microsoft', 'audible', 'paramount', 'peacock', 'hbo', 'patreon', 'dropbox', 'gym', 'fitness', 'planet fit', 'peloton', 'openai', 'claude', 'duolingo', 'siriusxm',
];

function cadenceOf(gap: number): Cadence | null {
  if (gap >= 6 && gap <= 8) return 'weekly';
  if (gap >= 13 && gap <= 15) return 'biweekly';
  if (gap >= 26 && gap <= 35) return 'monthly';
  if (gap >= 85 && gap <= 97) return 'quarterly';
  if (gap >= 355 && gap <= 375) return 'yearly';
  return null;
}

const STEP: Record<Cadence, number> = { weekly: 7, biweekly: 14, monthly: 30, quarterly: 91, yearly: 365 };

/**
 * Payees charged on a steady rhythm (weekly, every other week, monthly, every
 * three months or yearly) for about the same amount each time. A yearly charge
 * needs two years in the file; everything else at least two charges.
 */
export function findRegularPayments(rows: StatementRow[], known: string[] = []): FoundPayment[] {
  const knownKeys = known.map((k) => payeeKey(k)).filter(Boolean);
  const groups = new Map<string, StatementRow[]>();
  for (const r of rows) {
    const k = payeeKey(r.description);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: FoundPayment[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = sorted.slice(1).map((r, i) => daysBetween(sorted[i]!.date, r.date));
    const mid = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
    const cadence = cadenceOf(mid);
    if (!cadence) continue;
    // Most gaps should follow the rhythm, and amounts stay within 20% of the typical one.
    if (gaps.filter((g) => cadenceOf(g) === cadence).length < Math.ceil(gaps.length * 0.6)) continue;
    const amounts = sorted.map((r) => r.amount).sort((a, b) => a - b);
    const typical = amounts[Math.floor(amounts.length / 2)]!;
    if (sorted.filter((r) => Math.abs(r.amount - typical) <= typical * 0.2).length < Math.ceil(sorted.length * 0.7)) continue;
    if (knownKeys.some((k) => k === key || key.includes(k) || k.includes(key))) continue;
    const last = sorted[sorted.length - 1]!;
    const kind: BillKind = SUBSCRIPTION_WORDS.some((w) => key.includes(w)) ? 'subscription' : 'bill';
    out.push({ key, name: titleCase(key), amount: last.amount, cadence, last: last.date, next: addDays(last.date, STEP[cadence]), count: sorted.length, kind });
  }
  return out.sort((a, b) => b.amount - a.amount);
}
