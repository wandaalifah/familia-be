import { billToPoints, POINT_VALUE_IDR } from './points-conversion';

describe('billToPoints', () => {
  it('converts Rp 145.000 to 145 points', () => {
    expect(billToPoints(145_000)).toBe(145);
  });

  it('rounds down partial points', () => {
    expect(billToPoints(145_999)).toBe(145);
  });

  it('returns 0 when the bill is below one point', () => {
    expect(billToPoints(999)).toBe(0);
    expect(billToPoints(0)).toBe(0);
  });

  it('maps tier spend boundaries to points', () => {
    expect(billToPoints(1_500_000)).toBe(1500);
    expect(billToPoints(5_000_000)).toBe(5000);
  });

  it('exposes the point value', () => {
    expect(POINT_VALUE_IDR).toBe(1000);
  });

  it.each([-1, NaN, Infinity])('throws for invalid bill %p', (value) => {
    expect(() => billToPoints(value)).toThrow(RangeError);
  });
});
