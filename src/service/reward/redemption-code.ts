import { randomInt } from 'node:crypto';

// No I, O, 0 or 1: a code read aloud or typed at the cashier must not be ambiguous
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const CODE_PREFIX = 'FVC';
const CODE_GROUPS = 2;
const CODE_GROUP_LENGTH = 4;

const cryptoRandomIndex = (max: number): number => randomInt(max);

/** Voucher code shown to the cashier, e.g. FVC-7KQ2-M9XA. */
export const generateRedemptionCode = (
  randomIndex: (max: number) => number = cryptoRandomIndex,
): string => {
  const groups = Array.from({ length: CODE_GROUPS }, () =>
    Array.from(
      { length: CODE_GROUP_LENGTH },
      () => CODE_ALPHABET[randomIndex(CODE_ALPHABET.length)],
    ).join(''),
  );
  return [CODE_PREFIX, ...groups].join('-');
};

/** Codes are matched as stored (upper case); the cashier may type them in any case. */
export const normalizeRedemptionCode = (input: string): string => input.trim().toUpperCase();
