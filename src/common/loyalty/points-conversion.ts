/** 1 point is worth Rp 1.000 of spend. */
export const POINT_VALUE_IDR = 1000;

/**
 * Converts a bill total (IDR) to loyalty points, rounded down.
 * e.g. Rp 145.000 -> 145 points, Rp 145.999 -> 145 points, Rp 999 -> 0 points.
 */
export const billToPoints = (totalBill: number): number => {
  if (!Number.isFinite(totalBill) || totalBill < 0) {
    throw new RangeError('Bill total must be a non-negative finite number');
  }
  return Math.floor(totalBill / POINT_VALUE_IDR);
};
