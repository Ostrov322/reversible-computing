import { useMemo, useState } from 'react';
import {
  assemble,
  createInitialState,
  presets,
  runProgram,
  stepBackward,
  stepForward,
  type CpuState,
  type PresetProgram,
} from '../../core/pisa';
import { computeEnergyPoint, SKY130_DEFAULT_PARAMS } from '../../core/adiabatic';

const DEFAULT_PRESET = presets[0];

function formatHex32(val: number): string {
  return '0x' + (val >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function formatBinary32(val: number): string {
  return (val >>> 0).toString(2).padStart(32, '0').replace(/(.{4})/g, '$1 ').trim();
}

function formatJoules(j: number): string {
  if (j === 0) return '0 fJ';
  if (j >= 1e-9) return `${(j * 1e9).toFixed(2)} nJ`;
  if (j >= 1e-12) return `${(j * 1e12).toFixed(2)} pJ`;
  return `${(j * 1e15).toFixed(2)} fJ`;
}

export function CpuLab() {
  const [presetId, setPresetId] = useState<PresetProgram['id']>(DEFAULT_PRESET.id);
  const [source, setSource] = useState<string>(DEFAULT_PRESET.source);
  const [state, setState] = useState<CpuState>(() =>
    createInitialState(DEFAULT_PRESET.initialRegs, DEFAULT_PRESET.initialMemory)
  );
  const [changedRegs, setChangedRegs] = useState<number[]>([]);
  const [changedMem, setChangedMem] = useState<number[]>([]);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [lastActionNote, setLastActionNote] = useState<string>('Ready');

  const activePreset = useMemo(
    () => presets.find((p) => p.id === presetId) ?? DEFAULT_PRESET,
    [presetId]
  );

  const program = useMemo(() => assemble(source), [source]);

  const perGateEnergy = useMemo(
    () => computeEnergyPoint(10e6, SKY130_DEFAULT_PARAMS),
    []
  );

  // Illustrative 32-bit datapath gate-switching estimate per ISA step
  const GATES_PER_INSTR = 160;
  const cmosTotalJ = state.stepsExecuted * GATES_PER_INSTR * perGateEnergy.cmosJ;
  const adiabTotalJ = state.stepsExecuted * GATES_PER_INSTR * perGateEnergy.twoLalJ;

  const selectPreset = (id: PresetProgram['id']) => {
    const next = presets.find((p) => p.id === id) ?? DEFAULT_PRESET;
    setPresetId(next.id);
    setSource(next.source);
    setState(createInitialState(next.initialRegs, next.initialMemory));
    setChangedRegs([]);
    setChangedMem([]);
    setRuntimeError(null);
    setLastActionNote(`Loaded preset: ${next.title}`);
  };

  const handleSourceChange = (nextSource: string) => {
    setSource(nextSource);
    setState(createInitialState(activePreset.initialRegs, activePreset.initialMemory));
    setChangedRegs([]);
    setChangedMem([]);
    setRuntimeError(null);
    setLastActionNote('Program edited — state reset');
  };

  const handleReset = () => {
    setState(createInitialState(activePreset.initialRegs, activePreset.initialMemory));
    setChangedRegs([]);
    setChangedMem([]);
    setRuntimeError(null);
    setLastActionNote('Reset to initial state');
  };

  const handleStepForward = () => {
    const res = stepForward(program, state);
    if (!res.ok) {
      setRuntimeError(res.error ?? 'Forward step failed');
      return;
    }
    setState(res.state);
    setChangedRegs(res.changedRegs);
    setChangedMem(res.changedMem);
    setRuntimeError(null);
    if (res.instruction) {
      setLastActionNote(
        `▶ PC ${res.executedPc}: ${res.instruction.op}${res.branchTaken ? ' (branch taken)' : ''}`
      );
    }
  };

  const handleStepBackward = () => {
    const res = stepBackward(program, state);
    if (!res.ok) {
      setRuntimeError(res.error ?? 'Backward step failed');
      return;
    }
    setState(res.state);
    setChangedRegs(res.changedRegs);
    setChangedMem(res.changedMem);
    setRuntimeError(null);
    if (res.atStart && res.executedPc === null) {
      setLastActionNote('Already at PC 0');
    } else if (res.instruction) {
      setLastActionNote(
        `◀ Unwound PC ${res.executedPc}: ${res.instruction.op}${res.branchTaken ? ' (branch unwound)' : ''}`
      );
    }
  };

  const handleRunForward = () => {
    if (!program.ok) return;
    const res = runProgram(program, state, 2500);
    setState(res.state);
    setChangedRegs([]);
    setChangedMem([]);
    if (res.error) {
      setRuntimeError(res.error);
    } else {
      setRuntimeError(null);
      setLastActionNote(`▶▶ Ran ${res.steps} step(s) forward to halt`);
    }
  };

  const handleReverseAll = () => {
    if (!program.ok) return;
    let cur = state;
    let unwound = 0;
    for (let i = 0; i < 2500; i++) {
      if (cur.pc === 0 && cur.br === 0) break;
      const res = stepBackward(program, cur);
      if (!res.ok) {
        setRuntimeError(res.error ?? 'Reverse execution failed');
        setState(cur);
        return;
      }
      if (res.executedPc === null && res.atStart) {
        cur = res.state;
        break;
      }
      cur = res.state;
      unwound++;
      if (cur.pc === 0 && cur.br === 0) break;
    }
    setState(cur);
    setChangedRegs([]);
    setChangedMem([]);
    setRuntimeError(null);
    setLastActionNote(`⏮ Reversed ${unwound} step(s) back to start`);
  };

  const isHalted = program.ok && state.pc >= program.instructions.length;
  const isAtStart = state.pc === 0 && state.br === 0;

  return (
    <div className="stack-gap">
      <div className="card">
        <div className="card-header">
          <div className="toolbar">
            <label htmlFor="pisa-preset" className="muted-caption">
              Preset:
            </label>
            <select
              id="pisa-preset"
              className="select"
              value={presetId}
              onChange={(e) => selectPreset(e.target.value as PresetProgram['id'])}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} — {p.subtitle}
                </option>
              ))}
            </select>
          </div>

          <div className="toolbar">
            <button
              type="button"
              className="btn reverse"
              onClick={handleReverseAll}
              disabled={!program.ok || isAtStart}
              title="Unwind backward until PC=0, BR=0"
            >
              ⏮ Reverse All
            </button>
            <button
              type="button"
              className="btn reverse"
              onClick={handleStepBackward}
              disabled={!program.ok || isAtStart}
              title="Execute exact inverse of previous instruction (no trace log needed)"
            >
              ◀ Step Back
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={handleStepForward}
              disabled={!program.ok || isHalted}
            >
              ▶ Step Forward
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={handleRunForward}
              disabled={!program.ok || isHalted}
            >
              ▶▶ Run
            </button>
            <button type="button" className="btn" onClick={handleReset}>
              Reset
            </button>
          </div>
        </div>

        <p className="muted-caption" style={{ marginTop: 0, whiteSpace: 'pre-line' }}>
          {activePreset.description}
        </p>
      </div>

      <div className="grid-2">
        {/* Left: Assembly Editor & Live Trace */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">PISA Assembly & Instruction Trace</span>
            <span className="pill info">{lastActionNote}</span>
          </div>

          <div className="code-split">
            <div>
              <div className="muted-caption" style={{ marginBottom: 6 }}>
                Editable source (strictly reversible ISA)
              </div>
              <textarea
                className="asm-editor"
                value={source}
                onChange={(e) => handleSourceChange(e.target.value)}
                spellCheck={false}
                aria-label="PISA assembly source"
              />
            </div>

            <div>
              <div className="muted-caption" style={{ marginBottom: 6 }}>
                Assembled instructions ({program.instructions.length})
              </div>
              <div className="asm-trace">
                {program.instructions.map((instr, idx) => {
                  const isActive = idx === state.pc;
                  const isRev = isActive && state.dir === -1;
                  return (
                    <div
                      key={`${idx}-${instr.line}`}
                      className={`asm-row ${isActive ? (isRev ? 'active-pc rev' : 'active-pc') : ''}`}
                    >
                      <span className="asm-idx">{idx}</span>
                      <span
                        style={{
                          color: isActive ? (isRev ? 'var(--amber)' : 'var(--accent)') : 'var(--text-dim)',
                          fontWeight: 700,
                        }}
                      >
                        {isActive ? (isRev ? '◀' : '▶') : ''}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {instr.text}
                      </span>
                      <span>
                        {instr.delta !== undefined && (
                          <span className={`pill ${instr.isFrom ? 'purple' : 'info'}`}>
                            {instr.isFrom ? 'FROM' : 'BR'} {instr.delta >= 0 ? `+${instr.delta}` : instr.delta}
                          </span>
                        )}
                      </span>
                    </div>
                  );
                })}
                <div className={`asm-row ${isHalted ? 'active-pc' : ''}`}>
                  <span className="asm-idx">{program.instructions.length}</span>
                  <span style={{ color: 'var(--green)', fontWeight: 700 }}>
                    {isHalted ? '■' : ''}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>HALT</span>
                  <span />
                </div>
              </div>
            </div>
          </div>

          {!program.ok && (
            <div className="diag-box err">
              {program.diagnostics.map((d, i) => (
                <div key={i}>
                  Line {d.line}: {d.message}
                </div>
              ))}
            </div>
          )}

          {runtimeError && (
            <div className="diag-box err">Runtime error: {runtimeError}</div>
          )}

          {program.ok && !runtimeError && (
            <div className="diag-box ok">
              ✓ Bijective validation passed: 0 destructive instructions, all branches strictly paired.
            </div>
          )}
        </div>

        {/* Right: Registers, Memory, Energy */}
        <div className="stack-gap">
          <div className="card">
            <div className="card-header">
              <span className="card-title">Architectural State (Zero History Stack)</span>
              <div className="toolbar">
                <span className="pill info">PC = {state.pc}</span>
                <span className={`pill ${state.dir === 1 ? 'ok' : 'warn'}`}>
                  DIR = {state.dir === 1 ? '+1 FWD' : '-1 BWD'}
                </span>
                <span className={`pill ${state.br !== 0 ? 'purple' : ''}`}>
                  BR = {state.br}
                </span>
              </div>
            </div>

            <div className="regs-grid">
              {state.regs.map((val, idx) => {
                const isChanged = changedRegs.includes(idx);
                return (
                  <div
                    key={idx}
                    className={`reg-cell ${isChanged ? 'changed' : ''}`}
                    title={`r${idx}: ${formatBinary32(val)}`}
                  >
                    <div className="reg-name">
                      <span>r{idx}</span>
                      <span>{idx === 0 ? 'zero' : ''}</span>
                    </div>
                    <div className="reg-val">{val >>> 0}</div>
                    <div className="reg-hex">{formatHex32(val)}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Data Memory (mem[0..15] via EXCH)</span>
              <span className="muted-caption">Swap-only memory access</span>
            </div>
            <div className="mem-grid">
              {state.memory.slice(0, 16).map((val, addr) => {
                const isChanged = changedMem.includes(addr);
                return (
                  <div
                    key={addr}
                    className={`mem-cell ${isChanged ? 'changed' : ''}`}
                    title={`mem[${addr}] = ${formatHex32(val)}`}
                  >
                    <div style={{ color: 'var(--text-dim)', fontSize: 10 }}>[{addr}]</div>
                    <div style={{ fontWeight: 700, marginTop: 2 }}>
                      {val === 0 ? '0' : val > 9999 ? `0x${(val >>> 0).toString(16)}` : val}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span className="card-title">Estimated Energy @ 10 MHz (Sky130 32-bit Datapath Model)</span>
              <span className="pill ok">
                {perGateEnergy.savingRatio2Lal.toFixed(1)}× lower (2LAL)
              </span>
            </div>
            <div className="metrics-strip" style={{ marginBottom: 4 }}>
              <div className="metric-box">
                <div className="metric-label">Steps (Fwd / Bwd)</div>
                <div className="metric-value">
                  {state.forwardSteps} / {state.backwardSteps}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Static CMOS Heat</div>
                <div className="metric-value" style={{ color: 'var(--red)' }}>
                  {formatJoules(cmosTotalJ)}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Adiabatic 2LAL Loss</div>
                <div className="metric-value" style={{ color: 'var(--accent)' }}>
                  {formatJoules(adiabTotalJ)}
                </div>
              </div>
            </div>
            <div className="muted-caption">
              Note: stepping backward uses exact instruction inverses with zero recorded trace stack.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
