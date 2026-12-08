import { describe, it, expect } from 'vitest';
import {
  SKY130_DEFAULT_PARAMS,
  SCALED_22NM_PARAMS,
  computeLinearRampDissipation,
  computeEnergyPoint,
  computeEnergyCurve,
  samplePowerClocks,
} from '../src/core/adiabatic/index.js';
import type { AdiabaticParams, MeasuredBenchmarkDataset } from '../src/core/adiabatic/types.js';
import sky130Raw from '../src/data/sky130_half_adder.json';

const SKY130_DATA = sky130Raw as MeasuredBenchmarkDataset;

const K_B = 1.380649e-23;
const LN2 = Math.LN2;

describe('RC Ramp Dissipation', () => {
  it('should approach 0.5 * C * Vdd^2 as T -> 0', () => {
    const C = 20e-15;
    const R = 2500;
    const Vdd = 1.8;
    const expected = 0.5 * C * Vdd * Vdd;

    const e = computeLinearRampDissipation(C, R, Vdd, 1e-16);
    const relErr = Math.abs(e - expected) / expected;
    expect(relErr).toBeLessThan(1e-3);
  });

  it('should approach (tau/T) * C * Vdd^2 as T >> tau', () => {
    const C = 20e-15;
    const R = 2500;
    const Vdd = 1.8;
    const tau = R * C;
    const T = 1e-6;
    const expected = (tau / T) * C * Vdd * Vdd;

    const e = computeLinearRampDissipation(C, R, Vdd, T);
    const relErr = Math.abs(e - expected) / expected;
    expect(relErr).toBeLessThan(1e-3);
  });

  it('should be positive and monotonic in T', () => {
    const C = 20e-15;
    const R = 2500;
    const Vdd = 1.8;

    const e1 = computeLinearRampDissipation(C, R, Vdd, 1e-12);
    const e2 = computeLinearRampDissipation(C, R, Vdd, 1e-9);
    const e3 = computeLinearRampDissipation(C, R, Vdd, 1e-6);

    expect(e1).toBeGreaterThan(0);
    expect(e2).toBeGreaterThan(0);
    expect(e3).toBeGreaterThan(0);
    expect(e1).toBeGreaterThan(e2);
    expect(e2).toBeGreaterThan(e3);
  });

  it('should return instantaneous step limit 0.5 * C * Vdd^2 when T = 0', () => {
    const C = 20e-15;
    const Vdd = 1.8;
    const e = computeLinearRampDissipation(C, 2500, Vdd, 0);
    expect(e).toBeCloseTo(0.5 * C * Vdd * Vdd, 18);
  });
});

describe('Energy Curve', () => {
  const params: AdiabaticParams = {
    ...SKY130_DEFAULT_PARAMS,
    leakageCurrentA: 0,
    gateCount: 1,
  };

  it('should generate requested number of points and single point calculation', () => {
    const curve = computeEnergyCurve(params, 1e5, 1e9, 65);
    expect(curve.length).toBe(65);
    const pt = computeEnergyPoint(1e7, params);
    expect(pt.freqHz).toBe(1e7);
    expect(pt.savingRatio2Lal).toBeGreaterThan(10);
  });

  it('should have energy hierarchy at 10 MHz: landauer < 2LAL < PFAL < CMOS', () => {
    const point = computeEnergyPoint(1e7, params);
    expect(point.landauerJ).toBeLessThan(point.twoLalJ);
    expect(point.twoLalJ).toBeLessThan(point.pfalJ);
    expect(point.pfalJ).toBeLessThan(point.cmosJ);
  });

  it('should have savingRatio > 1 for 2LAL and PFAL at low frequency', () => {
    const point = computeEnergyPoint(1e5, params);
    expect(point.savingRatio2Lal).toBeGreaterThan(100);
    expect(point.savingRatioPfal).toBeGreaterThan(10);
  });

  it('should have PFAL threshold floor > 2LAL at 100 kHz - 1 MHz', () => {
    const curve = computeEnergyCurve(params, 1e5, 1e6, 17);
    for (const point of curve) {
      expect(point.pfalJ).toBeGreaterThan(point.twoLalJ);
    }
  });
});

describe('Leakage U-shape', () => {
  it('should show U-shaped total energy curve for 2LAL with leakage minimum inside sweep', () => {
    const params: AdiabaticParams = {
      ...SKY130_DEFAULT_PARAMS,
      leakageCurrentA: 5e-9,
      gateCount: 1,
    };

    const curve = computeEnergyCurve(params, 1e4, 1e9, 81);

    let minTwoLal = Infinity;
    let minIdx = -1;
    for (let i = 0; i < curve.length; i++) {
      if (curve[i].twoLalJ < minTwoLal) {
        minTwoLal = curve[i].twoLalJ;
        minIdx = i;
      }
    }

    expect(minIdx).toBeGreaterThan(0);
    expect(minIdx).toBeLessThan(curve.length - 1);
  });
});

