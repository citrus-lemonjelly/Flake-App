import { describe, expect, it } from 'vitest';
import { findRegularPayments, parseStatement, payeeKey } from './statement';

const CSV = `Date,Description,Amount,Balance
11/09/2026,"NETFLIX.COM 866-579-7172 CA",-15.49,1000.00
10/09/2026,"NETFLIX.COM 866-579-7172 CA",-15.49,1100.00
09/09/2026,"NETFLIX.COM 866-579-7172 CA",-15.49,1200.00
11/14/2026,ACME POWER #88812 AUTOPAY,-131.20,900.00
10/14/2026,ACME POWER #88812 AUTOPAY,-118.75,950.00
09/14/2026,ACME POWER #88812 AUTOPAY,-124.02,980.00
11/20/2026,KROGER 4411,-88.12,700.00
11/03/2026,KROGER 4411,-61.40,800.00
11/15/2026,PAYROLL DEPOSIT,2100.00,3000.00
10/31/2026,PAYROLL DEPOSIT,2100.00,3100.00
11/06/2026,TINY DAYCARE LLC,-175.00,500.00
10/30/2026,TINY DAYCARE LLC,-175.00,600.00
10/23/2026,TINY DAYCARE LLC,-175.00,650.00`;

describe('statement import', () => {
  it('reads money going out and skips deposits', () => {
    const rows = parseStatement(CSV);
    expect(rows.find((r) => r.description.startsWith('PAYROLL'))).toBeUndefined();
    expect(rows.find((r) => r.description.startsWith('NETFLIX'))).toEqual({ date: '2026-11-09', description: 'NETFLIX.COM 866-579-7172 CA', amount: 1549 });
  });

  it('finds payments on a steady rhythm, not everyday shopping', () => {
    const found = findRegularPayments(parseStatement(CSV));
    const by = (k: string) => found.find((f) => f.key.includes(k));
    expect(by('netflix')).toMatchObject({ cadence: 'monthly', amount: 1549, kind: 'subscription', next: '2026-12-09' });
    expect(by('acme power')).toMatchObject({ cadence: 'monthly', kind: 'bill' });
    expect(by('daycare')).toMatchObject({ cadence: 'weekly', amount: 17500 });
    expect(by('kroger')).toBeUndefined();
  });

  it('leaves out what is already tracked', () => {
    const found = findRegularPayments(parseStatement(CSV), ['Netflix']);
    expect(found.find((f) => f.key.includes('netflix'))).toBeUndefined();
  });

  it('reads a separate debit column', () => {
    const csv = `Posted Date,Payee,Debit,Credit\n2026-11-01,Gym Co,34.99,\n2026-10-01,Gym Co,34.99,\n2026-10-15,Refund,,20.00`;
    const rows = parseStatement(csv);
    expect(rows).toHaveLength(2);
    expect(findRegularPayments(rows)[0]).toMatchObject({ name: 'Gym Co', kind: 'subscription', cadence: 'monthly' });
  });

  it('strips card numbers and codes from payee names', () => {
    expect(payeeKey('POS PURCHASE SPOTIFY USA #4482 NY')).toBe('spotify usa ny');
  });

  it('explains a file it cannot read', () => {
    expect(() => parseStatement('a,b\n1,2')).toThrow(/columns/);
  });
});
