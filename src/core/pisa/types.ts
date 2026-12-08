export type RegisterIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type BranchKind = 'EQ' | 'NE' | 'LT' | 'GE' | 'BRA';

export type OpCode =
  | 'NOP'
  | 'ADD' | 'SUB' | 'XOR'
  | 'ADDI' | 'SUBI' | 'XORI'
  | 'NEG'
  | 'ROTL' | 'ROTR'
  | 'SWAP' | 'EXCH'
  | 'BEQ' | 'BNE' | 'BLT' | 'BGE' | 'BRA'
  | 'FROMEQ' | 'FROMNE' | 'FROMLT' | 'FROMGE' | 'FROMBRA';

export interface Instruction {
  op: OpCode;
  line: number;
  text: string;
  rd?: RegisterIndex;
  rs?: RegisterIndex;
  r1?: RegisterIndex;
  r2?: RegisterIndex;
  imm?: number;
  shamt?: number;
  targetLabel?: string;
  delta?: number;
  branchKind?: BranchKind;
  isFrom?: boolean;
}

export interface Diagnostic {
  line: number;
  message: string;
  severity: 'error' | 'warning';
}

export interface Program {
  ok: boolean;
  instructions: Instruction[];
  labels: Record<string, number>;
  sourceLines: string[];
  diagnostics: Diagnostic[];
}

export interface CpuState {
  regs: number[];
  memory: number[];
  pc: number;
  br: number;
  dir: 1 | -1;
  stepsExecuted: number;
  forwardSteps: number;
  backwardSteps: number;
}

export interface StepResult {
  ok: boolean;
  halted: boolean;
  atStart: boolean;
  state: CpuState;
  executedPc: number | null;
  instruction: Instruction | null;
  branchTaken: boolean;
  changedRegs: number[];
  changedMem: number[];
  error?: string;
}

export interface PresetProgram {
  id: 'fibonacci' | 'paired_if' | 'bennett_uncompute' | 'rotl_cipher';
  title: string;
  subtitle: string;
  description: string;
  source: string;
  initialRegs?: Partial<Record<number, number>>;
  initialMemory?: Partial<Record<number, number>>;
}