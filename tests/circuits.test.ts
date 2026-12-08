import { describe, it, expect } from 'vitest';
import {
  buildHalfAdder,
  buildFullAdder,
  buildRippleCarryAdder,
  buildCuccaroAdder,
  buildMultiplier2x2,
  buildPresetCircuit,
  applyBennettUncompute,
  verifyCircuit,
  simulateCircuit,
  simulateBackward,
  computeCircuitMetrics,
  exportReal,
  exportOpenQASM,
} from '../src/core/circuits/index.js';
import type { Bit } from '../src/core/circuits/types.js';

function halfAdderExpected(inputs: Bit[]): Bit[] {
  const [a, b] = inputs;
  const sum = (a ^ b) as Bit;
  const carry = (a & b) as Bit;
  return [sum, carry];
}

function fullAdderExpected(inputs: Bit[]): Bit[] {
  const [a, b, cin] = inputs;
  const sum = (a ^ b ^ cin) as Bit;
  const cout = ((a & b) | (a & cin) | (b & cin)) as Bit;
  return [sum, cout];
}

function rippleCarryExpected(bits: number) {
  return (inputs: Bit[]): Bit[] => {
    const a = inputs.slice(0, bits);
    const b = inputs.slice(bits, 2 * bits);
    let carry = 0;
    const sums: Bit[] = [];
    for (let i = 0; i < bits; i++) {
      const s = (a[i] ^ b[i] ^ carry) as Bit;
      sums.push(s);
      carry = ((a[i] & b[i]) | (a[i] & carry) | (b[i] & carry)) as Bit;
    }
    return [...sums, carry as Bit];
  };
}

function multiplier2x2Expected(inputs: Bit[]): Bit[] {
  const [a0, a1, b0, b1] = inputs;
  const a = a0 + 2 * a1;
  const b = b0 + 2 * b1;
  const p = a * b;
  return [
    (p & 1) as Bit,
    ((p >> 1) & 1) as Bit,
    ((p >> 2) & 1) as Bit,
    ((p >> 3) & 1) as Bit,
  ];
}

describe('Half Adder', () => {
  for (const uncompute of [false, true]) {
    it(`should verify correctly (uncompute=${uncompute})`, () => {
      const circuit = buildHalfAdder(uncompute);
      const result = verifyCircuit(circuit, halfAdderExpected);
      expect(result.bijective).toBe(true);
      expect(result.outputsExact).toBe(true);
      expect(result.failures.length).toBe(0);
      if (uncompute) {
        expect(result.ancillasRestoredZero).toBe(true);
        const metrics = computeCircuitMetrics(circuit);
        expect(metrics.garbageCount).toBe(0);
      }
    });
  }
});

describe('Full Adder', () => {
  for (const uncompute of [false, true]) {
    it(`should verify correctly (uncompute=${uncompute})`, () => {
      const circuit = buildFullAdder(uncompute);
      const result = verifyCircuit(circuit, fullAdderExpected);
      expect(result.bijective).toBe(true);
      expect(result.outputsExact).toBe(true);
      expect(result.failures.length).toBe(0);
      if (uncompute) {
        expect(result.ancillasRestoredZero).toBe(true);
        const metrics = computeCircuitMetrics(circuit);
        expect(metrics.garbageCount).toBe(0);
      }
    });
  }
});

describe('Ripple Carry Adder', () => {
  for (const bits of [1, 2, 3]) {
    for (const uncompute of [false, true]) {
      it(`should verify correctly for ${bits}-bit (uncompute=${uncompute})`, () => {
        const circuit = buildRippleCarryAdder(bits, uncompute);
        const result = verifyCircuit(circuit, rippleCarryExpected(bits));
        expect(result.bijective).toBe(true);
        expect(result.outputsExact).toBe(true);
        expect(result.failures.length).toBe(0);
        if (uncompute) {
          expect(result.ancillasRestoredZero).toBe(true);
          const metrics = computeCircuitMetrics(circuit);
          expect(metrics.garbageCount).toBe(0);
        }
      });
    }
  }
});

describe('Cuccaro Adder', () => {
  for (const bits of [1, 2, 3]) {
    for (const uncompute of [false, true]) {
      it(`should verify correctly for ${bits}-bit (uncompute=${uncompute})`, () => {
        const circuit = buildCuccaroAdder(bits, uncompute);
        const result = verifyCircuit(circuit, rippleCarryExpected(bits));
        expect(result.bijective).toBe(true);
        expect(result.outputsExact).toBe(true);
        expect(result.failures.length).toBe(0);
        if (uncompute) {
          expect(result.ancillasRestoredZero).toBe(true);
          const metrics = computeCircuitMetrics(circuit);
          expect(metrics.garbageCount).toBe(0);
        }
      });
    }
  }
});

