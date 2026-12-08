# Reversible Computing

An interactive engineering laboratory for exploring **logical reversibility**, **bijective CPU architectures**, **Toffoli/CNOT circuit synthesis**, and **adiabatic CMOS charge recovery** directly in the browser.

Inspired by MIT's **Pendulum** reversible processor (`PISA`) and modern adiabatic silicon research (such as resonant clock-powered reversible logic).

---

## What's Inside (3 Interactive Labs)

### 1. Reversible CPU Simulator (`PISA`)
A pure, zero-history-stack 32-bit reversible virtual machine (`src/core/pisa/`):
- **Bijective ISA:** `ADD`, `SUB`, `XOR`, `ADDI`, `SUBI`, `XORI`, `NEG`, `ROTL`, `ROTR`, `SWAP`, `EXCH rd, [rs]` (swap-only memory), and `NOP`.
- **Static reversibility checks:** Assembler rejects destructive self-register forms (`ADD r1, r1`, `XOR r2, r2`, `EXCH r1, [r1]`) at compile time.
- **Paired conditional branches & loops:** `BEQ`/`FROMEQ`, `BNE`/`FROMNE`, `BLT`/`FROMLT`, `BGE`/`FROMGE`, `BRA`/`FROMBRA` share matching signed `delta` offsets into the branch register `BR`. Forward skip blocks verify that neither condition register is mutated inside the skipped body, making **backward execution** (`◀ Step Back` / `⏮ Reverse All`) bit-for-bit exact without storing execution history.
- **Built-in presets:**
  - `Fibonacci`: Reversible loop (`FROMNE` / `BNE`) computing `F(7) = 13`.
  - `Paired If / Else`: Complementary conditional branches with full forward/backward symmetry.
  - `Bennett Uncompute`: Compute → Copy → Uncompute pattern leaving scratchpad `r4 = 0`.
  - `ROTL Feistel Cipher`: Two-round block cipher with uncomputed scratch registers and `EXCH` memory swap; stepping backward decrypts ciphertext bit-for-bit.

### 2. Toffoli Circuit Synthesizer (`NOT` / `CNOT` / `Toffoli`)
Procedural reversible arithmetic synthesis and interactive gate-network stepper (`src/core/circuits/`):
- **Synthesizers:** Half Adder, Full Adder, 1–4-bit Ripple-Carry Adder, **Cuccaro `MAJ`/`UMA` in-place Adder**, and 2×2 Multiplier.
- **Bennett Uncompute toggle:** Compare raw circuits carrying uncleaned intermediate `garbage` wires against `Compute → Copy → Uncompute` transformations that copy only logical outputs and restore every ancilla back to `0`.
- **Exhaustive formal check (`verifyCircuit`):** Tests all `2^k` input vectors for exact arithmetic, full bijectivity under backward simulation, and `0`-restoration of all ancillas.
- **Interactive SVG diagram & exports:** Click input bits on the wire rails, scrub step-by-step across gates, and copy RevLib (`.real`) or OpenQASM 2.0 netlists.

### 3. Adiabatic CMOS Energy & Power-Clock Explorer
Closed-form RC-ramp physics and 4-phase resonant power-clock oscilloscope (`src/core/adiabatic/`):
- **4-Phase Trapezoidal Power-Clock (`φ0…φ3`):** Visualizes `EVAL → HOLD → RECOVER → WAIT` phases alongside capacitor node voltage `V_out(t)` and bidirectional load current `I(t)` (charge draw vs. charge returning to the LC resonant tank).
- **Exact RC-Ramp + Settling Model:** Models `E(f)` from sub-adiabatic leakage dominance through linear adiabatic scaling (`∝ (R·C / T_ramp) · C · Vdd²`) up to non-adiabatic fast-edge saturation (`½·C·Vdd²`).
- **Topology comparison:** Side-by-side log-log curves for **Static CMOS**, semi-adiabatic **PFAL** (showing the `½·C·Vth²` diode-threshold floor), and fully reversible **2LAL**, calibrated for **Sky130 (130 nm, 1.8 V)** and **Scaled 22 nm (0.8 V)** presets with Landauer's `k_B T ln 2` thermal bound.

---

## Quickstart

Requirements: **Node.js ≥ 20** and **npm**.

```bash
npm install
npm run dev
```

Open the local Vite URL printed in the terminal (default `http://localhost:5173`).

### Tests, Typecheck & Production Build

```bash
npm run typecheck   # strict TypeScript check (src + tests)
npm test            # exhaustive Vitest suite (71 tests across PISA, circuits, and physics)
npm run build       # builds static bundle to dist/ (GitHub Pages ready)
```

---

## Repository Structure

```text
src/
├── core/
│   ├── pisa/        # Reversible assembler, stateless forward/backward VM, presets
│   ├── circuits/    # NOT/CNOT/Toffoli synthesizers, Cuccaro & Bennett uncompute, .real/QASM export
│   └── adiabatic/   # RC-ramp dissipation physics, 4-phase clock sampler, benchmark dataset types
├── ui/
│   ├── App.tsx
│   ├── styles.css
│   └── components/  # CpuLab, CircuitLab, AdiabaticLab interactive tabs + SVG instruments
tests/
├── pisa.test.ts
├── circuits.test.ts
└── adiabatic.test.ts
```

---

## Roadmap — Stage 2: Open-Silicon SPICE Benchmark (`Sky130`)

Stage 1 pairs exact analytical physics with live interactive simulation. Stage 2 will add a reproducible `spice/` suite driven by `ngspice` and open **SkyWater SKY130** BSIM4 transistor models to sweep Static CMOS, `PFAL`, and `2LAL` adders across frequencies and feed empirical measurements directly into `MeasuredBenchmarkDataset` in the Energy Explorer tab.

---

## License

[MIT](./LICENSE) © 2026 Ostrov322
