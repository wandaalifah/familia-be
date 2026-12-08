import { Prisma } from '@prisma/client';

// What the customer sees of a pet: its own fields plus totals taken from its records.
// The records themselves are fetched per pet (medical records / vaccines endpoints).
export type UserPetSummary = Prisma.petGetPayload<{
  select: {
    id: true;
    name: true;
    species: true;
    breed: true;
    birth_date: true;
    is_neutered: true;
    avatar: true;
    created_at: true;
    updated_at: true;
  };
}> & {
  last_visit_at: Date | null;
  latest_weight: number | null;
  records_count: number;
  vaccines_count: number;
};
