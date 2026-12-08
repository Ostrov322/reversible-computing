import type {
  Bit,
  ReversibleGate,
  ReversibleCircuit,
  CircuitMetrics,
  CircuitSimTrace,
  VerificationResult,
} from './types.js';

function validateGate(circuit: ReversibleCircuit, gate: ReversibleGate): void {
  const wireCount = circuit.wires.length;
  if (gate.type === 'NOT') {
    if (gate.target < 0 || gate.target >= wireCount) {
      throw new Error(`NOT target wire ${gate.target} out of bounds (0..${wireCount - 1})`);
    }
  } else if (gate.type === 'CNOT') {
    if (gate.control < 0 || gate.control >= wireCount) {
      throw new Error(`CNOT control wire ${gate.control} out of bounds (0..${wireCount - 1})`);
    }
    if (gate.target < 0 || gate.target >= wireCount) {
      throw new Error(`CNOT target wire ${gate.target} out of bounds (0..${wireCount - 1})`);
    }
    if (gate.control === gate.target) {
      throw new Error(`CNOT control and target cannot be the same wire`);
    }
  } else if (gate.type === 'TOFFOLI') {
    const [c1, c2] = gate.controls;
    if (c1 < 0 || c1 >= wireCount) {
      throw new Error(`TOFFOLI control 1 wire ${c1} out of bounds (0..${wireCount - 1})`);
    }
    if (c2 < 0 || c2 >= wireCount) {
      throw new Error(`TOFFOLI control 2 wire ${c2} out of bounds (0..${wireCount - 1})`);
    }
    if (gate.target < 0 || gate.target >= wireCount) {
      throw new Error(`TOFFOLI target wire ${gate.target} out of bounds (0..${wireCount - 1})`);
    }
    if (c1 === c2) {
      throw new Error(`TOFFOLI controls must be distinct wires`);
    }
    if (gate.target === c1 || gate.target === c2) {
      throw new Error(`TOFFOLI target cannot be a control wire`);
    }
  }
}

export function applyGate(state: Bit[], gate: ReversibleGate): Bit[] {
  const newState = [...state];
  if (gate.type === 'NOT') {
    newState[gate.target] = (newState[gate.target] === 0 ? 1 : 0) as Bit;
  } else if (gate.type === 'CNOT') {
    if (newState[gate.control] === 1) {
      newState[gate.target] = (newState[gate.target] === 0 ? 1 : 0) as Bit;
    }
  } else if (gate.type === 'TOFFOLI') {
    const [c1, c2] = gate.controls;
    if (newState[c1] === 1 && newState[c2] === 1) {
      newState[gate.target] = (newState[gate.target] === 0 ? 1 : 0) as Bit;
    }
  }
  return newState;
}

function buildInitialState(
  circuit: ReversibleCircuit,
  inputBits?: Record<number, Bit> | Bit[]
): Bit[] {
  const wireCount = circuit.wires.length;
  const initial: Bit[] = new Array(wireCount).fill(0);

  circuit.wires.forEach((wire, i) => {
    initial[i] = wire.init ?? 0;
  });

  if (inputBits === undefined) {
    return initial;
  }

  if (Array.isArray(inputBits)) {
    if (inputBits.length === circuit.inputWireIds.length) {
      circuit.inputWireIds.forEach((wireId, idx) => {
        initial[wireId] = inputBits[idx];
      });
    } else if (inputBits.length === wireCount) {
      inputBits.forEach((bit, i) => {
        initial[i] = bit;
      });
    } else {
      throw new Error(
        `inputBits array length ${inputBits.length} must match inputWireIds length ${circuit.inputWireIds.length} or total wire count ${wireCount}`
      );
    }
  } else {
    Object.entries(inputBits).forEach(([wireIdStr, bit]) => {
      const wireId = parseInt(wireIdStr, 10);
      if (wireId >= 0 && wireId < wireCount) {
        initial[wireId] = bit;
      }
    });
  }

  return initial;
}

export function simulateCircuit(
  circuit: ReversibleCircuit,
  inputBits?: Record<number, Bit> | Bit[]
): CircuitSimTrace {
  circuit.gates.forEach((gate) => validateGate(circuit, gate));

  const initial = buildInitialState(circuit, inputBits);
  const columns: Bit[][] = [initial];

  let currentState = initial;
  for (const gate of circuit.gates) {
    currentState = applyGate(currentState, gate);
    columns.push([...currentState]);
  }

  return {
    initial,
    columns,
    final: currentState,
  };
}

export function simulateBackward(
  circuit: ReversibleCircuit,
  finalFullState: Bit[]
): CircuitSimTrace {
  circuit.gates.forEach((gate) => validateGate(circuit, gate));

  if (finalFullState.length !== circuit.wires.length) {
    throw new Error(
      `finalFullState length ${finalFullState.length} must match wire count ${circuit.wires.length}`
    );
  }

  const initial = [...finalFullState];
  const columns: Bit[][] = [initial];

  let currentState = initial;
  for (let i = circuit.gates.length - 1; i >= 0; i--) {
    currentState = applyGate(currentState, circuit.gates[i]);
    columns.push([...currentState]);
  }

  return {
    initial,
    columns,
    final: currentState,
  };
}

