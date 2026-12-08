import type {
  AdiabaticParams,
  EnergyPoint,
  WaveformSample,
} from './types.js';

const K_B = 1.380649e-23;
const LN2 = Math.LN2;

export const SKY130_DEFAULT_PARAMS: AdiabaticParams = {
  vdd: 1.8,
  vth: 0.45,
  capacitanceF: 20e-15,
  resistanceOhm: 2500,
  leakageCurrentA: 0.5e-9,
  activityFactor: 0.5,
  tempK: 300,
  gateCount: 1,
};

export const SCALED_22NM_PARAMS: AdiabaticParams = {
  vdd: 0.8,
  vth: 0.22,
  capacitanceF: 2e-15,
  resistanceOhm: 1200,
  leakageCurrentA: 2e-9,
  activityFactor: 0.5,
  tempK: 300,
  gateCount: 1,
};

export function computeLinearRampDissipation(
  capacitanceF: number,
  resistanceOhm: number,
  vdd: number,
  rampTimeS: number
): number {
  const stepEnergy = 0.5 * capacitanceF * vdd * vdd;
  if (rampTimeS <= 0) {
    return stepEnergy;
  }

  const tau = resistanceOhm * capacitanceF;
  if (tau <= 0) {
    return 0;
  }

  const T = rampTimeS;
  const ratio = tau / T;

  if (ratio > 1e6) {
    return stepEnergy;
  }
  if (ratio < 1e-6) {
    return ratio * capacitanceF * vdd * vdd;
  }

  const exp1 = Math.exp(-T / tau);
  const exp2 = Math.exp(-2 * T / tau);

  const integral = T - 2 * tau * (1 - exp1) + 0.5 * tau * (1 - exp2);
  const eRamp = capacitanceF * vdd * vdd * (tau / (T * T)) * integral;

  const vC_T = vdd * (1 - ratio * (1 - exp1));
  const eSettle = 0.5 * capacitanceF * (vdd - vC_T) * (vdd - vC_T);

  return eRamp + eSettle;
}

export function computeEnergyPoint(
  freqHz: number,
  params: AdiabaticParams
): EnergyPoint {
  const periodS = 1 / freqHz;
  const rampTimeS = periodS / 4;

  const eSingle = computeLinearRampDissipation(
    params.capacitanceF,
    params.resistanceOhm,
    params.vdd,
    rampTimeS
  );

  const eCycleAdiab = 2 * eSingle;
  const leakageJ = params.gateCount * ((params.leakageCurrentA * params.vdd) / freqHz);

  const cmosJ =
    params.gateCount * params.activityFactor * params.capacitanceF * params.vdd * params.vdd +
    leakageJ;
  const twoLalJ = params.gateCount * params.activityFactor * eCycleAdiab + leakageJ;

  const pfalThreshold = 0.5 * params.capacitanceF * params.vth * params.vth;
  const pfalSwitching = Math.min(
    params.capacitanceF * params.vdd * params.vdd,
    eCycleAdiab + pfalThreshold
  );
  const pfalJ = params.gateCount * params.activityFactor * pfalSwitching + leakageJ;

  const landauerJ = K_B * params.tempK * LN2;

  const savingRatio2Lal = twoLalJ > 0 ? cmosJ / twoLalJ : 1;
  const savingRatioPfal = pfalJ > 0 ? cmosJ / pfalJ : 1;

  return {
    freqHz,
    periodS,
    rampTimeS,
    cmosJ,
    pfalJ,
    twoLalJ,
    leakageJ,
    landauerJ,
    savingRatio2Lal,
    savingRatioPfal,
  };
}

export function computeEnergyCurve(
  params: AdiabaticParams,
  minFreqHz = 1e5,
  maxFreqHz = 1e9,
  numPoints = 65
): EnergyPoint[] {
  const points: EnergyPoint[] = [];
  const logMin = Math.log10(minFreqHz);
  const logMax = Math.log10(maxFreqHz);

  for (let i = 0; i < numPoints; i++) {
    const frac = numPoints === 1 ? 0 : i / (numPoints - 1);
    const freqHz = Math.pow(10, logMin + (logMax - logMin) * frac);
    points.push(computeEnergyPoint(freqHz, params));
  }

  return points;
}

function trapezoidalPhase(tNorm: number, phaseShift: number): number {
  const raw = (tNorm - phaseShift) % 1.0;
  const t = raw < 0 ? raw + 1.0 : raw;

  if (t < 0.25) {
    return t / 0.25;
  } else if (t < 0.5) {
    return 1.0;
  } else if (t < 0.75) {
    return (0.75 - t) / 0.25;
  } else {
    return 0.0;
  }
}

export function samplePowerClocks(
  freqHz: number,
  params: AdiabaticParams,
  samplesPerPeriod = 120
): WaveformSample[] {
  const periodS = 1 / freqHz;
  const totalTime = 1.5 * periodS;
  const numSamples = Math.round(samplesPerPeriod * 1.5);
  const dt = totalTime / numSamples;
  const tau = params.resistanceOhm * params.capacitanceF;

  const samples: WaveformSample[] = [];
  let vC = 0;

  for (let i = 0; i <= numSamples; i++) {
    const timeS = i * dt;
    const tNorm = timeS / periodS;

    const phi0 = trapezoidalPhase(tNorm, 0.0);
    const phi1 = trapezoidalPhase(tNorm, 0.25);
    const phi2 = trapezoidalPhase(tNorm, 0.5);
    const phi3 = trapezoidalPhase(tNorm, 0.75);

    const vSource = phi0 * params.vdd;
    const iLoad = (vSource - vC) / params.resistanceOhm;
    const pInst = iLoad * (vSource - vC);

    samples.push({
      tNorm,
      timeS,
      phi0: phi0 * params.vdd,
      phi1: phi1 * params.vdd,
      phi2: phi2 * params.vdd,
      phi3: phi3 * params.vdd,
      vOutAdiabatic: vC,
      vOutCmos: tNorm >= 0 && tNorm % 1.0 < 0.5 ? params.vdd : 0,
      iLoadAdiabaticA: iLoad,
      pInstAdiabaticW: pInst,
    });

    if (i < numSamples) {
      const subSteps = Math.max(4, Math.ceil(dt / (tau * 0.02)));
      const subDt = dt / subSteps;
      for (let s = 0; s < subSteps; s++) {
        const tSub = timeS + (s + 0.5) * subDt;
        const vSourceSub = trapezoidalPhase(tSub / periodS, 0.0) * params.vdd;
        const decay = Math.exp(-subDt / tau);
        vC = vSourceSub + (vC - vSourceSub) * decay;
      }
    }
  }

  return samples;
}
