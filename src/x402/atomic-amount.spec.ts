import { toAtomicAmount } from './atomic-amount';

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
