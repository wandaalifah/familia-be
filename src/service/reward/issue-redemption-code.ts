import { InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { generateRedemptionCode } from './redemption-code';

const MAX_CODE_ATTEMPTS = 5;

// The code space is huge, so a clash is very unlikely; checking first keeps it from
// aborting the transaction on the unique index.
export const issueUniqueCode = async (tx: Prisma.TransactionClient): Promise<string> => {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRedemptionCode();
    const taken = await tx.redemption_history.findUnique({ where: { code }, select: { id: true } });
    if (!taken) return code;
  }
  throw new InternalServerErrorException('Could not generate a unique voucher code, please try again');
};
