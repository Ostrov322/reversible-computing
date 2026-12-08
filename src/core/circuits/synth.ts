import type {
  Bit,
  WireSpec,
  ReversibleGate,
  ReversibleCircuit,
  GateStage,
} from './types.js';

function createCircuit(
  name: string,
  description: string,
  wires: WireSpec[],
  gates: ReversibleGate[],
  outputWireIds: number[],
  inputWireIds: number[],
  uncomputed: boolean
): ReversibleCircuit {
  return {
    id: crypto.randomUUID(),
    name,
    description,
    wires,
    gates,
    outputWireIds,
    inputWireIds,
    uncomputed,
  };
}

function nextWireId(wires: WireSpec[]): number {
  return wires.length > 0 ? Math.max(...wires.map((w) => w.id)) + 1 : 0;
}

function addWire(wires: WireSpec[], name: string, role: WireSpec['role'], init?: Bit): WireSpec {
  const wire: WireSpec = {
    id: nextWireId(wires),
    name,
    role,
    init,
  };
  wires.push(wire);
  return wire;
}

function addGate(
  gates: ReversibleGate[],
  gate: ReversibleGate,
  stage: GateStage = 'compute'
): void {
  gates.push({ ...gate, stage });
}

export function applyBennettUncompute(
  circuit: ReversibleCircuit,
  resultNames?: string[]
): ReversibleCircuit {
  if (circuit.uncomputed) {
    throw new Error('Circuit is already uncomputed');
  }

  const wires = [...circuit.wires];
  const gates = [...circuit.gates];
  const newOutputWireIds: number[] = [];

  for (let i = 0; i < circuit.outputWireIds.length; i++) {
    const outWireId = circuit.outputWireIds[i];
    const outWire = circuit.wires[outWireId];
    const resultName = resultNames?.[i] ?? `${outWire.name}_result`;
    const freshWire = addWire(wires, resultName, 'output', 0);
    addGate(gates, { type: 'CNOT', control: outWireId, target: freshWire.id }, 'copy');
    newOutputWireIds.push(freshWire.id);
  }

  for (let i = circuit.gates.length - 1; i >= 0; i--) {
    const gate = circuit.gates[i];
    addGate(gates, gate, 'uncompute');
  }

  const freshOutputWireIdsSet = new Set(newOutputWireIds);
  const inputSet = new Set(circuit.inputWireIds);
  const updatedWires = wires.map((w) => {
    if (w.role === 'garbage' || (w.role === 'output' && !inputSet.has(w.id) && !freshOutputWireIdsSet.has(w.id))) {
      return { ...w, role: 'ancilla' as WireSpec['role'] };
    }
    return w;
  });

  return createCircuit(
    `${circuit.name}_uncomputed`,
    `${circuit.description} (with Bennett uncompute)`,
    updatedWires,
    gates,
    newOutputWireIds,
    [...circuit.inputWireIds],
    true
  );
}

export function buildHalfAdder(uncompute = false): ReversibleCircuit {
  const wires: WireSpec[] = [];
  const gates: ReversibleGate[] = [];

  const a = addWire(wires, 'A', 'input');
  const b = addWire(wires, 'B', 'input');
  const sum = addWire(wires, 'Sum', 'output', 0);
  const carry = addWire(wires, 'Carry', 'output', 0);

  addGate(gates, { type: 'CNOT', control: a.id, target: sum.id }, 'compute');
  addGate(gates, { type: 'CNOT', control: b.id, target: sum.id }, 'compute');
  addGate(gates, { type: 'TOFFOLI', controls: [a.id, b.id], target: carry.id }, 'compute');

  const circuit = createCircuit(
    'HalfAdder',
    'Reversible Half Adder: Sum = A XOR B, Carry = A AND B',
    wires,
    gates,
    [sum.id, carry.id],
    [a.id, b.id],
    false
  );

  if (uncompute) {
    return applyBennettUncompute(circuit, ['Sum_out', 'Carry_out']);
  }
  return circuit;
}

export function buildFullAdder(uncompute = false): ReversibleCircuit {
  const wires: WireSpec[] = [];
  const gates: ReversibleGate[] = [];

  const a = addWire(wires, 'A', 'input');
  const b = addWire(wires, 'B', 'input');
  const cin = addWire(wires, 'Cin', 'input');
  const sum = addWire(wires, 'Sum', 'output', 0);
  const cout = addWire(wires, 'Cout', 'output', 0);

  addGate(gates, { type: 'CNOT', control: a.id, target: sum.id }, 'compute');
  addGate(gates, { type: 'CNOT', control: b.id, target: sum.id }, 'compute');
  addGate(gates, { type: 'CNOT', control: cin.id, target: sum.id }, 'compute');

  addGate(gates, { type: 'TOFFOLI', controls: [a.id, b.id], target: cout.id }, 'compute');
  addGate(gates, { type: 'TOFFOLI', controls: [a.id, cin.id], target: cout.id }, 'compute');
  addGate(gates, { type: 'TOFFOLI', controls: [b.id, cin.id], target: cout.id }, 'compute');

  const circuit = createCircuit(
    'FullAdder',
    'Reversible Full Adder: Sum = A XOR B XOR Cin, Cout = MAJ(A, B, Cin)',
    wires,
    gates,
    [sum.id, cout.id],
    [a.id, b.id, cin.id],
    false
  );

  if (uncompute) {
    return applyBennettUncompute(circuit, ['Sum_out', 'Cout_out']);
  }
  return circuit;
}

