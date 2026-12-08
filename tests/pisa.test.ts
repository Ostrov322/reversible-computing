import { describe, it, expect, beforeAll } from 'vitest';
import {
  assemble,
  createInitialState,
  stepForward,
  stepBackward,
  runProgram,
  presets,
  SHOWCASE_PROGRAMS,
  decodeAsciiPair,
  statesBitEqual,
  Program,
  CpuState,
} from '../src/core/pisa';

describe('PISA Assembler', () => {
  it('parses registers case-insensitively', () => {
    const prog = assemble('ADD R1, r2\nadd r3, R4');
    expect(prog.ok).toBe(true);
    expect(prog.instructions[0].rd).toBe(1);
    expect(prog.instructions[0].rs).toBe(2);
    expect(prog.instructions[1].rd).toBe(3);
    expect(prog.instructions[1].rs).toBe(4);
  });

  it('parses labels and comments', () => {
    const prog = assemble(`
loop:  ADD r1, r2  # comment
       SUB r3, r4  ; another comment
       XOR r5, r6  // third comment
    `);
    expect(prog.ok).toBe(true);
    expect(prog.labels.loop).toBe(0);
    expect(prog.instructions.length).toBe(3);
  });

  it('rejects destructive self-register ADD r1, r1', () => {
    const prog = assemble('ADD r1, r1');
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('Destructive self-register'))).toBe(true);
  });

  it('rejects destructive self-register XOR r2, r2', () => {
    const prog = assemble('XOR r2, r2');
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('Destructive self-register'))).toBe(true);
  });

  it('rejects destructive self-register SWAP r0, r0', () => {
    const prog = assemble('SWAP r0, r0');
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('Destructive self-register'))).toBe(true);
  });

  it('rejects destructive self-register EXCH r1, [r1]', () => {
    const prog = assemble('EXCH r1, [r1]');
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('Destructive self-register'))).toBe(true);
  });

  it('rejects unpaired BEQ (undefined label)', () => {
    const prog = assemble('BEQ r1, r2, target\nNOP');
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('Undefined label'))).toBe(true);
  });

  it('rejects BEQ targeting non-FROM instruction', () => {
    const prog = assemble('BEQ r1, r2, target\ntarget: NOP');
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('target must be a FROM'))).toBe(true);
  });

  it('rejects mismatched BEQ/FROMEQ registers in forward skip', () => {
    const prog = assemble(`
if_start:
    BEQ r1, r2, else_block
    ADD r3, r4
else_block:
    FROMEQ r1, r3, if_start  # r2 vs r3 mismatch
    NOP
    `);
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('identical condition registers'))).toBe(true);
  });

  it('rejects mutating condition register inside forward skip', () => {
    const prog = assemble(`
if_start:
    BEQ r1, r2, else_block
    ADDI r1, 1   # modifies r1 (condition reg)
else_block:
    FROMEQ r1, r2, if_start
    NOP
    `);
    expect(prog.ok).toBe(false);
    expect(prog.diagnostics.some(d => d.message.includes('modifies condition register'))).toBe(true);
  });

  it('accepts valid backward loop with different conditions', () => {
    const prog = assemble(`
loop_top: FROMNE r3, r0, loop_end
    ADDI r3, 1
loop_end: BNE r3, r4, loop_top
    NOP
    `);
    expect(prog.ok).toBe(true);
  });
});

describe('PISA VM - Arithmetic', () => {
  let prog: Program;

  beforeAll(() => {
    prog = assemble(`
    ADDI r1, 0xFFFFFFFF
    ADDI r2, 1
    ADD r1, r2      # r1 = 0 (wraparound)
    SUB r1, r2      # r1 = 0xFFFFFFFF
    NEG r1          # r1 = 1
    XOR r1, r2      # r1 = 0
    ADDI r1, 0x80000000
    ROTL r1, 1      # r1 = 1
    ROTR r1, 1      # r1 = 0x80000000
    `);
  });

  it('handles 32-bit wraparound ADD/SUB', () => {
    const state = createInitialState();
    const result = runProgram(prog, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[1]).toBe(0x80000000);
  });

  it('NEG is self-inverse', () => {
    const state = createInitialState({ 1: 12345 });
    const prog2 = assemble('NEG r1\nNEG r1');
    const result = runProgram(prog2, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[1]).toBe(12345);
  });

  it('ROTL/ROTR are inverses', () => {
    const state = createInitialState({ 1: 0x12345678 });
    const prog2 = assemble('ROTL r1, 7\nROTR r1, 7');
    const result = runProgram(prog2, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[1]).toBe(0x12345678);
  });

  it('ROTL by 0 and 32 are no-ops', () => {
    const state = createInitialState({ 1: 0xDEADBEEF });
    const prog2 = assemble('ROTL r1, 0\nROTL r1, 32');
    const result = runProgram(prog2, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[1]).toBe(0xDEADBEEF);
  });

  it('SWAP is self-inverse', () => {
    const state = createInitialState({ 1: 0xAAAAAAAA, 2: 0x55555555 });
    const prog2 = assemble('SWAP r1, r2\nSWAP r1, r2');
    const result = runProgram(prog2, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[1]).toBe(0xAAAAAAAA);
    expect(result.state.regs[2]).toBe(0x55555555);
  });

  it('EXCH swaps register with memory', () => {
    const state = createInitialState({ 0: 5, 1: 0x11111111 }, { 5: 0x22222222 });
    const prog2 = assemble('EXCH r1, [r0]\nEXCH r1, [r0]');
    const result = runProgram(prog2, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[1]).toBe(0x11111111);
    expect(result.state.memory[5]).toBe(0x22222222);
  });
});

