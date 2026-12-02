import { Prisma, PrismaClient } from '@prisma/client';
import { billToPoints } from '../../src/common/loyalty/points-conversion';

interface TierBenefit {
  code: string;
  label: string;
  // Rupiah value of a reward/voucher, when it has one
  amount_idr?: number;
  // Percentage discount, when it has one
  discount_percent?: number;
  // How often the benefit can be used, e.g. "monthly", "yearly", "once"
  frequency?: string;
}

interface TierSeed {
  name: string;
  description: string;
  level: number;
  // Seasonal spend (IDR) needed to reach the tier; converted to points on seed
  min_spend_idr: number;
  // Points given on a pet's birthday (1 point = Rp 100 of reward value)
  pet_birthday_gift_points: number;
  benefits: TierBenefit[];
}

const BRONZE_BENEFITS: TierBenefit[] = [
  { code: 'owner_pet_profile', label: 'Owner profile and multiple pets' },
  { code: 'visit_history', label: 'Visit history' },
  { code: 'vaccine_history', label: 'Vaccine history' },
  { code: 'health_reminder', label: 'Health reminder' },
  { code: 'online_reservation', label: 'Online reservation' },
  {
    code: 'bronze_birthday_reward',
    label: 'Bronze birthday reward',
    amount_idr: 10_000,
  },
];

const SILVER_BENEFITS: TierBenefit[] = [
  ...BRONZE_BENEFITS,
  {
    code: 'service_discount',
    label: '5% off selected service',
    discount_percent: 5,
  },
  {
    code: 'pet_birthday_reward',
    label: 'Pet birthday reward',
    amount_idr: 25_000,
  },
  {
    code: 'silver_welcome_reward',
    label: 'Silver welcome reward',
    amount_idr: 25_000,
  },
];

const GOLD_BENEFITS: TierBenefit[] = [
  ...BRONZE_BENEFITS,
  {
    code: 'service_discount',
    label: '10% off selected service',
    discount_percent: 10,
  },
  {
    code: 'gold_birthday_reward',
    label:
      'Gold birthday reward + little treatment (nail trim, ear cleaning, dry grooming)',
    amount_idr: 50_000,
  },
  {
    code: 'gold_grooming_offer',
    label: '15% off grooming',
    discount_percent: 15,
    frequency: 'monthly',
  },
  {
    code: 'gold_annual_wellness_check',
    label: '1x annual wellness check',
    frequency: 'yearly',
  },
  {
    code: 'gold_sterilization_voucher',
    label: 'Sterilization voucher for normal sterilization',
    amount_idr: 50_000,
  },
  {
    code: 'gold_thursday_sterilization_stay',
    label: '1 day inpatient voucher for Thursday sterilization',
  },
  {
    code: 'gold_free_cat_sterilization',
    label: '1x free cat sterilization voucher',
    frequency: 'once',
  },
  {
    code: 'gold_welcome_reward',
    label: 'Gold welcome reward',
    amount_idr: 50_000,
  },
];

export const TIER_SEEDS: TierSeed[] = [
  {
    name: 'Bronze',
    description: 'stay connected with your familia',
    level: 1,
    min_spend_idr: 0,
    pet_birthday_gift_points: 150,
    benefits: BRONZE_BENEFITS,
  },
  {
    name: 'Silver',
    description: 'Get more from every visit',
    level: 2,
    min_spend_idr: 1_500_000,
    pet_birthday_gift_points: 250,
    benefits: SILVER_BENEFITS,
  },
  {
    name: 'Gold',
    description: 'Our most valued familia',
    level: 3,
    min_spend_idr: 5_000_000,
    pet_birthday_gift_points: 500,
    benefits: GOLD_BENEFITS,
  },
];

// Idempotent: upserts by the unique tier name, so re-running never duplicates rows.
export async function seedTiers(prisma: PrismaClient): Promise<void> {
  for (const tier of TIER_SEEDS) {
    const data = {
      description: tier.description,
      level: tier.level,
      required_points: billToPoints(tier.min_spend_idr),
      pet_birthday_gift_points: tier.pet_birthday_gift_points,
      benefits: tier.benefits as unknown as Prisma.InputJsonValue,
    };
    await prisma.tiers.upsert({
      where: { name: tier.name },
      create: { name: tier.name, ...data },
      update: data,
    });
  }
  console.log(`Seed complete: ${TIER_SEEDS.length} tiers upserted`);
}