export function buildRippleCarryAdder(bits: number, uncompute = false): ReversibleCircuit {
  if (bits < 1 || bits > 4) {
    throw new Error('RippleCarryAdder bits must be between 1 and 4');
  }

  const wires: WireSpec[] = [];
  const gates: ReversibleGate[] = [];

  const aWires: number[] = [];
  const bWires: number[] = [];

  for (let i = 0; i < bits; i++) {
    aWires.push(addWire(wires, `A${i}`, 'input').id);
    bWires.push(addWire(wires, `B${i}`, 'input').id);
  }

  const sumWires: number[] = [];
  const carryWires: number[] = [];

  const cin = addWire(wires, 'Cin', 'ancilla', 0);
  carryWires.push(cin.id);

  for (let i = 0; i < bits; i++) {
    const sum = addWire(wires, `S${i}`, 'output', 0);
    sumWires.push(sum.id);

    addGate(gates, { type: 'CNOT', control: aWires[i], target: sum.id }, 'compute');
    addGate(gates, { type: 'CNOT', control: bWires[i], target: sum.id }, 'compute');
    addGate(gates, { type: 'CNOT', control: carryWires[i], target: sum.id }, 'compute');

    const coutRole = i === bits - 1 ? 'output' : 'garbage';
    const cout = addWire(wires, `C${i + 1}`, coutRole, 0);
    carryWires.push(cout.id);

    addGate(gates, { type: 'TOFFOLI', controls: [aWires[i], bWires[i]], target: cout.id }, 'compute');
    addGate(gates, { type: 'TOFFOLI', controls: [aWires[i], carryWires[i]], target: cout.id }, 'compute');
    addGate(gates, { type: 'TOFFOLI', controls: [bWires[i], carryWires[i]], target: cout.id }, 'compute');
  }

  const circuit = createCircuit(
    `RippleCarryAdder_${bits}b`,
    `${bits}-bit Ripple Carry Adder: S = A + B, Cout = carry out`,
    wires,
    gates,
    [...sumWires, carryWires[carryWires.length - 1]],
    [...aWires, ...bWires],
    false
  );

  if (uncompute) {
    const resultNames = sumWires.map((_, i) => `S${i}_out`).concat([`Cout_out`]);
    return applyBennettUncompute(circuit, resultNames);
  }
  return circuit;
}

function maj(
  gates: ReversibleGate[],
  c: number,
  b: number,
  a: number,
  stage: GateStage = 'compute'
): void {
  addGate(gates, { type: 'CNOT', control: a, target: b }, stage);
  addGate(gates, { type: 'CNOT', control: a, target: c }, stage);
  addGate(gates, { type: 'TOFFOLI', controls: [b, c], target: a }, stage);
}

function uma(
  gates: ReversibleGate[],
  c: number,
  b: number,
  a: number,
  stage: GateStage = 'compute'
): void {
  addGate(gates, { type: 'TOFFOLI', controls: [b, c], target: a }, stage);
  addGate(gates, { type: 'CNOT', control: a, target: c }, stage);
  addGate(gates, { type: 'CNOT', control: c, target: b }, stage);
}

export function buildCuccaroAdder(bits: number, uncompute = false): ReversibleCircuit {
  if (bits < 1 || bits > 4) {
    throw new Error('CuccaroAdder bits must be between 1 and 4');
  }

  const wires: WireSpec[] = [];
  const gates: ReversibleGate[] = [];

  const aWires: number[] = [];
  const bWires: number[] = [];

  for (let i = 0; i < bits; i++) {
    aWires.push(addWire(wires, `A${i}`, 'input').id);
    bWires.push(addWire(wires, `B${i}`, 'input').id);
  }

  // Cuccaro MAJ/UMA ripple uses a single zeroed carry-in ancilla (c -> 0 at exit)
  // and computes Sum into B wires in-place with zero intermediate carry ancillas.
  const c = addWire(wires, 'Cin', 'ancilla', 0);

  maj(gates, c.id, bWires[0], aWires[0], 'compute');
  for (let i = 1; i < bits; i++) {
    maj(gates, aWires[i - 1], bWires[i], aWires[i], 'compute');
  }

  const z = addWire(wires, 'Cout', 'output', 0);
  addGate(gates, { type: 'CNOT', control: aWires[bits - 1], target: z.id }, 'compute');

  for (let i = bits - 1; i >= 1; i--) {
    uma(gates, aWires[i - 1], bWires[i], aWires[i], 'compute');
  }
  uma(gates, c.id, bWires[0], aWires[0], 'compute');

  const outputWireIds = [...bWires, z.id];
  const inputWireIds = [...aWires, ...bWires];

  const circuit = createCircuit(
    `CuccaroAdder_${bits}b`,
    `${bits}-bit Cuccaro Adder (MAJ/UMA in-place ripple)`,
    wires,
    gates,
    outputWireIds,
    inputWireIds,
    false
  );

  if (uncompute) {
    const resultNames = bWires.map((_, i) => `S${i}_out`).concat(['Cout_out']);
    return applyBennettUncompute(circuit, resultNames);
  }
  return circuit;
}

