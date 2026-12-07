import type { BillItem, OutKind } from '../engine';
import { scheduleParts } from '../engine';
import { WEEKDAYS, ordinal, shortDate } from './format';

export const KINDS: OutKind[] = ['bill', 'subscription', 'debt', 'other'];

export const KIND_ONE: Record<OutKind, string> = { bill: 'Bill', subscription: 'Subscription', debt: 'Debt payment', other: 'Other payment' };
export const KIND_MANY: Record<OutKind, string> = { bill: 'Bills', subscription: 'Subscriptions', debt: 'Debt payments', other: 'Other payments' };

/** "Monthly on the 8th", "Every Friday", "Every other week", "The 1st and 15th", "Yearly on Jan 7". */
export function scheduleText(item: BillItem): string {
  const s = scheduleParts(item);
  switch (s.kind) {
    case 'weekly':
      return `Every ${WEEKDAYS[s.weekday!]}`;
    case 'biweekly':
      return 'Every other week';
    case 'semimonthly':
      return `The ${ordinal(s.days![0]!)} and ${ordinal(s.days![1]!)}`;
    case 'every':
      return s.every === 12 ? `Yearly on ${shortDate(s.anchor!)}` : `Every ${s.every} months`;
    default:
      return `Monthly on the ${ordinal(s.days![0]!)}`;
  }
}
