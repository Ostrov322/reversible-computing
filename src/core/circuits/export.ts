import type { ReversibleCircuit, WireSpec } from './types.js';

function getVariableName(wire: WireSpec): string {
  return wire.name.replace(/[^a-zA-Z0-9_]/g, '_');
}

export function exportReal(circuit: ReversibleCircuit): string {
  const lines: string[] = [];
  lines.push('.version 1.0');
  lines.push(`.numvars ${circuit.wires.length}`);

  const varNames = circuit.wires.map(getVariableName).join(' ');
  lines.push(`.variables ${varNames}`);

  const inputNames = circuit.inputWireIds.map((id) => getVariableName(circuit.wires[id])).join(' ');
  lines.push(`.inputs ${inputNames}`);

  const outputNames = circuit.outputWireIds.map((id) => getVariableName(circuit.wires[id])).join(' ');
  lines.push(`.outputs ${outputNames}`);

  lines.push('.begin');

  for (const gate of circuit.gates) {
    if (gate.type === 'NOT') {
      const targetName = getVariableName(circuit.wires[gate.target]);
      lines.push(`t1 ${targetName}`);
    } else if (gate.type === 'CNOT') {
      const controlName = getVariableName(circuit.wires[gate.control]);
      const targetName = getVariableName(circuit.wires[gate.target]);
      lines.push(`t2 ${controlName} ${targetName}`);
    } else if (gate.type === 'TOFFOLI') {
      const c1Name = getVariableName(circuit.wires[gate.controls[0]]);
      const c2Name = getVariableName(circuit.wires[gate.controls[1]]);
      const targetName = getVariableName(circuit.wires[gate.target]);
      lines.push(`t3 ${c1Name} ${c2Name} ${targetName}`);
    }
  }

  lines.push('.end');
  return lines.join('\n');
}

export function exportOpenQASM(circuit: ReversibleCircuit): string {
  const lines: string[] = [];
  lines.push('OPENQASM 2.0;');
  lines.push('include "qelib1.inc";');
  lines.push('');

  const n = circuit.wires.length;
  lines.push(`qreg q[${n}];`);

  const inputCount = circuit.inputWireIds.length;
  if (inputCount > 0) {
    lines.push(`creg c[${inputCount}];`);
  }

  lines.push('');

  lines.push('// Wire mapping:');
  circuit.wires.forEach((wire, idx) => {
    lines.push(`// q[${idx}] = ${wire.name} (${wire.role})${wire.init !== undefined ? ` init=${wire.init}` : ''}`);
  });

  lines.push('');

  for (const gate of circuit.gates) {
    if (gate.type === 'NOT') {
      lines.push(`x q[${gate.target}];`);
    } else if (gate.type === 'CNOT') {
      lines.push(`cx q[${gate.control}],q[${gate.target}];`);
    } else if (gate.type === 'TOFFOLI') {
      lines.push(`ccx q[${gate.controls[0]}],q[${gate.controls[1]}],q[${gate.target}];`);
    }
  }

  return lines.join('\n');
}