/**
 * One-shot hand-offs between pages, carried in `sessionStorage`.
 *
 * These are UI conveniences, not Pod data: they carry what the user was looking at
 * (a listing from Discovery, a thread from RFQ) into the next page's form so the user
 * does not retype it. They are read once and cleared, and never leave the browser.
 */

export const RFQ_PREFILL_KEY = "chainify.rfq.prefill";
export const EVIDENCE_PREFILL_KEY = "chainify.evidence.prefill";

export interface RfqPrefill {
  listingTitle: string;
  listingRef: string;
  /** The seller's WebID, taken from the public index's ownerWebId. */
  counterpartyWebId: string;
  sellerName?: string;
  quantityNote?: string;
  subject?: string;
  body?: string;
}

export interface EvidencePrefill {
  title?: string;
  claim?: string;
  subject?: string;
  notes?: string;
  counterpartyWebId?: string;
}

function write(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage disabled or full: the hand-off is optional, so drop it silently.
  }
}

function take<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    window.sessionStorage.removeItem(key);
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function setRfqPrefill(prefill: RfqPrefill): void {
  write(RFQ_PREFILL_KEY, prefill);
}

export function takeRfqPrefill(): RfqPrefill | null {
  return take<RfqPrefill>(RFQ_PREFILL_KEY);
}

export function setEvidencePrefill(prefill: EvidencePrefill): void {
  write(EVIDENCE_PREFILL_KEY, prefill);
}

export function takeEvidencePrefill(): EvidencePrefill | null {
  return take<EvidencePrefill>(EVIDENCE_PREFILL_KEY);
}
