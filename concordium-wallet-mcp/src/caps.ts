import { formatCcd } from './config.js';
import type { Totals } from './ledger.js';

export type CapRefusal = {
  code: 'per_call_cap' | 'daily_cap' | 'total_cap';
  message: string;
};

export type Caps = { perCall: bigint; daily: bigint; total: bigint };

/**
 * Whether paying `amount` stays inside all three caps. `reserved` is money
 * already promised to payments still in flight, so two calls at once cannot
 * together pass a cap. Returns the first cap that would be passed, with the
 * exact numbers, or null.
 */
export function checkCaps(
  amount: bigint,
  caps: Caps,
  spent: Totals,
  reserved: bigint,
): CapRefusal | null {
  const ccd = (value: bigint) => `${formatCcd(value)} CCD`;
  if (amount > caps.perCall) {
    return {
      code: 'per_call_cap',
      message: `This payment is ${ccd(amount)}, above the per-call cap of ${ccd(caps.perCall)}. Nothing was signed.`,
    };
  }
  if (spent.today + reserved + amount > caps.daily) {
    return {
      code: 'daily_cap',
      message: `This payment of ${ccd(amount)} would take today's spending (UTC day) to ${ccd(spent.today + reserved + amount)}, above the daily cap of ${ccd(caps.daily)} (already spent ${ccd(spent.today)}${reserved > 0n ? `, ${ccd(reserved)} in flight` : ''}). Nothing was signed.`,
    };
  }
  if (spent.total + reserved + amount > caps.total) {
    return {
      code: 'total_cap',
      message: `This payment of ${ccd(amount)} would take total spending to ${ccd(spent.total + reserved + amount)}, above the total cap of ${ccd(caps.total)} (already spent ${ccd(spent.total)}${reserved > 0n ? `, ${ccd(reserved)} in flight` : ''}). Nothing was signed.`,
    };
  }
  return null;
}
