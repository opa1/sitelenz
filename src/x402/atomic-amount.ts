/**
 * Converts a USD price to the Concordium asset's atomic units, using the
 * configured rate (`CONCORDIUM_PRICE_UNITS_PER_USD`). Returns the integer
 * string x402 expects. A fraction of an atomic unit is rounded up.
 */
export function toAtomicAmount(priceUsd: number, unitsPerUsd: number): string {
  const raw = priceUsd * unitsPerUsd;
  const nearest = Math.round(raw);
  // Absorb binary floating point noise (0.07 * 100 = 7.000000000000001).
  const units =
    Math.abs(raw - nearest) <= Math.max(1, raw) * 1e-9
      ? nearest
      : Math.ceil(raw);
  if (!Number.isSafeInteger(units) || units <= 0) {
    throw new Error(
      `Cannot convert price $${priceUsd} at ${unitsPerUsd} units per USD to a positive integer amount`,
    );
  }
  return String(units);
}

/**
 * The Concordium amount for an endpoint: the configured USD price, raised to
 * the floor (`CONCORDIUM_MIN_PRICE_USD`; 0 means none), at the configured
 * units per USD. The one place this is worked out: the 402 offer, the
 * discovery files and the catalog all call it, so they cannot differ.
 */
export function concordiumAmount(
  priceUsd: number,
  concordium: { minPriceUsd: number; priceUnitsPerUsd: number },
): string {
  return concordiumQuote(priceUsd, concordium).amount;
}

/**
 * What a buyer needs to check an amount: the USD price actually used (after
 * the floor), the rate, and, only when the floor raised the price, the
 * configured price it was raised from. amount = priceUsd x unitsPerUsd,
 * rounded up to a whole unit.
 */
export function concordiumQuote(
  priceUsd: number,
  concordium: { minPriceUsd: number; priceUnitsPerUsd: number },
): {
  amount: string;
  priceUsd: string;
  unitsPerUsd: string;
  configuredPriceUsd?: string;
} {
  const effective = Math.max(priceUsd, concordium.minPriceUsd);
  return {
    amount: toAtomicAmount(effective, concordium.priceUnitsPerUsd),
    priceUsd: String(effective),
    unitsPerUsd: String(concordium.priceUnitsPerUsd),
    ...(effective > priceUsd ? { configuredPriceUsd: String(priceUsd) } : {}),
  };
}

/** Micro-units as a decimal string of whole units, e.g. "591000" -> "0.591". */
export function formatMicro(amount: string): string {
  const value = BigInt(amount);
  const whole = value / 1_000_000n;
  const fraction = String(value % 1_000_000n)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}
