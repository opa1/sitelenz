import {
  concordiumAmount,
  concordiumQuote,
  formatMicro,
  toAtomicAmount,
} from './atomic-amount';

describe('toAtomicAmount', () => {
  it.each([
    [0.01, 100_000_000, '1000000'],
    [0.07, 100_000_000, '7000000'],
    [2, 100_000_000, '200000000'],
    [0.07, 100, '7'],
    [0.015, 100, '2'],
  ])('$%d at %d units per USD is %s', (price, units, expected) => {
    expect(toAtomicAmount(price, units)).toBe(expected);
  });

  it.each([
    [0, 100],
    [-1, 100],
    [0.01, 0],
    [NaN, 100],
    [1e12, 1e12],
  ])('rejects price %d at %d units', (price, units) => {
    expect(() => toAtomicAmount(price, units)).toThrow(/positive integer/);
  });
});

describe('concordiumAmount', () => {
  const units = 394_000_000;
  it.each([
    ['no floor', 0.002, 0, '788000'],
    ['a floor below the price', 0.8, 0.035, '315200000'],
    ['a floor above the price', 0.002, 0.035, '13790000'],
    ['a price equal to the floor', 0.035, 0.035, '13790000'],
  ])('%s', (_label, price, floor, expected) => {
    expect(
      concordiumAmount(price, { minPriceUsd: floor, priceUnitsPerUsd: units }),
    ).toBe(expected);
  });
});

describe('formatMicro', () => {
  it.each([
    ['788000', '0.788'],
    ['13790000', '13.79'],
    ['315200000', '315.2'],
    ['1000000', '1'],
    ['1', '0.000001'],
  ])('%s is %s', (micro, expected) => {
    expect(formatMicro(micro)).toBe(expected);
  });
});

describe('concordiumQuote', () => {
  const rate = { priceUnitsPerUsd: 394_000_000 };
  it('gives the amount with the USD price and the rate it comes from', () => {
    expect(concordiumQuote(0.002, { ...rate, minPriceUsd: 0 })).toEqual({
      amount: '788000',
      priceUsd: '0.002',
      unitsPerUsd: '394000000',
    });
  });
  it('shows the configured price too when a floor raised it', () => {
    expect(concordiumQuote(0.002, { ...rate, minPriceUsd: 0.035 })).toEqual({
      amount: '13790000',
      priceUsd: '0.035',
      unitsPerUsd: '394000000',
      configuredPriceUsd: '0.002',
    });
  });
  it('leaves it out when the price is at or above the floor', () => {
    expect(concordiumQuote(0.8, { ...rate, minPriceUsd: 0.035 })).toEqual({
      amount: '315200000',
      priceUsd: '0.8',
      unitsPerUsd: '394000000',
    });
  });
});