export function buildMultiplier2x2(uncompute = false): ReversibleCircuit {
  const wires: WireSpec[] = [];
  const gates: ReversibleGate[] = [];

  const a0 = addWire(wires, 'A0', 'input');
  const a1 = addWire(wires, 'A1', 'input');
  const b0 = addWire(wires, 'B0', 'input');
  const b1 = addWire(wires, 'B1', 'input');

  const p0 = addWire(wires, 'P0', 'output', 0);
  const p1 = addWire(wires, 'P1', 'output', 0);
  const p2 = addWire(wires, 'P2', 'output', 0);
  const p3 = addWire(wires, 'P3', 'output', 0);

  const t0 = addWire(wires, 'T0', 'garbage', 0);
  const t1 = addWire(wires, 'T1', 'garbage', 0);
  const t2 = addWire(wires, 'T2', 'garbage', 0);
  const t3 = addWire(wires, 'T3', 'garbage', 0);

  addGate(gates, { type: 'TOFFOLI', controls: [a0.id, b0.id], target: p0.id }, 'compute');

  addGate(gates, { type: 'TOFFOLI', controls: [a0.id, b1.id], target: t0.id }, 'compute');
  addGate(gates, { type: 'TOFFOLI', controls: [a1.id, b0.id], target: t1.id }, 'compute');

  addGate(gates, { type: 'CNOT', control: t0.id, target: p1.id }, 'compute');
  addGate(gates, { type: 'CNOT', control: t1.id, target: p1.id }, 'compute');

  addGate(gates, { type: 'TOFFOLI', controls: [t0.id, t1.id], target: t2.id }, 'compute');

  addGate(gates, { type: 'TOFFOLI', controls: [a1.id, b1.id], target: t3.id }, 'compute');

  addGate(gates, { type: 'CNOT', control: t2.id, target: p2.id }, 'compute');
  addGate(gates, { type: 'CNOT', control: t3.id, target: p2.id }, 'compute');

  addGate(gates, { type: 'TOFFOLI', controls: [t2.id, t3.id], target: p3.id }, 'compute');

  const circuit = createCircuit(
    'Multiplier2x2',
    '2x2 Reversible Multiplier: P = A * B (4-bit product)',
    wires,
    gates,
    [p0.id, p1.id, p2.id, p3.id],
    [a0.id, a1.id, b0.id, b1.id],
    false
  );

  if (uncompute) {
    return applyBennettUncompute(circuit, ['P0_out', 'P1_out', 'P2_out', 'P3_out']);
  }
  return circuit;
}

export function buildPresetCircuit(
  kind: 'halfadder' | 'fulladder' | 'ripplecarry' | 'cuccaro' | 'multiplier2x2',
  bits: number,
  uncompute = false
): ReversibleCircuit {
  switch (kind) {
    case 'halfadder':
      return buildHalfAdder(uncompute);
    case 'fulladder':
      return buildFullAdder(uncompute);
    case 'ripplecarry':
      return buildRippleCarryAdder(bits, uncompute);
    case 'cuccaro':
      return buildCuccaroAdder(bits, uncompute);
    case 'multiplier2x2':
      return buildMultiplier2x2(uncompute);
  }
}

export const CIRCUIT_PRESETS = [
  { kind: 'halfadder' as const, bits: 1, name: 'Half Adder', description: '1-bit half adder' },
  { kind: 'fulladder' as const, bits: 1, name: 'Full Adder', description: '1-bit full adder' },
  { kind: 'ripplecarry' as const, bits: 2, name: 'Ripple Carry Adder (2-bit)', description: '2-bit ripple carry adder' },
  { kind: 'ripplecarry' as const, bits: 3, name: 'Ripple Carry Adder (3-bit)', description: '3-bit ripple carry adder' },
  { kind: 'cuccaro' as const, bits: 2, name: 'Cuccaro Adder (2-bit)', description: '2-bit Cuccaro MAJ/UMA adder' },
  { kind: 'cuccaro' as const, bits: 3, name: 'Cuccaro Adder (3-bit)', description: '3-bit Cuccaro MAJ/UMA adder' },
  { kind: 'multiplier2x2' as const, bits: 2, name: '2x2 Multiplier', description: '2x2 bit multiplier' },
];
