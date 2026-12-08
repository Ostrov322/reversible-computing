import {
  Program,
  CpuState,
  StepResult,
  Instruction,
  RegisterIndex,
  BranchKind,
} from './types';

function cloneState(state: CpuState): CpuState {
  return {
    regs: [...state.regs],
    memory: [...state.memory],
    pc: state.pc,
    br: state.br,
    dir: state.dir,
    stepsExecuted: state.stepsExecuted,
    forwardSteps: state.forwardSteps,
    backwardSteps: state.backwardSteps,
  };
}

function u32(x: number): number {
  return x >>> 0;
}

function i32(x: number): number {
  return x | 0;
}

function rotl32(x: number, n: number): number {
  n &= 31;
  return u32((x << n) | (x >>> (32 - n)));
}

function rotr32(x: number, n: number): number {
  n &= 31;
  return u32((x >>> n) | (x << (32 - n)));
}

function evalCondition(a: number, b: number, kind: BranchKind): boolean {
  switch (kind) {
    case 'EQ': return a === b;
    case 'NE': return a !== b;
    case 'LT': return i32(a) < i32(b);
    case 'GE': return i32(a) >= i32(b);
    case 'BRA': return true;
  }
}

function executeArithmetic(
  state: CpuState,
  instr: Instruction,
  forward: boolean
): { regs: number[]; memory: number[]; changedRegs: number[]; changedMem: number[]; error?: string } {
  const regs = [...state.regs];
  const memory = [...state.memory];
  const changedRegs: number[] = [];
  const changedMem: number[] = [];

  const markReg = (r: RegisterIndex) => {
    if (!changedRegs.includes(r)) changedRegs.push(r);
  };
  const markMem = (m: number) => {
    if (!changedMem.includes(m)) changedMem.push(m);
  };

  switch (instr.op) {
    case 'ADD': {
      if (instr.rd === undefined || instr.rs === undefined) break;
      if (forward) {
        regs[instr.rd] = u32(regs[instr.rd] + regs[instr.rs]);
      } else {
        regs[instr.rd] = u32(regs[instr.rd] - regs[instr.rs]);
      }
      markReg(instr.rd);
      break;
    }
    case 'SUB': {
      if (instr.rd === undefined || instr.rs === undefined) break;
      if (forward) {
        regs[instr.rd] = u32(regs[instr.rd] - regs[instr.rs]);
      } else {
        regs[instr.rd] = u32(regs[instr.rd] + regs[instr.rs]);
      }
      markReg(instr.rd);
      break;
    }
    case 'XOR': {
      if (instr.rd === undefined || instr.rs === undefined) break;
      regs[instr.rd] = u32(regs[instr.rd] ^ regs[instr.rs]);
      markReg(instr.rd);
      break;
    }
    case 'ADDI': {
      if (instr.rd === undefined || instr.imm === undefined) break;
      if (forward) {
        regs[instr.rd] = u32(regs[instr.rd] + instr.imm);
      } else {
        regs[instr.rd] = u32(regs[instr.rd] - instr.imm);
      }
      markReg(instr.rd);
      break;
    }
    case 'SUBI': {
      if (instr.rd === undefined || instr.imm === undefined) break;
      if (forward) {
        regs[instr.rd] = u32(regs[instr.rd] - instr.imm);
      } else {
        regs[instr.rd] = u32(regs[instr.rd] + instr.imm);
      }
      markReg(instr.rd);
      break;
    }
    case 'XORI': {
      if (instr.rd === undefined || instr.imm === undefined) break;
      regs[instr.rd] = u32(regs[instr.rd] ^ instr.imm);
      markReg(instr.rd);
      break;
    }
    case 'NEG': {
      if (instr.rd === undefined) break;
      regs[instr.rd] = u32(-regs[instr.rd]);
      markReg(instr.rd);
      break;
    }
    case 'ROTL': {
      if (instr.rd === undefined || instr.shamt === undefined) break;
      if (forward) {
        regs[instr.rd] = rotl32(regs[instr.rd], instr.shamt);
      } else {
        regs[instr.rd] = rotr32(regs[instr.rd], instr.shamt);
      }
      markReg(instr.rd);
      break;
    }
    case 'ROTR': {
      if (instr.rd === undefined || instr.shamt === undefined) break;
      if (forward) {
        regs[instr.rd] = rotr32(regs[instr.rd], instr.shamt);
      } else {
        regs[instr.rd] = rotl32(regs[instr.rd], instr.shamt);
      }
      markReg(instr.rd);
      break;
    }
    case 'SWAP': {
      if (instr.rd === undefined || instr.rs === undefined) break;
      const tmp = regs[instr.rd];
      regs[instr.rd] = regs[instr.rs];
      regs[instr.rs] = tmp;
      markReg(instr.rd);
      markReg(instr.rs);
      break;
    }
    case 'EXCH': {
      if (instr.rd === undefined || instr.rs === undefined) break;
      const addr = regs[instr.rs];
      if (addr < 0 || addr >= 32) {
        return { regs, memory, changedRegs, changedMem, error: `Memory address out of bounds: ${addr}` };
      }
      const tmp = regs[instr.rd];
      regs[instr.rd] = memory[addr];
      memory[addr] = tmp;
      markReg(instr.rd);
      markMem(addr);
      break;
    }
    case 'NOP':
    case 'BEQ':
    case 'BNE':
    case 'BLT':
    case 'BGE':
    case 'BRA':
    case 'FROMEQ':
    case 'FROMNE':
    case 'FROMLT':
    case 'FROMGE':
    case 'FROMBRA':
      break;
    default:
      return { regs, memory, changedRegs, changedMem, error: `Not an arithmetic instruction: ${instr.op}` };
  }

  return { regs, memory, changedRegs, changedMem };
}

