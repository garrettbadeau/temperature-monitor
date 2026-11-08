// Pure wood-runout math (no database).
//
// Heat needed in an hour = UA * max(0, target - outdoor). Summing over the rest of the
// heating season gives cumulative degree-hours; UA scales that into kWh, so the run-out
// time for any UA is just where cumulative degree-hours reach remainingKwh / UA.
// "Outdoor" for each future hour is last year's temperature for the same calendar hour.

const HOUR_MS = 3600_000;

export function shiftBackOneYear(epochHour: number): number {
  const d = new Date(epochHour * HOUR_MS);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return Math.floor(d.getTime() / HOUR_MS);
}

// cum[i] = degree-hours accumulated through the end of hour (startHour + i).
// Hours missing from `historical` reuse the previous hour's temperature.
export function cumulativeDegreeHours(
  startHour: number,
  endHour: number,
  targetC: number,
  historical: Map<number, number>,
): { cum: Float64Array; missingHours: number } {
  const n = Math.max(0, endHour - startHour);
  const cum = new Float64Array(n);
  let total = 0;
  let missingHours = 0;
  let last: number | undefined;
  for (let i = 0; i < n; i++) {
    let t = historical.get(shiftBackOneYear(startHour + i));
    if (t === undefined) {
      missingHours++;
      t = last;
    } else {
      last = t;
    }
    if (t !== undefined) total += Math.max(0, targetC - t);
    cum[i] = total;
  }
  return { cum, missingHours };
}

// Epoch hour (fractional) at which `kwhNeeded` of heat has been used, or null if the
// supply lasts through the whole simulated period.
export function runOutHour(cum: Float64Array, startHour: number, kwhNeeded: number, ua: number): number | null {
  if (kwhNeeded <= 0) return startHour;
  const target = kwhNeeded / ua; // degree-hours
  if (cum.length === 0 || cum[cum.length - 1] < target) return null;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] >= target) hi = mid;
    else lo = mid + 1;
  }
  const before = lo === 0 ? 0 : cum[lo - 1];
  const dh = cum[lo] - before;
  return startHour + lo + (dh > 0 ? (target - before) / dh : 1);
}

// Wood remaining (in cords) at the start of the period and after each full day.
export function dailyRemainingCords(
  cum: Float64Array,
  startHour: number,
  ua: number,
  remainingKwh: number,
  kwhPerCord: number,
): { t: string; remainingCords: number }[] {
  const out: { t: string; remainingCords: number }[] = [];
  const point = (hours: number, usedDh: number) =>
    out.push({
      t: new Date((startHour + hours) * HOUR_MS).toISOString(),
      remainingCords: Math.max(0, remainingKwh - ua * usedDh) / kwhPerCord,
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
  return Date.UTC(year, 5, 1) / HOUR_MS;
}
