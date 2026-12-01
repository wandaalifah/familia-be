import { getSeasonYear, SEASON_TIME_ZONE } from '../points/jobs/reset-seasonal.job';

// Covers the scheduled run, its backup, and a manual re-run if both were missed
const RESET_WINDOW_LAST_DAY = 7;

// The season to reset: last year, but only during 1-7 January (Jakarta). Null otherwise,
// so a stray call in the middle of a year cannot zero everyone's seasonal points.
export const getEndedSeasonYear = (now: Date = new Date()): number | null => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SEASON_TIME_ZONE,
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now);
  const read = (type: 'month' | 'day') => Number(parts.find((part) => part.type === type)?.value);

  const isInWindow = read('month') === 1 && read('day') <= RESET_WINDOW_LAST_DAY;
  return isInWindow ? getSeasonYear(now) - 1 : null;
};