export function computeCircuitMetrics(circuit: ReversibleCircuit): CircuitMetrics {
  let notCount = 0;
  let cnotCount = 0;
  let toffoliCount = 0;

  for (const gate of circuit.gates) {
    if (gate.type === 'NOT') notCount++;
    else if (gate.type === 'CNOT') cnotCount++;
    else if (gate.type === 'TOFFOLI') toffoliCount++;
  }

  const gateCount = circuit.gates.length;
  const wireCount = circuit.wires.length;

  const ancillaCount = circuit.wires.filter(
    (w) => w.role === 'ancilla' || w.role === 'garbage'
  ).length;
  const outputCount = circuit.wires.filter((w) => w.role === 'output').length;
  const garbageCount = circuit.wires.filter((w) => w.role === 'garbage').length;

  const quantumCost = notCount * 1 + cnotCount * 1 + toffoliCount * 5;

  const wireLastLayer = new Array(wireCount).fill(-1);
  let maxDepth = 0;

  for (const gate of circuit.gates) {
    let occupiedWires: number[];
    if (gate.type === 'NOT') {
      occupiedWires = [gate.target];
    } else if (gate.type === 'CNOT') {
      occupiedWires = [gate.control, gate.target];
    } else {
      occupiedWires = [gate.controls[0], gate.controls[1], gate.target];
    }

    let layer = 0;
    for (const w of occupiedWires) {
      layer = Math.max(layer, wireLastLayer[w] + 1);
    }

    for (const w of occupiedWires) {
      wireLastLayer[w] = layer;
    }
    maxDepth = Math.max(maxDepth, layer + 1);
  }

  return {
    wireCount,
    gateCount,
    notCount,
    cnotCount,
    toffoliCount,
    depth: maxDepth,
    ancillaCount,
    outputCount,
    garbageCount,
    quantumCost,
  };
}

function bitsToString(bits: Bit[]): string {
  return bits.map((b) => (b === 0 ? '0' : '1')).join('');
}

function arraysEqual(a: Bit[], b: Bit[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function verifyCircuit(
  circuit: ReversibleCircuit,
  expectedFn?: (inputs: Bit[]) => Bit[]
): VerificationResult {
  const failures: string[] = [];
  const k = circuit.inputWireIds.length;

  if (k > 12) {
    return {
      bijective: false,
      testedVectors: 0,
      outputsExact: false,
      ancillasRestoredZero: false,
      failures: ['Input wire count > 12, exhaustive verification skipped'],
    };
  }

  const totalVectors = 1 << k;
  let bijective = true;
  let outputsExact = true;
  let ancillasRestoredZero = true;

  const fullWireCount = circuit.wires.length;
  const fullPermutation = new Map<string, string>();
  const outputKeys = new Set<string>();

  if (fullWireCount <= 8) {
    for (let i = 0; i < (1 << fullWireCount); i++) {
      const inputFull: Bit[] = [];
      for (let b = 0; b < fullWireCount; b++) {
        inputFull.push(((i >> b) & 1) as Bit);
      }
      const trace = simulateCircuit(circuit, inputFull);
      const inputKey = bitsToString(inputFull);
      const outputKey = bitsToString(trace.final);
      if (outputKeys.has(outputKey)) {
        bijective = false;
        failures.push(`Full permutation collision: ${inputKey} -> ${outputKey}`);
      }
      outputKeys.add(outputKey);
      fullPermutation.set(inputKey, outputKey);
    }
    if (fullPermutation.size !== (1 << fullWireCount)) {
      bijective = false;
      failures.push('Full wire permutation is not bijective');
    }
  }

  for (let vec = 0; vec < totalVectors; vec++) {
    const inputs: Bit[] = [];
    for (let b = 0; b < k; b++) {
      inputs.push(((vec >> b) & 1) as Bit);
    }

    const trace = simulateCircuit(circuit, inputs);

    const backwardTrace = simulateBackward(circuit, trace.final);
    if (!arraysEqual(backwardTrace.final, trace.initial)) {
      bijective = false;
      failures.push(`Bijectivity failed for input ${bitsToString(inputs)}: backward simulation did not recover initial state`);
    }

    if (expectedFn) {
      const expectedOutputs = expectedFn(inputs);
      const actualOutputs = circuit.outputWireIds.map((id) => trace.final[id]);
      if (!arraysEqual(actualOutputs, expectedOutputs)) {
        outputsExact = false;
        failures.push(
          `Output mismatch for input ${bitsToString(inputs)}: expected ${bitsToString(expectedOutputs)}, got ${bitsToString(actualOutputs)}`
        );
      }
    }

    if (circuit.uncomputed) {
      for (const wire of circuit.wires) {
        if (wire.role === 'ancilla') {
          const initVal = wire.init ?? 0;
          if (trace.final[wire.id] !== initVal) {
            ancillasRestoredZero = false;
            failures.push(
              `Ancilla wire ${wire.id} (${wire.name}) not restored: expected ${initVal}, got ${trace.final[wire.id]} for input ${bitsToString(inputs)}`
            );
          }
        }
      }
      for (const inputWireId of circuit.inputWireIds) {
        const initialVal = trace.initial[inputWireId];
        if (trace.final[inputWireId] !== initialVal) {
          ancillasRestoredZero = false;
          failures.push(
            `Input wire ${inputWireId} not restored: expected ${initialVal}, got ${trace.final[inputWireId]} for input ${bitsToString(inputs)}`
          );
        }
      }
    }
  }

  return {
    bijective,
    testedVectors: totalVectors,
    outputsExact,
    ancillasRestoredZero,
    failures,
  };
}