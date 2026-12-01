import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';

const MIN_CRON_SECRET_LENGTH = 16;

// Hashing gives both sides the same length, which timingSafeEqual requires
const digest = (value: string) => createHash('sha256').update(value).digest();

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Without a usable secret the
// routes stay closed; the rest of the app is unaffected.
@Injectable()
export class CronSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const secret = process.env.CRON_SECRET;
    const { headers } = context.switchToHttp().getRequest();

    if (
      !secret ||
      secret.length < MIN_CRON_SECRET_LENGTH ||
      !timingSafeEqual(digest(headers.authorization ?? ''), digest(`Bearer ${secret}`))
    ) {
      throw new UnauthorizedException('Invalid cron credentials');
    }

    return true;
  }
}
