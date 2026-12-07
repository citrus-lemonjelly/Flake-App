import { SCHEMA_VERSION, type AppData, type Entity, type Settings } from './types';

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

export function nowStamp(): string {
  return new Date().toISOString();
}

/** Fill in id/updatedAt for a new record. */
export function entity<T extends Entity>(fields: Omit<T, 'id' | 'updatedAt'> & Partial<Entity>): T {
  const stamp = nowStamp();
  return { id: newId(), updatedAt: stamp, createdAt: stamp, ...fields } as T;
}

export const DEFAULT_SETTINGS: Settings = {
  strategy: 'avalanche',
  customOrder: [],
  monthlyExtraForDebt: 0,
  cashBuffer: 0,
  assumedApr: {},
  theme: 'system',
  palette: 'forest',
  showDebtOnHome: true,
  billTiming: 'due-date',
};

export function emptyData(): AppData {
  return {
    version: SCHEMA_VERSION,
    household: { name: 'My household', people: [], weekStartsOn: 0, weekStartChosen: true },
    settings: { ...DEFAULT_SETTINGS },
    incomes: [],
    incomeReceived: [],
    paychecks: [],
    billPayments: [],
    setAsides: [],
    bills: [],
    categories: [],
    spending: [],
    debts: [],
    debtPayments: [],
    funds: [],
    allocations: [],
    checkIns: [],
    milestones: [],
    weekCloses: [],
  };
}