export function createInitialState(
  initialRegs?: Partial<Record<number, number>>,
  initialMemory?: Partial<Record<number, number>>
): CpuState {
  const regs = new Array(8).fill(0);
  const memory = new Array(32).fill(0);

  if (initialRegs) {
    for (const [k, v] of Object.entries(initialRegs)) {
      if (v === undefined) continue;
      const idx = parseInt(k, 10);
      if (idx >= 0 && idx < 8) regs[idx] = u32(v);
    }
  }
  if (initialMemory) {
    for (const [k, v] of Object.entries(initialMemory)) {
      if (v === undefined) continue;
      const idx = parseInt(k, 10);
      if (idx >= 0 && idx < 32) memory[idx] = u32(v);
    }
  }

  return {
    regs,
    memory,
    pc: 0,
    br: 0,
    dir: 1,
    stepsExecuted: 0,
    forwardSteps: 0,
    backwardSteps: 0,
  };
}

export function stepForward(program: Program, state: CpuState): StepResult {
  if (!program.ok) {
    return {
      ok: false,
      halted: false,
      atStart: false,
      state: cloneState(state),
      executedPc: null,
      instruction: null,
      branchTaken: false,
      changedRegs: [],
      changedMem: [],
      error: 'Program has assembly errors',
    };
  }

  if (state.pc >= program.instructions.length) {
    return {
      ok: true,
      halted: true,
      atStart: false,
      state: cloneState(state),
      executedPc: null,
      instruction: null,
      branchTaken: false,
      changedRegs: [],
      changedMem: [],
    };
  }

  const newState = cloneState(state);
  const instr = program.instructions[state.pc];
  let branchTaken = false;

  // Execute arithmetic/logic
  const execResult = executeArithmetic(newState, instr, true);
  if (execResult.error) {
    return {
      ok: false,
      halted: false,
      atStart: false,
      state: cloneState(state),
      executedPc: state.pc,
      instruction: instr,
      branchTaken: false,
      changedRegs: [],
      changedMem: [],
      error: execResult.error,
    };
  }
  newState.regs = execResult.regs;
  newState.memory = execResult.memory;

  // Handle branches
  if (instr.op.match(/^B(EQ|NE|LT|GE|RA)$/) || instr.op.match(/^FROM(EQ|NE|LT|GE|BRA)$/)) {
    if (instr.delta !== undefined && instr.branchKind !== undefined) {
      const r1 = instr.r1 !== undefined ? newState.regs[instr.r1] : 0;
      const r2 = instr.r2 !== undefined ? newState.regs[instr.r2] : 0;
      if (evalCondition(r1, r2, instr.branchKind)) {
        newState.br = (newState.br ^ instr.delta) | 0;
        branchTaken = true;
      }
    }
  }

  // Compute next PC
  const nextPc = state.pc + (newState.br !== 0 ? newState.br : 1);
  newState.pc = nextPc;
  newState.dir = 1;
  newState.stepsExecuted += 1;
  newState.forwardSteps += 1;

  return {
    ok: true,
    halted: newState.pc >= program.instructions.length,
    atStart: false,
    state: newState,
    executedPc: state.pc,
    instruction: instr,
    branchTaken,
    changedRegs: execResult.changedRegs,
    changedMem: execResult.changedMem,
  };
}

