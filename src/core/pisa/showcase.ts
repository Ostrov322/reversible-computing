import { CpuState, OpCode } from './types';

export interface ShowcaseProgram {
  id: 'feistel_rev_cpu' | 'fibonacci_11';
  title: string;
  badge: string;
  subtitle: string;
  source: string;
  initialRegs: Partial<Record<number, number>>;
  initialMemory?: Partial<Record<number, number>>;
  expectedForwardSteps: number;
  asciiMode?: boolean;
}

export type MicroStageId = 'fetch' | 'alu' | 'branch' | 'uncompute' | 'mem' | 'tank';

export const SHOWCASE_PROGRAMS: ShowcaseProgram[] = [
  {
    id: 'feistel_rev_cpu',
    title: '4-Round Feistel · "REV_CPU!"',
    badge: '54 ticks · Bit-exact decrypt',
    subtitle: 'Scrambles ASCII plaintext into mem[0] with clean ancilla r5, then reverses 54 cycles to zero loss.',
    asciiMode: true,
    expectedForwardSteps: 54,
    initialRegs: {
      1: 0x5245565f, // "REV_"
      2: 0x43505521, // "CPU!"
      3: 0x1337cafe,
      4: 4,
      5: 0,
      6: 0,
      7: 0,
    },
    initialMemory: { 0: 0 },
    source: `
# 4-round bijective Feistel cipher ("REV_CPU!")
# Scratchpad r5 is uncomputed to 0 each round; mem[0] swaps via EXCH
loop_top:
    FROMNE r7, r0, loop_back
    XOR r5, r2
    ADD r5, r3
    ADD r5, r7
    ROTL r5, 7
    XOR r1, r5
    ROTR r5, 7
    SUB r5, r7
    SUB r5, r3
    XOR r5, r2
    SWAP r1, r2
    ADDI r7, 1
loop_back:
    BNE r7, r4, loop_top
    EXCH r2, [r6]
    NOP
`.trim(),
  },
  {
    id: 'fibonacci_11',
    title: 'Fibonacci F(11) = 89',
    badge: '59 ticks · Paired loop unwind',
    subtitle: 'Computes F(11)=89 via paired FROMNE/BNE loop, then unrolls every iteration back to 0.',
    asciiMode: false,
    expectedForwardSteps: 59,
    initialRegs: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 },
    initialMemory: { 0: 0 },
    source: `
# Reversible Fibonacci loop F(11) = 89
    ADDI r2, 1
    ADDI r4, 11
loop_top:
    FROMNE r1, r0, loop_back
    ADD r2, r3
    SWAP r2, r3
    ADDI r1, 1
loop_back:
    BNE r1, r4, loop_top
    SWAP r2, r3
    NOP
`.trim(),
  },
];

export function hex32(val: number): string {
  return `0x${(val >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export function decodeAsciiPair(r1: number, r2: number): string {
  const words = [r1 >>> 0, r2 >>> 0];
  let out = '';
  for (const w of words) {
    for (let shift = 24; shift >= 0; shift -= 8) {
      const byte = (w >>> shift) & 0xff;
      out += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '·';
    }
  }
  return out;
}

export function classifyStage(
  op: OpCode | null,
  changedRegs: number[],
  regs: number[]
): { activeStages: MicroStageId[]; tag: string } {
  if (!op) {
    return { activeStages: [], tag: 'IDLE' };
  }

  const active = new Set<MicroStageId>(['fetch', 'tank']);
  let tag = 'ALU';

  const isBranch =
    op.startsWith('B') || op.startsWith('FROM');
  const isAlu =
    op === 'ADD' ||
    op === 'SUB' ||
    op === 'XOR' ||
    op === 'ADDI' ||
    op === 'SUBI' ||
    op === 'XORI' ||
    op === 'NEG' ||
    op === 'ROTL' ||
    op === 'ROTR' ||
    op === 'SWAP';

  if (isBranch) {
    active.add('branch');
    tag = op.startsWith('FROM') ? 'PAIRED-FROM' : 'PAIRED-BR';
  }
  if (isAlu) {
    active.add('alu');
  }
  if (changedRegs.includes(5)) {
    if (regs[5] === 0) {
      active.add('uncompute');
      tag = 'UNCOMPUTE→0';
    } else if (op === 'ROTR' || op === 'SUB' || op === 'XOR') {
      active.add('uncompute');
      if (tag === 'ALU') tag = 'UNCOMPUTE';
    }
  }
  if (op === 'EXCH') {
    active.add('mem');
    tag = 'SWAP-MEM';
  }
  if (op === 'NOP') {
    tag = 'HALT-NOP';
  }

  return { activeStages: Array.from(active), tag };
}

export function statesBitEqual(a: CpuState, b: CpuState): boolean {
  if (a.pc !== b.pc || a.br !== b.br) return false;
  if (a.regs.length !== b.regs.length || a.memory.length !== b.memory.length) {
    return false;
  }
  for (let i = 0; i < a.regs.length; i++) {
    if ((a.regs[i] >>> 0) !== (b.regs[i] >>> 0)) return false;
  }
  for (let i = 0; i < a.memory.length; i++) {
    if ((a.memory[i] >>> 0) !== (b.memory[i] >>> 0)) return false;
  }
  return true;
}
