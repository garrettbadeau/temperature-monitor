// Pure wood-runout math (no database).
//
// Heat needed in an hour = UA * max(0, target - outdoor). Summing over the rest of the
// heating season gives cumulative degree-hours; UA scales that into kWh, so the run-out
// time for any UA is just where cumulative degree-hours reach remainingKwh / UA.
// "Outdoor" for each future hour is last year's temperature for the same calendar hour.

import { dateOfEpochHour, epochHourOf, isoOfEpochHour } from "../time/time";

export function shiftBackOneYear(epochHour: number): number {
  const date = dateOfEpochHour(epochHour);
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  return epochHourOf(date);
}

// cumulative[i] = degree-hours accumulated through the end of hour (startHour + i).
// Hours missing from `historical` reuse the previous hour's temperature.
export function cumulativeDegreeHours(
  startHour: number,
  endHour: number,
  targetC: number,
  historical: Map<number, number>,
): { cum: Float64Array; missingHours: number } {
  const n = Math.max(0, endHour - startHour);
  const cum = new Float64Array(n); // cum[i]: through the end of hour startHour + i
  let total = 0;
  let missingHours = 0;
  let last: number | undefined; // most recent known temperature
  for (let i = 0; i < n; i++) {
    let temperatureC = historical.get(shiftBackOneYear(startHour + i));
    if (temperatureC === undefined) {
      missingHours++;
      temperatureC = last;
    } else {
      last = temperatureC;
    }
    if (temperatureC !== undefined) total += Math.max(0, targetC - temperatureC);
    cum[i] = total;
  }
  return { cum, missingHours };
}

// Epoch hour (fractional) at which `kwhNeeded` of heat has been used, or null if the
// supply lasts through the whole simulated period.
export function runOutHour(cum: Float64Array, startHour: number, kwhNeeded: number, ua: number): number | null {
  if (kwhNeeded <= 0) return startHour;
  const targetDegreeHours = kwhNeeded / ua;
  if (cum.length === 0 || cum[cum.length - 1] < targetDegreeHours) return null;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] >= targetDegreeHours) hi = mid;
    else lo = mid + 1;
  }
  const before = lo === 0 ? 0 : cum[lo - 1];
  const dh = cum[lo] - before;
  return startHour + lo + (dh > 0 ? (targetDegreeHours - before) / dh : 1);
}

// Wood remaining (in cords) at the start of the period and after each full day.
export function dailyRemainingCords(
  cum: Float64Array,
  startHour: number,
  ua: number,
  remainingKwh: number,
  deliveredKwhPerCord: number,
): { t: string; remainingCords: number }[] {
  const out: { t: string; remainingCords: number }[] = [];
  // `t` is the point's ISO timestamp (kept short: it is part of the JSON the web app reads).
  const point = (hoursElapsed: number, usedDegreeHours: number) =>
    out.push({
      t: isoOfEpochHour(startHour + hoursElapsed),
      remainingCords: Math.max(0, remainingKwh - ua * usedDegreeHours) / deliveredKwhPerCord,
    });
  point(0, 0);
  for (let h = 24; h <= cum.length; h += 24) point(h, cum[h - 1]);
  if (cum.length % 24 !== 0 && cum.length > 0) point(cum.length, cum[cum.length - 1]);
  return out;
}

// June 1 (00:00 UTC) that ends the heating season, as an epoch hour: the next one after `now`.
export function seasonEndHour(now: Date): number {
  let year = now.getUTCFullYear();
  if (now.getTime() >= Date.UTC(year, 5, 1)) year++;
  return epochHourOf(Date.UTC(year, 5, 1));
}