export function stepBackward(program: Program, state: CpuState): StepResult {
  if (!program.ok) {
    return {
      ok: false,
      halted: false,
      atStart: false,
      state: cloneState(state),
      executedPc: null,
      instruction: null,
      branchTaken: false,
      changedRegs: [],
      changedMem: [],
      error: 'Program has assembly errors',
    };
  }

  // Compute previous PC
  const prevPc = state.pc - (state.br !== 0 ? state.br : 1);

  if (prevPc < 0 || prevPc >= program.instructions.length) {
    return {
      ok: true,
      halted: false,
      atStart: true,
      state: cloneState(state),
      executedPc: null,
      instruction: null,
      branchTaken: false,
      changedRegs: [],
      changedMem: [],
    };
  }

  const newState = cloneState(state);
  const instr = program.instructions[prevPc];
  let branchTaken = false;

  // Execute inverse arithmetic/logic
  const execResult = executeArithmetic(newState, instr, false);
  if (execResult.error) {
    return {
      ok: false,
      halted: false,
      atStart: false,
      state: cloneState(state),
      executedPc: prevPc,
      instruction: instr,
      branchTaken: false,
      changedRegs: [],
      changedMem: [],
      error: execResult.error,
    };
  }
  newState.regs = execResult.regs;
  newState.memory = execResult.memory;

  // Handle inverse branches (same condition, XOR delta again)
  if (instr.op.match(/^B(EQ|NE|LT|GE|RA)$/) || instr.op.match(/^FROM(EQ|NE|LT|GE|BRA)$/)) {
    if (instr.delta !== undefined && instr.branchKind !== undefined) {
      const r1 = instr.r1 !== undefined ? newState.regs[instr.r1] : 0;
      const r2 = instr.r2 !== undefined ? newState.regs[instr.r2] : 0;
      if (evalCondition(r1, r2, instr.branchKind)) {
        newState.br = (newState.br ^ instr.delta) | 0;
        branchTaken = true;
      }
    }
  }

  newState.pc = prevPc;
  newState.dir = -1;
  newState.stepsExecuted += 1;
  newState.backwardSteps += 1;

  return {
    ok: true,
    halted: false,
    atStart: prevPc === 0 && newState.br === 0,
    state: newState,
    executedPc: prevPc,
    instruction: instr,
    branchTaken,
    changedRegs: execResult.changedRegs,
    changedMem: execResult.changedMem,
  };
}

export function runProgram(
  program: Program,
  initialState: CpuState,
  maxSteps = 10000
): { state: CpuState; steps: number; halted: boolean; error?: string } {
  let state = cloneState(initialState);
  let steps = 0;

  while (steps < maxSteps) {
    if (state.pc >= program.instructions.length) {
      if (state.br !== 0) {
        return { state, steps, halted: true, error: 'Halted with non-zero BR' };
      }
      return { state, steps, halted: true };
    }

    const result = stepForward(program, state);
    if (!result.ok) {
      return { state: result.state, steps, halted: false, error: result.error };
    }
    state = result.state;
    steps++;

    if (result.halted) {
      if (state.br !== 0) {
        return { state, steps, halted: true, error: 'Halted with non-zero BR' };
      }
      return { state, steps, halted: true };
    }
  }

  return { state, steps, halted: false, error: `Max steps (${maxSteps}) exceeded` };
}