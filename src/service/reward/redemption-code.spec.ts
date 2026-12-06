import { CODE_ALPHABET, generateRedemptionCode, normalizeRedemptionCode } from './redemption-code';

describe('generateRedemptionCode', () => {
  it('builds a voucher code in the FVC-XXXX-XXXX format', () => {
    expect(generateRedemptionCode()).toMatch(/^FVC-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });

  it('never uses characters that look alike when read at the cashier', () => {
    expect(CODE_ALPHABET).not.toMatch(/[01IO]/);
    const codes = Array.from({ length: 300 }, () => generateRedemptionCode()).join('');

    expect(codes.replace(/FVC|-/g, '')).not.toMatch(/[01IO]/);
  });

  it('draws every character from the random source it is given', () => {
    const picks = [0, 1, 2, 3, 4, 5, 6, 7];
    const random = jest.fn((max: number) => {
      expect(max).toBe(CODE_ALPHABET.length);
      return picks.shift() ?? 0;
    });

    const code = generateRedemptionCode(random);

    expect(code).toBe(`FVC-${CODE_ALPHABET.slice(0, 4)}-${CODE_ALPHABET.slice(4, 8)}`);
    expect(random).toHaveBeenCalledTimes(8);
  });

  it('gives different codes on repeated calls', () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateRedemptionCode()));

    expect(codes.size).toBe(500);
  });
});

describe('normalizeRedemptionCode', () => {
  it('ignores case and surrounding spaces typed at the cashier', () => {
    expect(normalizeRedemptionCode('  fvc-7kq2-m9xa \n')).toBe('FVC-7KQ2-M9XA');
  });

  it('leaves an already normal code untouched', () => {
    expect(normalizeRedemptionCode('FVC-7KQ2-M9XA')).toBe('FVC-7KQ2-M9XA');
  });
});
