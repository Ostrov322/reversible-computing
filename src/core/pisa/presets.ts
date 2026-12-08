import { PresetProgram } from './types';

export const presets: PresetProgram[] = [
  {
    id: 'fibonacci',
    title: 'Fibonacci',
    subtitle: 'Reversible loop computing F(n)',
    description:
      'Computes Fibonacci number F(7) = 13 using a reversible loop with paired FROMNE/BNE.\n' +
      'Registers: r1=counter (0..n), r2=F(n), r3=F(n-1), r4=limit (7).\n' +
      'Notice the loop entry/exit brackets: FROMNE checks loop entry (r1 != 0), while BNE checks loop exit (r1 != r4).\n' +
      'Running backward from the halted state cleanly unwinds all iterations back to zero.',
    source: `
# Fibonacci F(n) in r2
# r1 = counter (0 to n), r2 = F(n), r3 = F(n-1), r4 = limit (n)
# Result after halt: r2 = F(7) = 13, r3 = F(6) = 8, r1 = 7

    ADDI r2, 1      # r2 = 1 (F(1))
    ADDI r4, 7      # r4 = 7 (iteration limit)

loop_top:
    FROMNE r1, r0, loop_back  # entry guard: r1==0 from above, r1!=0 on back-edge
    ADD r2, r3                # r2 = F(k) + F(k-1) = F(k+1)
    SWAP r2, r3               # (r2, r3) = (F(k), F(k+1))
    ADDI r1, 1                # counter++
loop_back:
    BNE r1, r4, loop_top      # repeat while counter != limit

    SWAP r2, r3               # place F(7)=13 in r2, F(6)=8 in r3
    NOP
`.trim(),
    initialRegs: { 1: 0, 3: 0 },
  },
  {
    id: 'paired_if',
    title: 'Paired If / Else',
    subtitle: 'Reversible conditional via complementary paired branches',
    description:
      'Demonstrates reversible conditional execution without losing control-flow history:\n' +
      '  Block 1 (BNE/FROMNE): executes ADD r3, r4 only when r1 == r2.\n' +
      '  Block 2 (BEQ/FROMEQ): executes SUB r3, r4 only when r1 != r2.\n' +
      'Neither block modifies r1 or r2 inside the branch body, so stepping backward knows\n' +
      'with 100% certainty which path ran.',
    source: `
# Paired if/else: if (r1 == r2) { r3 += r4 } else { r3 -= r4 }
# Try changing r2 immediate (e.g. 41) to test the else path!

    ADDI r1, 42     # r1 = 42
    ADDI r2, 42     # r2 = 42 (change to 41 to take else path)
    ADDI r3, 100    # accumulator
    ADDI r4, 50     # addend

if_eq:
    BNE r1, r2, end_eq       # skip then-block if r1 != r2
    ADD r3, r4               # then: r3 = r3 + r4
end_eq:
    FROMNE r1, r2, if_eq     # paired check ensures forward/backward agreement

if_ne:
    BEQ r1, r2, end_ne       # skip else-block if r1 == r2
    SUB r3, r4               # else: r3 = r3 - r4
end_ne:
    FROMEQ r1, r2, if_ne     # paired check ensures forward/backward agreement

    NOP
`.trim(),
    initialRegs: {},
  },
  {
    id: 'bennett_uncompute',
    title: 'Bennett Uncompute',
    subtitle: 'Compute-copy-uncompute pattern',
    description:
      "Implements Bennett's compute-copy-uncompute pattern at the register level:\n" +
      '1. Compute f(x) = (r1 + r2) ^ r3 into scratchpad ancilla r4.\n' +
      '2. Copy result from r4 into clean output r5 via reversible XOR.\n' +
      '3. Run the inverse sequence on r4 so r4 returns strictly to 0 (zero garbage).\n' +
      'Final state preserves inputs (r1..r3), holds output in r5, and leaves r4 = 0.',
    source: `
# Bennett uncompute: f(x) = (r1 + r2) ^ r3
# Ancilla: r4 (cleaned back to 0), Output: r5

    ADDI r1, 10     # input a = 10
    ADDI r2, 20     # input b = 20
    ADDI r3, 5      # input c = 5

# ---- Compute phase: r4 = (r1 + r2) ^ r3 ----
    ADD r4, r1      # r4 = r1
    ADD r4, r2      # r4 = r1 + r2
    XOR r4, r3      # r4 = (r1 + r2) ^ r3 = 27

# ---- Copy phase: r5 ^= r4 ----
    XOR r5, r4      # r5 = 27

# ---- Uncompute phase: restore r4 -> 0 ----
    XOR r4, r3      # r4 = r1 + r2
    SUB r4, r2      # r4 = r1
    SUB r4, r1      # r4 = 0 (clean ancilla!)

    NOP
`.trim(),
    initialRegs: {},
  },
  {
    id: 'rotl_cipher',
    title: 'ROTL Feistel Cipher',
    subtitle: 'Bijective 2-round encryption with clean uncomputed scratch',
    description:
      'A 2-round reversible Feistel block cipher using XOR, ADD, ROTL, SWAP, and EXCH.\n' +
      'Plaintext starts in r1, r2 (loaded via initial registers) and key material in r3, r4.\n' +
      'Each round computes F(R) into r5, XORs it into L, then uncomputes r5 back to 0.\n' +
      'Finally EXCH swaps R with mem[0]. Clicking Reverse / Step Back decrypts bit-for-bit!',
    source: `
# 2-round reversible Feistel cipher (stepBackward decrypts bit-for-bit!)
# Initial state: r1=L, r2=R, r3=K0, r4=K1, r5=0 (scratch), r6=0 (mem idx)

# ---- Round 0: compute F(R, K0), mix into L, uncompute r5 ----
    XOR r5, r2           # r5 = R
    ADD r5, r3           # r5 = R + K0
    ROTL r5, 7           # r5 = ROTL(R + K0, 7)
    XOR r1, r5           # L ^= F(R, K0)
    ROTR r5, 7           # uncompute r5 -> R + K0
    SUB r5, r3           # uncompute r5 -> R
    XOR r5, r2           # uncompute r5 -> 0
    SWAP r1, r2          # swap (L, R)

# ---- Round 1: compute F(R, K1), mix into L, uncompute r5 ----
    XOR r5, r2
    ADD r5, r4
    ROTL r5, 11
    XOR r1, r5
    ROTR r5, 11
    SUB r5, r4
    XOR r5, r2
    SWAP r1, r2

# ---- Exchange R with memory cell mem[0] ----
    EXCH r2, [r6]
    NOP
`.trim(),
    initialRegs: {
      1: 0x12345678,
      2: 0x9abcdef0,
      3: 0x1337cafe,
      4: 0xdeadbeef,
      5: 0,
      6: 0,
    },
    initialMemory: { 0: 0 },
  },
];
