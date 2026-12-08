# Reversible Computing

An interactive engineering laboratory for exploring **logical reversibility**, **bijective CPU architectures**, **Toffoli/CNOT circuit synthesis**, and **adiabatic CMOS charge recovery** directly in the browser.

Inspired by MIT's **Pendulum** reversible processor (`PISA`) and modern adiabatic silicon research (such as resonant clock-powered reversible logic).

**Live Demo:** [ostrov322.github.io/reversible-computing](https://ostrov322.github.io/reversible-computing/) · **Deep-Dive Essay:** [Architectural Analysis: Where Adiabatic & Reversible Silicon Actually Fits](./docs/ARCHITECTURE_ANALYSIS.md)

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
- **Topology & Silicon comparison:** Side-by-side log-log curves for **Static CMOS**, semi-adiabatic **PFAL** (showing the `½·C·Vth²` diode-threshold floor), and fully reversible **2LAL**, calibrated for **Sky130 (130 nm, 1.8 V)** and **Scaled 22 nm (0.8 V)** presets with Landauer's `k_B T ln 2` thermal bound — overlaid directly with **empirical Sky130 `ngspice` Half Adder measurements** (`1–500 MHz`) and an interactive summary table.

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
npm test            # exhaustive Vitest suite (74 tests across PISA, circuits, physics, and Sky130 data)
npm run build       # builds static bundle to dist/ (GitHub Pages ready)
```

---

## SkyWater SKY130 SPICE Benchmark (`ngspice 44.2`)

To ground the browser lab in real BSIM4 silicon transistor physics, the `spice/` suite simulates complete **Half Adder** (`Sum`, `Carry`) cells on open-source **SkyWater SKY130** (`sky130_fd_pr` `tt @ 27 °C`, `Vdd = 1.8 V`, symmetric `C_L = 20 fF` load per output) across `1–500 MHz`:

- **Static CMOS:** Standard restoring NAND/INV/AND-OR Half Adder (`VDD = 1.8 V`).
- **4-Phase Pipelined PFAL (`φ3→φ0`):** Cross-coupled regenerative latch with adiabatic NMOS logic trees (exhibits `½·C·Vth²` non-adiabatic recovery loss and hits its 130 nm RC evaluation cutoff above `300 MHz`).
- **Reversible 2LAL Transmission-Gate Half Adder:** Dual-rail complementary transmission-gate XOR/AND logic powered directly from trapezoidal `φ0`, eliminating diode-drop clamping and achieving nearly pure `∝ f` adiabatic scaling down to the leakage U-minimum.
- **Measurement methodology:** All 4 input combinations (`00 → 01 → 10 → 11 → 00`) are simulated in transient SPICE over `[T, 5T]` after settling so periodic energy balance `E_op = E_cycle / 4` holds cleanly, verified by `.meas tran` truth-table checks and negative tank current verification (`i_min < 0`).

### Measured Energy per Half-Adder Operation

| Frequency | Static CMOS | PFAL (Semi-Adiabatic) | 2LAL Reversible TG | CMOS / 2LAL Gain |
|----------:|------------:|----------------------:|-------------------:|-----------------:|
| **1 MHz** | 59.01 fJ | 28.69 fJ | 1.37 fJ | **43.1×** |
| **2 MHz** | 63.27 fJ | 30.28 fJ | **0.67 fJ** | **94.0×** *(Leakage U-min)* |
| **5 MHz** | 60.55 fJ | 32.67 fJ | 1.16 fJ | **52.3×** |
| **10 MHz** | 58.93 fJ | 34.77 fJ | 2.18 fJ | **27.1×** |
| **20 MHz** | 59.69 fJ | 37.37 fJ | 4.89 fJ | **12.2×** |
| **50 MHz** | 58.50 fJ | 42.69 fJ | 11.73 fJ | **5.0×** |
| **100 MHz** | 58.10 fJ | 50.43 fJ | 22.43 fJ | **2.6×** |
| **200 MHz** | 58.11 fJ | 64.54 fJ | 40.17 fJ | **1.4×** |
| **300 MHz** | 57.87 fJ | 75.90 fJ | 54.20 fJ | **1.1×** |
| **500 MHz** | 57.87 fJ | *RC cutoff (> 300 MHz)* | 74.81 fJ | **0.8×** *(2LAL > CMOS)* |

![Sky130 Energy vs Frequency](./spice/results/sky130_energy_vs_freq.png)

![Sky130 2LAL 10 MHz Waveforms](./spice/results/sky130_waveforms_10mhz.png)

### Reproducing the SPICE Sweep Locally

Requirements: **`ngspice` ≥ 42** (with `skywaterpdk` / `hsa` behavior enabled — see [`spice/.spiceinit`](./spice/.spiceinit)), **Python ≥ 3.11**, and the open **Sky130 PDK** via `volare`.

```bash
python3 -m venv spice/.venv
spice/.venv/bin/pip install -r spice/requirements.txt

# Download SkyWater SKY130A models via Volare (include-minimal is sufficient, ~216 MB)
spice/.venv/bin/volare enable --pdk sky130 c6d73a35f524070e85faff4a6a9eef49553ebc2b

# Run automated SPICE physics & truth-table verification (11 pytest checks)
spice/.venv/bin/pytest -v spice/tests/test_spice_benchmark.py

# Regenerate src/data/sky130_half_adder.json and spice/results/*.png
spice/.venv/bin/python spice/benchmark.py
```

> Empirical outputs are committed at [`src/data/sky130_half_adder.json`](./src/data/sky130_half_adder.json) and rendered directly inside the web lab's Energy Explorer tab.

---

## Architectural Analysis

Where does adiabatic & reversible silicon actually fit in modern hardware? Read the engineering breakdown in [**Architectural Analysis: Where Adiabatic & Reversible Silicon Actually Fits**](./docs/ARCHITECTURE_ANALYSIS.md), covering:
- **Three CMOS tiers** (`Static CMOS`, quasi-adiabatic `PFAL`/`ECRL` with its $\frac{1}{2}CV_{th}^2$ floor, and logically reversible `2LAL` + `uncompute`)
- **Why reversible x86 DBT fails** (history-tape garbage & SRAM/DRAM movement cost invert VLIW DBT economics)
- **Five hard silicon walls** (on-chip inductors vs. Moore's Law, fixed LC resonance vs. DVFS/deep sleep, leakage U-curve, 2–4× area overhead, and Amdahl's Law / memory wall)
- **Production charge-recovery silicon today** (AMD Piledriver–Excavator & IBM POWER8/z13 resonant clock meshes, DRAM bitline charge sharing, display column drivers)
- **Heterogeneous SoCs** pairing standard CMOS P/E-cores with statically scheduled reversible accelerators for crypto (`SHA-256`, `AES`) and dense AI/matrix kernels.

---

## Repository Structure

```text
.github/workflows/   # CI (typecheck/test/build) & GitHub Pages deployment
docs/
└── ARCHITECTURE_ANALYSIS.md
src/
├── core/
│   ├── pisa/        # Reversible assembler, stateless forward/backward VM, presets
│   ├── circuits/    # NOT/CNOT/Toffoli synthesizers, Cuccaro & Bennett uncompute, .real/QASM export
│   └── adiabatic/   # RC-ramp dissipation physics, 4-phase clock sampler, benchmark dataset types
├── data/
│   └── sky130_half_adder.json  # Empirical ngspice Sky130 benchmark (1–500 MHz)
└── ui/
    ├── App.tsx
    ├── styles.css
    └── components/  # CpuLab, CircuitLab, AdiabaticLab interactive tabs + SVG instruments
spice/
├── .spiceinit       # Sky130 ngbehavior=hsa / skywaterpdk settings
├── netlists.py      # CMOS, 4-phase PFAL, and Reversible 2LAL Half Adder netlist builders
├── benchmark.py     # Frequency sweep runner, JSON exporter, and matplotlib plotter
├── requirements.txt
├── results/         # Generated Sky130 plots (PNG)
└── tests/
    └── test_spice_benchmark.py
tests/
├── pisa.test.ts
├── circuits.test.ts
└── adiabatic.test.ts
```

---

## License

[MIT](./LICENSE) © 2026 Ostrov322