describe('PISA VM - Branches', () => {
  it('BEQ/BNE/BLT/BGE/BRA forward/backward', () => {
    const prog = assemble(`
    ADDI r1, 5
    ADDI r2, 5
if_start:
    BEQ r1, r2, else_block
    ADDI r3, 1      # then-block (skipped since equal)
bra_skip:
    BRA from_bra
else_block:
    FROMEQ r1, r2, if_start
    ADDI r4, 10    # else-block
from_bra:
    FROMBRA bra_skip
after_if:
    NOP
    `);
    expect(prog.ok).toBe(true);
    const state = createInitialState();
    const result = runProgram(prog, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[3]).toBe(0);   // then-block skipped
    expect(result.state.regs[4]).toBe(10);  // else-block executed
  });

  it('BLT/BGE use signed 32-bit comparison', () => {
    const prog = assemble(`
    ADDI r1, 0xFFFFFFFF  # -1 signed
    ADDI r2, 1
if_start:
    BLT r1, r2, less
    ADDI r3, 100        # then-block (skipped)
bra_skip:
    BRA from_bra
less:
    FROMLT r1, r2, if_start
    ADDI r4, 200    # else-block
from_bra:
    FROMBRA bra_skip
after_if:
    NOP
    `);
    expect(prog.ok).toBe(true);
    const state = createInitialState();
    const result = runProgram(prog, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[3]).toBe(0);
    expect(result.state.regs[4]).toBe(200);
  });
});

describe('PISA VM - Reversibility (stepForward/stepBackward)', () => {
  function testReversibility(presetId: string) {
    const preset = presets.find(p => p.id === presetId);
    if (!preset) throw new Error(`Preset ${presetId} not found`);

    const prog = assemble(preset.source);
    expect(prog.ok).toBe(true);
    expect(prog.diagnostics.length).toBe(0);

    const initialState = createInitialState(preset.initialRegs, preset.initialMemory);
    const runResult = runProgram(prog, initialState);
    expect(runResult.halted).toBe(true);
    expect(runResult.state.pc).toBe(prog.instructions.length);
    expect(runResult.state.br).toBe(0);

    const forwardSteps = runResult.steps;
    const finalState = runResult.state;

    // Test step-by-step reversibility at every intermediate step
    let state = createInitialState(preset.initialRegs, preset.initialMemory);
    const snapshots: CpuState[] = [cloneEssential(state)];

    for (let i = 0; i < forwardSteps; i++) {
      const fwd = stepForward(prog, state);
      expect(fwd.ok).toBe(true);
      state = fwd.state;
      snapshots.push(cloneEssential(state));

      // Immediately step backward and verify
      const bwd = stepBackward(prog, state);
      expect(bwd.ok).toBe(true);
      const restored = cloneEssential(bwd.state);
      const expected = snapshots[i];
      expect(restored.regs).toEqual(expected.regs);
      expect(restored.memory).toEqual(expected.memory);
      expect(restored.pc).toBe(expected.pc);
      expect(restored.br).toBe(expected.br);
    }

    // Full backward run from final state
    let backState = cloneEssential(finalState);
    backState = { ...backState, stepsExecuted: 0, forwardSteps: 0, backwardSteps: 0 };
    for (let i = 0; i < forwardSteps; i++) {
      const bwd = stepBackward(prog, backState);
      expect(bwd.ok).toBe(true);
      backState = bwd.state;
    }
    expect(backState.pc).toBe(0);
    expect(backState.br).toBe(0);
    expect(backState.regs).toEqual(initialState.regs);
    expect(backState.memory).toEqual(initialState.memory);
  }

  it('fibonacci preset is reversible', () => testReversibility('fibonacci'));
  it('paired_if preset is reversible', () => testReversibility('paired_if'));
  it('bennett_uncompute preset is reversible', () => testReversibility('bennett_uncompute'));
  it('rotl_cipher preset is reversible', () => testReversibility('rotl_cipher'));
});