describe('2x2 Multiplier', () => {
  for (const uncompute of [false, true]) {
    it(`should verify correctly (uncompute=${uncompute})`, () => {
      const circuit = buildMultiplier2x2(uncompute);
      const result = verifyCircuit(circuit, multiplier2x2Expected);
      expect(result.bijective).toBe(true);
      expect(result.outputsExact).toBe(true);
      expect(result.failures.length).toBe(0);
      if (uncompute) {
        expect(result.ancillasRestoredZero).toBe(true);
        const metrics = computeCircuitMetrics(circuit);
        expect(metrics.garbageCount).toBe(0);
      }
    });
  }
});

describe('Bennett Uncompute', () => {
  it('should transform a circuit to have uncomputed=true and garbageCount=0', () => {
    const original = buildHalfAdder(false);
    expect(original.uncomputed).toBe(false);

    const uncomputed = applyBennettUncompute(original);
    expect(uncomputed.uncomputed).toBe(true);

    const metrics = computeCircuitMetrics(uncomputed);
    expect(metrics.garbageCount).toBe(0);

    const result = verifyCircuit(uncomputed, halfAdderExpected);
    expect(result.ancillasRestoredZero).toBe(true);
  });

  it('should copy outputs to fresh result wires', () => {
    const original = buildHalfAdder(false);
    const uncomputed = applyBennettUncompute(original, ['Sum_out', 'Carry_out']);

    expect(uncomputed.outputWireIds.length).toBe(2);
    const outWires = uncomputed.outputWireIds.map((id) => uncomputed.wires[id]);
    expect(outWires[0].name).toBe('Sum_out');
    expect(outWires[1].name).toBe('Carry_out');
  });
});

describe('Export Formats', () => {
  it('should export valid .real format', () => {
    const circuit = buildHalfAdder(false);
    const real = exportReal(circuit);
    expect(real).toContain('.version 1.0');
    expect(real).toContain('.numvars');
    expect(real).toContain('.variables');
    expect(real).toContain('.inputs');
    expect(real).toContain('.outputs');
    expect(real).toContain('.begin');
    expect(real).toContain('.end');
    expect(real).toContain('t2');
  });

  it('should export valid OpenQASM format', () => {
    const circuit = buildHalfAdder(false);
    const qasm = exportOpenQASM(circuit);
    expect(qasm).toContain('OPENQASM 2.0;');
    expect(qasm).toContain('include "qelib1.inc";');
    expect(qasm).toContain('qreg q[');
    expect(qasm).toContain('cx q[');
  });

  it('should export Toffoli as ccx in OpenQASM', () => {
    const circuit = buildFullAdder(false);
    const qasm = exportOpenQASM(circuit);
    expect(qasm).toContain('ccx q[');
  });
});

describe('Preset Circuits', () => {
  it('should build all presets without error', () => {
    const presets = [
      { kind: 'halfadder' as const, bits: 1 },
      { kind: 'fulladder' as const, bits: 1 },
      { kind: 'ripplecarry' as const, bits: 2 },
      { kind: 'ripplecarry' as const, bits: 3 },
      { kind: 'cuccaro' as const, bits: 2 },
      { kind: 'cuccaro' as const, bits: 3 },
      { kind: 'multiplier2x2' as const, bits: 2 },
    ];

    for (const preset of presets) {
      for (const uncompute of [false, true]) {
        const circuit = buildPresetCircuit(preset.kind, preset.bits, uncompute);
        expect(circuit).toBeDefined();
        expect(circuit.gates.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('Simulation and Garbage Accounting', () => {
  it('should simulate backward correctly using simulateBackward', () => {
    const circuit = buildHalfAdder(false);
    const trace = simulateCircuit(circuit, [1, 0]);
    const backTrace = simulateBackward(circuit, trace.final);

    expect(backTrace.final).toEqual(trace.initial);
  });

  it('tracks garbage wires in raw circuits and zeroes them under Bennett uncompute', () => {
    expect(computeCircuitMetrics(buildRippleCarryAdder(3, false)).garbageCount).toBe(2);
    expect(computeCircuitMetrics(buildMultiplier2x2(false)).garbageCount).toBe(4);
    expect(computeCircuitMetrics(buildCuccaroAdder(3, false)).garbageCount).toBe(0);

    expect(computeCircuitMetrics(buildRippleCarryAdder(3, true)).garbageCount).toBe(0);
    expect(computeCircuitMetrics(buildMultiplier2x2(true)).garbageCount).toBe(0);
    expect(computeCircuitMetrics(buildCuccaroAdder(3, true)).garbageCount).toBe(0);
  });
});