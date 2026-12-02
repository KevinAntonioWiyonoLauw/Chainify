import type { RfqThread } from "./vocab";

export function agreedMinorUnits(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const units = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(units) ? units : null;
}

export function negotiationTotals(threads: readonly RfqThread[]) {
  const agreed = threads.filter((thread) => thread.status === "agreed");
  const totals = new Map<string, number>();
  let missing = 0;
  for (const thread of agreed) {
    const amount = agreedMinorUnits(thread.agreedTotal ?? "");
    const currency = (thread.agreedCurrency || "IDR").toUpperCase();
    const current = totals.get(currency) ?? 0;
    if (amount === null || !/^[A-Z]{3}$/.test(currency) || !Number.isSafeInteger(current + amount)) {
      missing++;
      continue;
    }
    totals.set(currency, current + amount);
  }
  return { agreed: agreed.length, totals, missing };
}