describe('PISA Presets - Expected Outputs', () => {
  it('fibonacci computes F(7) = 13', () => {
    const preset = presets.find(p => p.id === 'fibonacci')!;
    const prog = assemble(preset.source);
    const state = createInitialState(preset.initialRegs);
    const result = runProgram(prog, state);
    expect(result.halted).toBe(true);
    // F(7) = 13, F(6) = 8
    expect(result.state.regs[2]).toBe(13); // r2 = F(7)
    expect(result.state.regs[3]).toBe(8);  // r3 = F(6)
    expect(result.state.regs[1]).toBe(7);  // r1 = 7 (counter reached limit)
  });

  it('bennett_uncompute leaves ancilla r4 = 0', () => {
    const preset = presets.find(p => p.id === 'bennett_uncompute')!;
    const prog = assemble(preset.source);
    const state = createInitialState(preset.initialRegs);
    const result = runProgram(prog, state);
    expect(result.halted).toBe(true);
    expect(result.state.regs[4]).toBe(0);  // ancilla cleaned
    expect(result.state.regs[5]).toBe((10 + 20) ^ 5); // r5 = result = 30 ^ 5 = 27
  });

  it('rotl_cipher encrypts and decrypts bit-for-bit', () => {
    const preset = presets.find(p => p.id === 'rotl_cipher')!;
    const prog = assemble(preset.source);
    const plaintext = createInitialState(preset.initialRegs, preset.initialMemory);
    const encrypt = runProgram(prog, plaintext);
    expect(encrypt.halted).toBe(true);
    const forwardSteps = encrypt.steps;

    // Decrypt by running backward the same number of steps
    let ciphertext = cloneEssential(encrypt.state);
    ciphertext.stepsExecuted = 0;
    ciphertext.forwardSteps = 0;
    ciphertext.backwardSteps = 0;
    for (let i = 0; i < forwardSteps; i++) {
      const bwd = stepBackward(prog, ciphertext);
      expect(bwd.ok).toBe(true);
      ciphertext = bwd.state;
    }
    expect(ciphertext.pc).toBe(0);
    expect(ciphertext.br).toBe(0);
    expect(ciphertext.regs).toEqual(plaintext.regs);
    expect(ciphertext.memory).toEqual(plaintext.memory);
  });

  it('paired_if executes both then and else paths accurately and unwinds cleanly', () => {
    const preset = presets.find(p => p.id === 'paired_if')!;

    // Case 1: r1 == r2 -> then-block (100 + 50 = 150)
    const thenProg = assemble(preset.source);
    expect(thenProg.ok).toBe(true);
    const thenInit = createInitialState();
    const thenRes = runProgram(thenProg, thenInit);
    expect(thenRes.halted).toBe(true);
    expect(thenRes.state.br).toBe(0);
    expect(thenRes.state.regs[3]).toBe(150);

    // Unwind then-path completely
    let revThen = cloneEssential(thenRes.state);
    for (let i = 0; i < thenRes.steps; i++) {
      const bwd = stepBackward(thenProg, revThen);
      expect(bwd.ok).toBe(true);
      revThen = bwd.state;
    }
    expect(revThen.pc).toBe(0);
    expect(revThen.br).toBe(0);
    expect(revThen.regs).toEqual(thenInit.regs);

    // Case 2: r1 != r2 -> else-block (100 - 50 = 50)
    const elseSource = preset.source.replace('ADDI r2, 42', 'ADDI r2, 41');
    const elseProg = assemble(elseSource);
    expect(elseProg.ok).toBe(true);
    const elseInit = createInitialState();
    const elseRes = runProgram(elseProg, elseInit);
    expect(elseRes.halted).toBe(true);
    expect(elseRes.state.br).toBe(0);
    expect(elseRes.state.regs[3]).toBe(50);

    // Unwind else-path completely
    let revElse = cloneEssential(elseRes.state);
    for (let i = 0; i < elseRes.steps; i++) {
      const bwd = stepBackward(elseProg, revElse);
      expect(bwd.ok).toBe(true);
      revElse = bwd.state;
    }
    expect(revElse.pc).toBe(0);
    expect(revElse.br).toBe(0);
    expect(revElse.regs).toEqual(elseInit.regs);
  });
});

