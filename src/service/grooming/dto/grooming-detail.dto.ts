import { z } from 'zod';
import {
  CoatCondition,
  EarCondition,
  EyeCondition,
  GroomingTreatment,
  NailCondition,
  TeethCondition,
} from '@prisma/client';

export const MIN_GROOMING_SCORE = 1;
export const MAX_GROOMING_SCORE = 5; // best
const MAX_INTERVAL_WEEKS = 52;

// Labels as printed on the report card. Record<> makes a new enum value fail to compile until labelled.
const LABELS = {
  ears: {
    CLEAN: 'Clean',
    HAIRY: 'Hairy',
    WAXY: 'Waxy',
    DIRTY: 'Dirty',
    SEE_VET: 'Should see vet',
  } satisfies Record<EarCondition, string>,
  coat: {
    SILKY_SMOOTH: 'Silky smooth',
    DRY: 'Dry',
    GREASY: 'Greasy',
    TANGLED: 'Tangled',
    MATTED: 'Matted',
  } satisfies Record<CoatCondition, string>,
  eyes: {
    PERFECT: 'Perfect',
    LITTLE_IRRITATED: 'Little irritated',
    GOOPY: 'Goopy',
    SEE_VET: 'Should see vet',
  } satisfies Record<EyeCondition, string>,
  nails: {
    PERFECT: 'Perfect',
    LONG: 'Long',
    SHARP: 'Sharp',
    OTHER: 'Other',
  } satisfies Record<NailCondition, string>,
  teeth: {
    PERFECT: 'Perfect',
    LITTLE_TARTAR: 'A little tartar',
    SEE_VET: 'Should see vet',
  } satisfies Record<TeethCondition, string>,
  treatments: {
    BATH: 'Bath',
    HAIRCUT: 'Haircut',
    EAR_CLEANING: 'Ear cleaning',
    TEETH_BRUSHING: 'Teeth brushing',
    ANAL_GLAND_EXPRESSION: 'Anal gland expression',
    NAIL_TRIMMING: 'Nail trimming',
    PAW_TRIM: 'Paw trim',
    VITAMIN: 'Vitamin',
    OTHER: 'Other',
  } satisfies Record<GroomingTreatment, string>,
};

// "All good" ticks: they cannot be combined with another tick in the same checklist
const EXCLUSIVE_VALUES = {
  ears: 'CLEAN',
  coat: 'SILKY_SMOOTH',
  eyes: 'PERFECT',
  nails: 'PERFECT',
  teeth: 'PERFECT',
} as const;

type ChecklistName = keyof typeof LABELS;

const toOptions = (name: ChecklistName) =>
  Object.entries(LABELS[name]).map(([value, label]) => ({
    value,
    label,
    exclusive: (EXCLUSIVE_VALUES as Partial<Record<ChecklistName, string>>)[name] === value,
  }));

export const GROOMING_OPTIONS = {
  score: { min: MIN_GROOMING_SCORE, max: MAX_GROOMING_SCORE },
  ears: toOptions('ears'),
  coat: toOptions('coat'),
  eyes: toOptions('eyes'),
  nails: toOptions('nails'),
  teeth: toOptions('teeth'),
  treatments: toOptions('treatments'),
};

const score = z.number().int().min(MIN_GROOMING_SCORE).max(MAX_GROOMING_SCORE);

const checklist = <T extends Record<string, string>>(values: T) =>
  z
    .array(z.enum(values))
    .refine((ticks) => new Set(ticks).size === ticks.length, 'Values must not repeat')
    .default([]);

const optionalText = z.string().trim().min(1).nullable().default(null);

// Always a complete report: on update it replaces the stored one
export const groomingDetailSchema = z
  .object({
    groomer_name: z.string().trim().min(1),
    grade: score,
    mood: score,
    ears: checklist(EarCondition),
    coat: checklist(CoatCondition),
    eyes: checklist(EyeCondition),
    nails: checklist(NailCondition),
    nails_other: optionalText,
    teeth: checklist(TeethCondition),
    treatments: checklist(GroomingTreatment),
    treatment_other: optionalText,
    recommended_interval_weeks: z
      .number()
      .int()
      .min(1)
      .max(MAX_INTERVAL_WEEKS)
      .nullable()
      .default(null),
  })
  .superRefine((data, ctx) => {
    const addIssue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    for (const [name, exclusive] of Object.entries(EXCLUSIVE_VALUES)) {
      const ticks: string[] = data[name as keyof typeof EXCLUSIVE_VALUES];
      if (ticks.length > 1 && ticks.includes(exclusive)) {
        addIssue(name, `${exclusive} cannot be combined with other values`);
      }
    }

    const otherPairs = [
      { ticks: data.nails as string[], list: 'nails', text: 'nails_other' as const },
      { ticks: data.treatments as string[], list: 'treatments', text: 'treatment_other' as const },
    ];
    for (const { ticks, list, text } of otherPairs) {
      if (ticks.includes('OTHER') !== Boolean(data[text])) {
        addIssue(text, `${text} is required with OTHER in ${list}, and only allowed with it`);
      }
    }
  });

export type GroomingDetailInput = z.infer<typeof groomingDetailSchema>;
