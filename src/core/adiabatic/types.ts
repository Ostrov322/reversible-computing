export interface AdiabaticParams {
  vdd: number;
  vth: number;
  capacitanceF: number;
  resistanceOhm: number;
  leakageCurrentA: number;
  activityFactor: number;
  tempK: number;
  gateCount: number;
}

export interface EnergyPoint {
  freqHz: number;
  periodS: number;
  rampTimeS: number;
  cmosJ: number;
  pfalJ: number;
  twoLalJ: number;
  leakageJ: number;
  landauerJ: number;
  savingRatio2Lal: number;
  savingRatioPfal: number;
}

export interface WaveformSample {
  tNorm: number;
  timeS: number;
  phi0: number;
  phi1: number;
  phi2: number;
  phi3: number;
  vOutAdiabatic: number;
  vOutCmos: number;
  iLoadAdiabaticA: number;
  pInstAdiabaticW: number;
}

export interface MeasuredBenchmarkPoint {
  freqHz: number;
  cmosJ?: number;
  pfalJ?: number;
  twoLalJ?: number;
}

export interface MeasuredBenchmarkDataset {
  source: string;
  pdk: string;
  nodeName: string;
  vdd: number;
  points: MeasuredBenchmarkPoint[];
}