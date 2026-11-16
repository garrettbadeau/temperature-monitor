// Response shapes of GET /wood-forecast. The web app declares a matching subset in
// web/components/HeatLossPanels.tsx (the two packages build separately, so it can't import this).

export type Confidence = "ok" | "low";

/** UA measured from logged loads since the first fire. */
export type MeasuredUaEstimate = {
  ua: number | null; // kW/degC; null when there was too little overlapping indoor/outdoor data
  loads: number;
  spanHours: number;
  degreeHours: number;
  coverage: number;
  indoorDeltaC: number | null;
  steady: boolean;
  confidence: Confidence;
  confidenceNotes: string[];
};

/** UA supplied by the caller via ?ua=. */
export type OverriddenUaEstimate = {
  ua: number;
  override: true;
  confidence: "ok";
  confidenceNotes: string[];
};

export type UaEstimate = MeasuredUaEstimate | OverriddenUaEstimate;

export type Forecast = {
  runOut: string | null; // ISO; null when the wood lasts past the season end
  runOutEarliest: string | null;
  runOutLatest: string | null;
  uaSpread: number;
  seasonCords: number;
  cordsLeftAtSeasonEnd: number;
  missingHours: number;
  daily: { t: string; remainingCords: number }[];
};

export type WoodForecastResponse = {
  assumptions: {
    cordsPurchased: number;
    kgPerCord: number;
    kwhPerCordDelivered: number;
    targetTempF: number;
    targetTempC: number;
    seasonEnd: string;
  };
  used: { loads: number; kg: number; cords: number };
  remaining: { cords: number; kg: number; kwh: number };
} & (
  | { estimate: UaEstimate; forecast: Forecast; reason?: undefined }
  | { estimate: UaEstimate | null; forecast: null; reason: string }
);