describe('PISA VM - Edge Cases', () => {
  it('stepBackward at start returns atStart=true', () => {
    const prog = assemble('NOP');
    const state = createInitialState();
    const result = stepBackward(prog, state);
    expect(result.ok).toBe(true);
    expect(result.atStart).toBe(true);
    expect(result.executedPc).toBeNull();
  });

  it('stepForward at halt returns halted=true', () => {
    const prog = assemble('NOP');
    const state = createInitialState();
    const fwd = stepForward(prog, state);
    expect(fwd.halted).toBe(true);
    const fwd2 = stepForward(prog, fwd.state);
    expect(fwd2.halted).toBe(true);
    expect(fwd2.ok).toBe(true);
  });

  it('EXCH out of bounds returns error', () => {
    const prog = assemble('ADDI r1, 100\nEXCH r0, [r1]');
    const state = createInitialState();
    // Step 1: ADDI r1, 100
    const step1 = stepForward(prog, state);
    expect(step1.ok).toBe(true);
    // Step 2: EXCH r0, [r1] with r1=100 (out of bounds)
    const step2 = stepForward(prog, step1.state);
    expect(step2.ok).toBe(false);
    expect(step2.error).toContain('out of bounds');
  });

  it('runProgram respects maxSteps', () => {
    const prog = assemble(`
    ADDI r1, 0
    ADDI r4, 100
loop_top:
    FROMNE r1, r0, loop_back
    ADDI r1, 1
loop_back:
    BNE r1, r4, loop_top
loop_end:
    NOP
    `);
    const state = createInitialState();
    const result = runProgram(prog, state, 10);
    expect(result.halted).toBe(false);
    expect(result.error).toContain('Max steps');
    expect(result.steps).toBe(10);
  });
});

function cloneEssential(state: CpuState): CpuState {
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

describe('Showcase Programs (20Hz Live Terminal)', () => {
  it('feistel_rev_cpu encrypts "REV_CPU!" in 54 forward ticks and decrypts bit-exactly', () => {
    const def = SHOWCASE_PROGRAMS.find((p) => p.id === 'feistel_rev_cpu')!;
    const prog = assemble(def.source);
    expect(prog.ok).toBe(true);

    const initial = createInitialState(def.initialRegs, def.initialMemory);
    expect(decodeAsciiPair(initial.regs[1], initial.regs[2])).toBe('REV_CPU!');

    let cur = cloneEssential(initial);
    let steps = 0;
    while (steps < 200) {
      const r = stepForward(prog, cur);
      expect(r.ok).toBe(true);
      cur = r.state;
      steps++;
      if (r.halted) break;
    }

    expect(steps).toBe(def.expectedForwardSteps);
    expect(cur.regs[5]).toBe(0); // ancilla restored cleanly to 0
    expect(cur.memory[0]).not.toBe(0); // ciphertext word swapped into mem[0]
    expect(decodeAsciiPair(cur.regs[1], cur.regs[2])).not.toBe('REV_CPU!');

    for (let i = 0; i < steps; i++) {
      const r = stepBackward(prog, cur);
      expect(r.ok).toBe(true);
      cur = r.state;
      if (i === steps - 1) expect(r.atStart).toBe(true);
    }

    expect(statesBitEqual(cur, initial)).toBe(true);
    expect(decodeAsciiPair(cur.regs[1], cur.regs[2])).toBe('REV_CPU!');
  });

  it('fibonacci_11 computes F(11)=89 in 59 steps and unwinds back to 0', () => {
    const def = SHOWCASE_PROGRAMS.find((p) => p.id === 'fibonacci_11')!;
    const prog = assemble(def.source);
    expect(prog.ok).toBe(true);

    const initial = createInitialState(def.initialRegs, def.initialMemory);
    let cur = cloneEssential(initial);
    let steps = 0;
    while (steps < 200) {
      const r = stepForward(prog, cur);
      expect(r.ok).toBe(true);
      cur = r.state;
      steps++;
      if (r.halted) break;
    }

    expect(steps).toBe(def.expectedForwardSteps);
    expect(cur.regs[2]).toBe(89);
    expect(cur.regs[3]).toBe(55);

    for (let i = 0; i < steps; i++) {
      const r = stepBackward(prog, cur);
      expect(r.ok).toBe(true);
      cur = r.state;
      if (i === steps - 1) expect(r.atStart).toBe(true);
    }

    expect(statesBitEqual(cur, initial)).toBe(true);
  });
});