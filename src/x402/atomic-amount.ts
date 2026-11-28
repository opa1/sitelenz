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
