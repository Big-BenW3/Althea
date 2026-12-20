/** Date helpers. All dates are plain calendar dates handled in UTC. */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** True when the three parts form a real calendar date (rejects 31 Feb and the like). */
function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Converts the date formats identity providers return into YYYY-MM-DD.
 * Accepts "1997-05-16", "1997-05-16T00:00:00" and "16-May-1997".
 * Returns null for anything else, so the caller can fail closed.
 */
export function normaliseDate(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();

  let year: number, month: number, day: number;

  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
  const named = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(text);

  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (named) {
    const monthIndex = MONTHS.indexOf(named[2]!.toLowerCase());
    if (monthIndex === -1) return null;
    [year, month, day] = [Number(named[3]), monthIndex + 1, Number(named[1])];
  } else {
    return null;
  }

  if (!isRealDate(year, month, day)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Whole years from a YYYY-MM-DD date of birth to `today`. */
export function ageInYears(dateOfBirth: string, today: Date = new Date()): number {
  const [year, month, day] = dateOfBirth.split("-").map(Number) as [number, number, number];
  let age = today.getUTCFullYear() - year;
  const birthdayPassed =
    today.getUTCMonth() + 1 > month ||
    (today.getUTCMonth() + 1 === month && today.getUTCDate() >= day);
  if (!birthdayPassed) age -= 1;
  return age;
}
