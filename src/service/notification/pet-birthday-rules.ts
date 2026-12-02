import dayjs, { Dayjs } from 'dayjs';
import { REMINDER_TIME_ZONE } from './reminder-rules';

// A missed cron run is made up for on the next ones; the notification's unique key
// and the gift's transaction make sure nobody is celebrated twice.
export const BIRTHDAY_CATCH_UP_DAYS = 2;

export interface PetBirthdayRow {
  id: string;
  name: string;
  userId: string;
  birthDate: Date;
  membershipId: string | null;
  // Points of the owner's tier; null when there is no tier or the tier has no gift
  giftPoints: number | null;
}

export interface BirthdayCelebration {
  pet: PetBirthdayRow;
  age: number;
  // Calendar year in Jakarta, not UTC: 1 January 00:00 WIB is still 31 December in UTC
  year: number;
  // Start of the birthday (Jakarta); the notification's due date
  birthdayDate: Date;
}

const inJakarta = (date: Date): Dayjs => dayjs(date).tz(REMINDER_TIME_ZONE);

const isLeapYear = (year: number): boolean => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

// 29 February is celebrated on 28 February in years without one
const isBirthdayOn = (birth: Dayjs, day: Dayjs): boolean => {
  const month = birth.month();
  const dayOfMonth =
    month === 1 && birth.date() === 29 && !isLeapYear(day.year()) ? 28 : birth.date();
  return month === day.month() && dayOfMonth === day.date();
};

export const findBirthdayCelebrations = (
  pets: PetBirthdayRow[],
  now: Date,
): BirthdayCelebration[] => {
  const today = inJakarta(now).startOf('day');
  const days = Array.from({ length: BIRTHDAY_CATCH_UP_DAYS + 1 }, (_, index) =>
    today.subtract(index, 'day'),
  );

  return days.flatMap((day) =>
    pets.flatMap((pet) => {
      const birth = inJakarta(pet.birthDate);
      const age = day.year() - birth.year();
      // A pet born this year has no birthday yet
      if (age < 1 || !isBirthdayOn(birth, day)) return [];
      return [{ pet, age, year: day.year(), birthdayDate: day.toDate() }];
    }),
  );
};
