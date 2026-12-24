import { listMedicalHistorySchema } from '../dto/list.dto';
import { buildMedicalHistoryWhere } from './list.job';

describe('medical history search', () => {
  it('accepts search_by=pet', () => {
    const parsed = listMedicalHistorySchema.safeParse({ search_by: 'pet', search: 'mochi' });

    expect(parsed.success).toBe(true);
  });

  it('matches only the pet name when search_by=pet', () => {
    const where = buildMedicalHistoryWhere({ search: 'Mochi', search_by: 'pet' });

    expect(where.AND).toEqual([{ pet: { name: { contains: 'Mochi', mode: 'insensitive' } } }]);
  });

  it('keeps matching a single column for the other search_by values', () => {
    const where = buildMedicalHistoryWhere({ search: 'flu', search_by: 'diagnosis' });

    expect(where.AND).toEqual([{ diagnosis: { contains: 'flu', mode: 'insensitive' } }]);
  });

  it('still searches every column, pet name included, without search_by', () => {
    const where = buildMedicalHistoryWhere({ search: 'mochi' });
    const [filter] = where.AND as { OR: unknown[] }[];

    expect(filter.OR).toContainEqual({ pet: { name: { contains: 'mochi', mode: 'insensitive' } } });
  });
});
