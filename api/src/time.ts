// Time conversions shared by the API. An "epoch hour" is floor(unix ms / 3_600_000), i.e.
// hours since 1970-01-01T00:00Z. Ranges of epoch hours are inclusive of the first hour
// and exclusive of the last unless a name says otherwise.
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export const epochHourOf = (date: Date | number): number =>
  Math.floor((typeof date === "number" ? date : date.getTime()) / HOUR_MS);

export const dateOfEpochHour = (epochHour: number): Date => new Date(epochHour * HOUR_MS);

export const isoOfEpochHour = (epochHour: number): string => dateOfEpochHour(epochHour).toISOString();
