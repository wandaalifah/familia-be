import { MedicalRecordType, Prisma } from '@prisma/client';
import dayjs from 'dayjs';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CGetUpcomingDuesDto, MedicalHistoryWithPet } from '../dto/list.dto';
import { IGlobalPaginationDto } from '../../../common/dto/pagination.dto';
import { buildPagination } from '../../../common/helpers/pagination';
import { PET_WITH_OWNER_INCLUDE } from './list.job';
import {
  describeDueReminder,
  DueReminder,
  PetReminderHistory,
} from '../../notification/due-reminder-status';

export type UpcomingDue = MedicalHistoryWithPet & { reminder: DueReminder };

const REMINDER_RECORD_TYPES: MedicalRecordType[] = [
  MedicalRecordType.VACCINE,
  MedicalRecordType.DEWORMING,
  MedicalRecordType.RAWAT_JALAN,
  MedicalRecordType.RAWAT_INAP,
  MedicalRecordType.GROOMING,
];

// Attaches, to each due record, whether the owner was / will be notified about it
const attachReminders = async (
  prisma: PrismaService,
  records: MedicalHistoryWithPet[],
): Promise<UpcomingDue[]> => {
  if (records.length === 0) return [];
  const petIds = [...new Set(records.map((record) => record.petId))];

  const [history, sent] = await Promise.all([
    prisma.medical_history.findMany({
      where: { petId: { in: petIds }, type: { in: REMINDER_RECORD_TYPES } },
      select: {
        id: true,
        petId: true,
        type: true,
        vaccine_name: true,
        administered_at: true,
        next_due_date: true,
        discharged_at: true,
        pet: { select: { name: true, userId: true } },
      },
    }),
    prisma.notification_history.findMany({
      where: { petId: { in: petIds } },
      select: { petId: true, category: true, target_due_date: true },
    }),
  ]);

  const byPet = new Map<string, PetReminderHistory>();
  for (const row of history) {
    const entry = byPet.get(row.petId) ?? {
      vaccines: [],
      dewormings: [],
      followUps: [],
    };
    const base = {
      id: row.id,
      petId: row.petId,
      petName: row.pet.name,
      userId: row.pet.userId,
      administeredAt: row.administered_at,
    };
    if (row.type === MedicalRecordType.VACCINE) {
      if (row.vaccine_name) {
        entry.vaccines.push({
          ...base,
          vaccineName: row.vaccine_name,
          nextDueDate: row.next_due_date,
        });
      }
    } else if (row.type === MedicalRecordType.DEWORMING) {
      entry.dewormings.push(base);
    } else {
      entry.followUps.push({
        ...base,
        type: row.type,
        nextDueDate: row.next_due_date,
        dischargedAt: row.discharged_at,
      });
    }
    byPet.set(row.petId, entry);
  }

  const sentRows = sent.flatMap((row) =>
    row.petId
      ? [
          {
            petId: row.petId,
            category: row.category,
            targetDueDate: row.target_due_date,
          },
        ]
      : [],
  );
  const now = new Date();

  return records.map((record) => ({
    ...record,
    reminder: describeDueReminder(
      {
        id: record.id,
        petId: record.petId,
        type: record.type,
        administeredAt: record.administered_at,
        nextDueDate: record.next_due_date as Date,
      },
      byPet.get(record.petId) ?? {
        vaccines: [],
        dewormings: [],
        followUps: [],
      },
      sentRows,
      now,
    ),
  }));
};

// Records whose next_due_date falls within the next `days` days, soonest first.
export const JGetUpcomingDuesJob = async (
  prisma: PrismaService,
  query: CGetUpcomingDuesDto,
): Promise<{ data: UpcomingDue[]; pagination: IGlobalPaginationDto }> => {
  try {
    const { page, limit, days, type } = query;

    const now = new Date();
    const where: Prisma.medical_historyWhereInput = {
      next_due_date: { gte: now, lte: dayjs(now).add(days, 'day').toDate() },
      pet: { deleted_at: null },
      ...(type ? { type } : {}),
    };

    const [data, total] = await Promise.all([
      prisma.medical_history.findMany({
        where,
        orderBy: { next_due_date: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        include: PET_WITH_OWNER_INCLUDE,
      }),
      prisma.medical_history.count({ where }),
    ]);

    return {
      data: await attachReminders(prisma, data),
      pagination: buildPagination(page, limit, total),
    };
  } catch (error) {
    console.error('Error in JGetUpcomingDuesJob:', error);
    throw error;
  }
};
