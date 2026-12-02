import { z } from 'zod';

// Emails are stored and compared in lowercase. Use this for every email that gets written.
export const emailSchema = z.string().trim().toLowerCase().email();
