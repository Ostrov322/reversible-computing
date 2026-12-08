export type Bit = 0 | 1;

export type WireRole = 'input' | 'ancilla' | 'output' | 'garbage';

export interface WireSpec {
  id: number;
  name: string;
  role: WireRole;
  init?: Bit;
}

export type GateStage = 'compute' | 'copy' | 'uncompute';

export type ReversibleGate =
  | { type: 'NOT'; target: number; stage?: GateStage }
  | { type: 'CNOT'; control: number; target: number; stage?: GateStage }
  | { type: 'TOFFOLI'; controls: [number, number]; target: number; stage?: GateStage };

export interface ReversibleCircuit {
  id: string;
  name: string;
  description: string;
  wires: WireSpec[];
  gates: ReversibleGate[];
  outputWireIds: number[];
  inputWireIds: number[];
  uncomputed: boolean;
}

export interface CircuitMetrics {
  wireCount: number;
  gateCount: number;
  notCount: number;
  cnotCount: number;
  toffoliCount: number;
  depth: number;
  ancillaCount: number;
  outputCount: number;
  garbageCount: number;
  quantumCost: number;
}

export interface CircuitSimTrace {
  initial: Bit[];
  columns: Bit[][];
  final: Bit[];
}

export interface VerificationResult {
  bijective: boolean;
  testedVectors: number;
  outputsExact: boolean;
  ancillasRestoredZero: boolean;
  failures: string[];
}