describe('4-Phase Power Clocks', () => {
  it('should have correct 90-degree phase shifts across 1.5 cycles', () => {
    const params = SKY130_DEFAULT_PARAMS;
    const samples = samplePowerClocks(1e6, params, 120);

    expect(samples.length).toBe(181);

    // At tNorm=0.375, phi0 is in mid HOLD (Vdd), phi1 is in mid EVAL (0.5*Vdd),
    // phi2 is at 0, phi3 is in mid RECOVER (0.5*Vdd)
    const sample = samples.find((s) => Math.abs(s.tNorm - 0.375) < 1e-6);
    expect(sample).toBeDefined();
    if (sample) {
      expect(sample.phi0).toBeCloseTo(params.vdd, 5);
      expect(sample.phi1).toBeCloseTo(0.5 * params.vdd, 5);
      expect(sample.phi2).toBeCloseTo(0, 5);
      expect(sample.phi3).toBeCloseTo(0.5 * params.vdd, 5);
    }
  });

  it('should show positive current on EVAL [0,0.25] and negative current during RECOVER [0.5,0.75]', () => {
    const params = SKY130_DEFAULT_PARAMS;
    const samples = samplePowerClocks(1e6, params, 120);

    const evalSamples = samples.filter((s) => s.tNorm > 0.05 && s.tNorm < 0.24);
    const recoverSamples = samples.filter((s) => s.tNorm > 0.55 && s.tNorm < 0.74);

    expect(evalSamples.some((s) => s.iLoadAdiabaticA > 0)).toBe(true);
    expect(recoverSamples.some((s) => s.iLoadAdiabaticA < 0)).toBe(true);
  });

  it('should show RC lag at high frequency (1 GHz)', () => {
    const params = SKY130_DEFAULT_PARAMS;
    const samples = samplePowerClocks(1e9, params, 120);

    const peakSample = samples.find((s) => Math.abs(s.tNorm - 0.25) < 0.01);
    expect(peakSample).toBeDefined();
    if (peakSample) {
      expect(peakSample.vOutAdiabatic).toBeLessThan(params.vdd * 0.95);
    }
  });
});

describe('Landauer Limit', () => {
  it('should match kT ln 2 at 300K (~2.87e-21 J)', () => {
    const pt = computeEnergyPoint(1e6, SKY130_DEFAULT_PARAMS);
    const expected = K_B * 300 * LN2;
    expect(Math.abs(pt.landauerJ - expected) / expected).toBeLessThan(1e-9);
    expect(pt.landauerJ).toBeGreaterThan(2.8e-21);
    expect(pt.landauerJ).toBeLessThan(2.95e-21);
  });
});

describe('Parameter Sets', () => {
  it('SKY130 and SCALED_22NM defaults should match expected values', () => {
    expect(SKY130_DEFAULT_PARAMS.vdd).toBe(1.8);
    expect(SKY130_DEFAULT_PARAMS.vth).toBe(0.45);
    expect(SKY130_DEFAULT_PARAMS.capacitanceF).toBe(20e-15);
    expect(SKY130_DEFAULT_PARAMS.resistanceOhm).toBe(2500);

    expect(SCALED_22NM_PARAMS.vdd).toBe(0.8);
    expect(SCALED_22NM_PARAMS.vth).toBe(0.22);
    expect(SCALED_22NM_PARAMS.capacitanceF).toBe(2e-15);
    expect(SCALED_22NM_PARAMS.resistanceOhm).toBe(1200);
  });
});

describe('Sky130 Measured SPICE Dataset', () => {
  it('contains 10 empirical points spanning 1–500 MHz in ascending order', () => {
    expect(SKY130_DATA.pdk).toBe('sky130A');
    expect(SKY130_DATA.vdd).toBe(1.8);
    expect(SKY130_DATA.points).toHaveLength(10);
    expect(SKY130_DATA.points[0].freqHz).toBe(1e6);
    expect(SKY130_DATA.points[SKY130_DATA.points.length - 1].freqHz).toBe(500e6);
    for (let i = 1; i < SKY130_DATA.points.length; i++) {
      expect(SKY130_DATA.points[i].freqHz).toBeGreaterThan(SKY130_DATA.points[i - 1].freqHz);
    }
  });

  it('matches physical ordering at 10 MHz and exhibits leakage U-minimum below 10 MHz', () => {
    const byFreq = new Map(SKY130_DATA.points.map((p) => [p.freqHz, p]));
    const p1 = byFreq.get(1e6)!;
    const p2 = byFreq.get(2e6)!;
    const p5 = byFreq.get(5e6)!;
    const p10 = byFreq.get(10e6)!;

    expect(p10.twoLalJ!).toBeLessThan(p10.pfalJ!);
    expect(p10.pfalJ!).toBeLessThan(p10.cmosJ!);
    expect(p10.cmosJ! / p10.twoLalJ!).toBeGreaterThan(20);

    // Sub-threshold/junction leakage turns 2LAL E(f) upward at 1 MHz below the 2 MHz U-min
    expect(p2.twoLalJ!).toBeLessThan(p1.twoLalJ!);
    expect(p2.twoLalJ!).toBeLessThan(p5.twoLalJ!);
    expect(p2.cmosJ! / p2.twoLalJ!).toBeGreaterThan(80);
  });

  it('captures PFAL RC speed cutoff above 300 MHz and 2LAL/CMOS crossover at 500 MHz', () => {
    const byFreq = new Map(SKY130_DATA.points.map((p) => [p.freqHz, p]));
    const p300 = byFreq.get(300e6)!;
    const p500 = byFreq.get(500e6)!;

    expect(p300.pfalJ).toBeDefined();
    expect(p300.twoLalJ!).toBeLessThan(p300.cmosJ!);

    expect(p500.pfalJ).toBeUndefined();
    expect(p500.twoLalJ!).toBeGreaterThan(p500.cmosJ!);
  });
});
