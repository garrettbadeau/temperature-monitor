// Pure heat-loss math (no database), so it can be tested on its own.
//
// For a window of windowHours whole hours ending at hour boundary `end`:
//   degree-hours = sum over hours of max(0, indoor_mean - outdoor_mean)   (floating base)
//   wood kWh     = loads * kg/load * kWh/kg * stove efficiency
//   UA           = wood kWh / degree-hours                                (kW per degree C)
// All hours are "epoch hours" (floor(unix_ms / 3_600_000)).

import { isoOfEpochHour } from "../time/time";

export type WoodConfig = {
  kgPerLoad: number;
  kwhPerKg: number; // fuel energy, HHV basis
  efficiency: number; // stove efficiency, HHV basis (0-1)
};

export type HeatLossWindow = {
  windowStart: string; // ISO, inclusive (hour start)
  windowEnd: string; // ISO, exclusive
  loads: number; // cold-starts + stokes in the window
  woodKwh: number; // delivered heat
  degreeHours: number;
  coverage: number; // fraction of hours that had both indoor and outdoor data
  indoorDeltaC: number | null; // indoor mean at end of window minus start (stored-heat check)
  steady: boolean; // |indoorDeltaC| <= steadyTolC
  ua: number | null; // kW/degC; null when coverage is too low or there are no degree-hours
  kwhPerDegreeDay: number | null; // 24 * UA: kWh per HDD with the floating base, in degC-days
  loadsPer100DegreeHours: number | null;
};

export type HeatLossInput = {
  windowHours: number;
  firstEndHour: number; // first window end (epoch hour)
  lastEndHour: number; // last window end (epoch hour), inclusive
  indoor: Map<number, number>; // epoch hour -> mean indoor degC
  outdoor: Map<number, number>; // epoch hour -> outdoor degC
  loadHours: number[]; // epoch hour of each fire event
  wood: WoodConfig;
  steadyTolC: number;
  minCoverage: number; // e.g. 0.8
};

const EDGE_HOURS = 2; // hours averaged at each end of a window for the stored-heat check

function meanOf(map: Map<number, number>, from: number, to: number): number | null {
  let sum = 0;
  let n = 0;
  for (let epochHour = from; epochHour < to; epochHour++) {
    const temperatureC = map.get(epochHour);
    if (temperatureC !== undefined) {
      sum += temperatureC;
      n++;
    }
  }
  return n ? sum / n : null;
}

export function computeHeatLoss(input: HeatLossInput): HeatLossWindow[] {
  const { windowHours, indoor, outdoor, wood, steadyTolC, minCoverage } = input;
  const deliveredKwhPerLoad = wood.kgPerLoad * wood.kwhPerKg * wood.efficiency;
  const loadHours = [...input.loadHours].sort((a, b) => a - b);
  const edge = Math.min(EDGE_HOURS, Math.max(1, Math.floor(windowHours / 4)));
  const out: HeatLossWindow[] = [];

  let lo = 0; // loadHours index of the first event with hour >= window start
  let hi = 0; // index of the first event with hour >= window end
  for (let end = input.firstEndHour; end <= input.lastEndHour; end++) {
    const start = end - windowHours;
    while (lo < loadHours.length && loadHours[lo] < start) lo++;
    if (hi < lo) hi = lo;
    while (hi < loadHours.length && loadHours[hi] < end) hi++;
    const loads = hi - lo;

    let degreeHours = 0;
    let covered = 0;
    for (let epochHour = start; epochHour < end; epochHour++) {
      const indoorC = indoor.get(epochHour);
      const outdoorC = outdoor.get(epochHour);
      if (indoorC === undefined || outdoorC === undefined) continue;
      degreeHours += Math.max(0, indoorC - outdoorC);
      covered++;
    }
    const coverage = covered / windowHours;

    const first = meanOf(indoor, start, start + edge);
    const last = meanOf(indoor, end - edge, end);
    const indoorDeltaC = first !== null && last !== null ? last - first : null;
    const woodKwh = loads * deliveredKwhPerLoad;
    const ok = coverage >= minCoverage && degreeHours > 0;
    const ua = ok ? woodKwh / degreeHours : null;

    out.push({
      windowStart: isoOfEpochHour(start),
      windowEnd: isoOfEpochHour(end),
      loads,
      woodKwh,
      degreeHours,
      coverage,
      indoorDeltaC,
      steady: indoorDeltaC !== null && Math.abs(indoorDeltaC) <= steadyTolC,
      ua,
      kwhPerDegreeDay: ua === null ? null : ua * 24,
      loadsPer100DegreeHours: ok ? (loads / degreeHours) * 100 : null,
    });
  }
  return out;
}
