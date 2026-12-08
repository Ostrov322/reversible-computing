import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SHOWCASE_PROGRAMS,
  assemble,
  classifyStage,
  createInitialState,
  decodeAsciiPair,
  hex32,
  statesBitEqual,
  stepBackward,
  stepForward,
  type CpuState,
  type MicroStageId,
  type OpCode,
  type ShowcaseProgram,
} from '../../core/pisa';
import type { MeasuredBenchmarkDataset } from '../../core/adiabatic';
import sky130Raw from '../../data/sky130_half_adder.json';

const SKY130_DATA = sky130Raw as MeasuredBenchmarkDataset;
const PEAK_2MHZ = SKY130_DATA.points.find((p) => p.freqHz === 2e6) ?? SKY130_DATA.points[1];
const CMOS_FJ_PER_OP = (PEAK_2MHZ?.cmosJ ?? 63.2665e-15) * 1e15;
const TWOLAL_FJ_PER_OP = (PEAK_2MHZ?.twoLalJ ?? 0.67278e-15) * 1e15;
const ENERGY_GAIN = CMOS_FJ_PER_OP / TWOLAL_FJ_PER_OP;

type SimPhase = 'forward' | 'pause_top' | 'reverse' | 'pause_bottom';
type TerminalTheme = 'dark' | 'paper';
type TerminalFrame = 'wide' | 'card';

interface TapeEntry {
  seq: number;
  dir: 'FWD' | 'REV';
  pc: number;
  text: string;
  op: OpCode;
  tag: string;
  summary: string;
}

interface SimSnapshot {
  phase: SimPhase;
  state: CpuState;
  executedPc: number | null;
  lastOp: OpCode | null;
  lastInstrText: string;
  lastTag: string;
  activeStages: MicroStageId[];
  changedRegs: number[];
  changedMem: number[];
  verifiedRestored: boolean;
  tape: TapeEntry[];
}

interface ShowcaseLabProps {
  active: boolean;
  cleanMode: boolean;
  onToggleCleanMode: () => void;
}

function makeInitialSnapshot(progDef: ShowcaseProgram): SimSnapshot {
  return {
    phase: 'forward',
    state: createInitialState(progDef.initialRegs, progDef.initialMemory),
    executedPc: null,
    lastOp: null,
    lastInstrText: 'READY',
    lastTag: 'IDLE',
    activeStages: [],
    changedRegs: [],
    changedMem: [],
    verifiedRestored: false,
    tape: [],
  };
}

function formatDeltaSummary(
  changedRegs: number[],
  changedMem: number[],
  regs: number[],
  mem: number[],
  br: number,
  branchTaken: boolean
): string {
  if (changedMem.length > 0 && changedRegs.length > 0) {
    const r = changedRegs[0];
    const m = changedMem[0];
    return `r${r}↔m${m}:${hex32(mem[m]).slice(2)}`;
  }
  if (changedRegs.length >= 2) {
    const a = changedRegs[0];
    const b = changedRegs[1];
    return `r${a}↔r${b}`;
  }
  if (changedRegs.length === 1) {
    const r = changedRegs[0];
    return `r${r}=${regs[r] > 9999 ? hex32(regs[r]) : regs[r]}`;
  }
  if (branchTaken) {
    return `BR←${br >= 0 ? `+${br}` : br}`;
  }
  return 'no-op';
}

export function ShowcaseLab({ active, cleanMode, onToggleCleanMode }: ShowcaseLabProps) {
  const [programId, setProgramId] = useState<ShowcaseProgram['id']>('feistel_rev_cpu');
  const [speedHz, setSpeedHz] = useState<number>(20);
  const [theme, setTheme] = useState<TerminalTheme>('dark');
  const [frame, setFrame] = useState<TerminalFrame>('wide');
  const [playing, setPlaying] = useState<boolean>(true);
  const [autoLoop, setAutoLoop] = useState<boolean>(true);

  const progDef = useMemo(
    () => SHOWCASE_PROGRAMS.find((p) => p.id === programId) ?? SHOWCASE_PROGRAMS[0],
    [programId]
  );

  const assembled = useMemo(() => assemble(progDef.source), [progDef.source]);
  const baselineState = useMemo(
    () => createInitialState(progDef.initialRegs, progDef.initialMemory),
    [progDef]
  );

  const [snap, setSnap] = useState<SimSnapshot>(() => makeInitialSnapshot(progDef));

  const runtimeRef = useRef<{
    snap: SimSnapshot;
    seq: number;
    accumMs: number;
    pauseLeftMs: number;
  }>({
    snap: makeInitialSnapshot(progDef),
    seq: 0,
    accumMs: 0,
    pauseLeftMs: 0,
  });

  const resetSimulation = useCallback(
    (nextDef: ShowcaseProgram) => {
      const fresh = makeInitialSnapshot(nextDef);
      runtimeRef.current = { snap: fresh, seq: 0, accumMs: 0, pauseLeftMs: 0 };
      setSnap(fresh);
    },
    []
  );

  useEffect(() => {
    resetSimulation(progDef);
  }, [progDef, resetSimulation]);

  // Escape exits Clean View seamlessly
  useEffect(() => {
    if (!cleanMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onToggleCleanMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cleanMode, onToggleCleanMode]);

  // Kinetic rAF timer with exact step-rate accumulator
  useEffect(() => {
    if (!active || !playing || !assembled.ok) return;

    let rafId = 0;
    let lastTs = performance.now();
    const stepPeriodMs = 1000 / speedHz;

    const frameLoop = (now: number) => {
      const dt = Math.min(now - lastTs, 100);
      lastTs = now;

      const rt = runtimeRef.current;
      let dirty = false;

      if (rt.snap.phase === 'pause_top') {
        rt.pauseLeftMs -= dt;
        if (rt.pauseLeftMs <= 0) {
          rt.snap = {
            ...rt.snap,
            phase: 'reverse',
            lastTag: 'DIR=-1',
            activeStages: ['fetch', 'branch', 'tank'],
          };
          rt.accumMs = 0;
          dirty = true;
        }
      } else if (rt.snap.phase === 'pause_bottom') {
        rt.pauseLeftMs -= dt;
        if (rt.pauseLeftMs <= 0) {
          if (autoLoop) {
            const fresh = makeInitialSnapshot(progDef);
            rt.snap = fresh;
            rt.seq = 0;
            rt.accumMs = 0;
            dirty = true;
          } else {
            setPlaying(false);
          }
        }
      } else {
        rt.accumMs += dt;
        while (rt.accumMs >= stepPeriodMs) {
          rt.accumMs -= stepPeriodMs;
          const cur = rt.snap;

          if (cur.phase === 'forward') {
            const res = stepForward(assembled, cur.state);
            if (res.ok && res.instruction) {
              rt.seq += 1;
              const cls = classifyStage(res.instruction.op, res.changedRegs, res.state.regs);
              const entry: TapeEntry = {
                seq: rt.seq,
                dir: 'FWD',
                pc: res.executedPc ?? cur.state.pc,
                text: res.instruction.text,
                op: res.instruction.op,
                tag: cls.tag,
                summary: formatDeltaSummary(
                  res.changedRegs,
                  res.changedMem,
                  res.state.regs,
                  res.state.memory,
                  res.state.br,
                  res.branchTaken
                ),
              };
              const nextPhase: SimPhase = res.halted ? 'pause_top' : 'forward';
              if (res.halted) {
                rt.pauseLeftMs = 680;
              }
              rt.snap = {
                phase: nextPhase,
                state: res.state,
                executedPc: res.executedPc,
                lastOp: res.instruction.op,
                lastInstrText: res.instruction.text,
                lastTag: res.halted ? 'REVERSAL' : cls.tag,
                activeStages: cls.activeStages,
                changedRegs: res.changedRegs,
                changedMem: res.changedMem,
                verifiedRestored: false,
                tape: [entry, ...cur.tape].slice(0, 7),
              };
              dirty = true;
              if (res.halted) break;
            } else {
              rt.snap = { ...cur, phase: 'pause_top' };
              rt.pauseLeftMs = 680;
              dirty = true;
              break;
            }
          } else if (cur.phase === 'reverse') {
            const res = stepBackward(assembled, cur.state);
            if (res.ok && res.instruction) {
              rt.seq += 1;
              const cls = classifyStage(res.instruction.op, res.changedRegs, res.state.regs);
              const entry: TapeEntry = {
                seq: rt.seq,
                dir: 'REV',
                pc: res.executedPc ?? res.state.pc,
                text: res.instruction.text,
                op: res.instruction.op,
                tag: cls.tag,
                summary: formatDeltaSummary(
                  res.changedRegs,
                  res.changedMem,
                  res.state.regs,
                  res.state.memory,
                  res.state.br,
                  res.branchTaken
                ),
              };
              const restored = res.atStart && statesBitEqual(res.state, baselineState);
              const nextPhase: SimPhase = res.atStart ? 'pause_bottom' : 'reverse';
              if (res.atStart) {
                rt.pauseLeftMs = 900;
              }
              rt.snap = {
                phase: nextPhase,
                state: res.state,
                executedPc: res.executedPc,
                lastOp: res.instruction.op,
                lastInstrText: res.instruction.text,
                lastTag: res.atStart ? 'RESTORED' : cls.tag,
                activeStages: res.atStart ? ['fetch', 'uncompute', 'tank'] : cls.activeStages,
                changedRegs: res.changedRegs,
                changedMem: res.changedMem,
                verifiedRestored: restored,
                tape: [entry, ...cur.tape].slice(0, 7),
              };
              dirty = true;
              if (res.atStart) break;
            } else {
              rt.snap = {
                ...cur,
                phase: 'pause_bottom',
                verifiedRestored: statesBitEqual(cur.state, baselineState),
              };
              rt.pauseLeftMs = 900;
              dirty = true;
              break;
            }
          }
        }
      }

      if (dirty) {
        setSnap(rt.snap);
      }
      rafId = requestAnimationFrame(frameLoop);
    };

    rafId = requestAnimationFrame(frameLoop);
    return () => cancelAnimationFrame(rafId);
  }, [active, playing, speedHz, assembled, autoLoop, progDef, baselineState]);

  const { state, phase } = snap;
  const activeCount = Math.max(0, state.forwardSteps - state.backwardSteps);
  const progressPct = Math.min(
    100,
    Math.round((activeCount / Math.max(1, progDef.expectedForwardSteps)) * 100)
  );
  const isReverse = phase === 'reverse' || phase === 'pause_bottom';
  const totalTicks = state.stepsExecuted;
  const cumCmosFj = totalTicks * CMOS_FJ_PER_OP;
  const cumTwoLalFj = totalTicks * TWOLAL_FJ_PER_OP;

  const asciiPreview = decodeAsciiPair(state.regs[1], state.regs[2]);
  const heroLabel = progDef.asciiMode
    ? 'LIVE CIPHER BUFFER (r1:r2)'
    : 'FIBONACCI ACCUMULATOR (r2)';
  const heroValue = progDef.asciiMode ? asciiPreview : `${state.regs[2]}`;
  const heroSub = progDef.asciiMode
    ? `r1=${hex32(state.regs[1])} · r2=${hex32(state.regs[2])} · mem[0]=${hex32(state.memory[0])}`
    : `F(k)=${state.regs[2]} · F(k-1)=${state.regs[3]} · counter=${state.regs[1]}/11`;

  const statusPill = (() => {
    switch (phase) {
      case 'forward':
        return { cls: 'fwd', text: `● FORWARD · ${speedHz} Hz · DIR +1` };
      case 'pause_top':
        return { cls: 'warn', text: '⇄ TIME REVERSAL · DIR +1 → -1' };
      case 'reverse':
        return { cls: 'rev', text: `◀ REVERSE · ${speedHz} Hz · DIR -1` };
      case 'pause_bottom':
        return {
          cls: 'ok',
          text: snap.verifiedRestored
            ? '✓ BIT-EXACT RESTORE · 0 BITS LOST'
            : '✓ AT RESET · 0 B HISTORY',
        };
    }
  })();

  const isStageOn = (id: MicroStageId) => snap.activeStages.includes(id);

  const stageCards: {
    id: MicroStageId;
    title: string;
    metric: string;
    detail: string;
  }[] = [
    {
      id: 'fetch',
      title: '1. FETCH / PC',
      metric: `PC=${String(state.pc).padStart(2, '0')} · DIR=${state.dir > 0 ? '+1' : '-1'}`,
      detail: snap.lastInstrText,
    },
    {
      id: 'alu',
      title: '2. BIJECTIVE ALU',
      metric: snap.lastOp ?? 'IDLE',
      detail: 'XOR · ADD/SUB · ROTL/ROTR · SWAP',
    },
    {
      id: 'branch',
      title: '3. BRANCH UNIT',
      metric: `BR=${state.br >= 0 ? `+${state.br}` : state.br}`,
      detail: 'Paired FROMNE ↔ BNE (0 history stack)',
    },
    {
      id: 'uncompute',
      title: '4. UNCOMPUTE',
      metric: state.regs[5] === 0 ? 'r5 = 0 (CLEAN)' : `r5 = ${hex32(state.regs[5])}`,
      detail: 'Bennett compute → copy → uncompute',
    },
    {
      id: 'mem',
      title: '5. SWAP MEM',
      metric: `mem[0]=${hex32(state.memory[0])}`,
      detail: 'EXCH r2, [r6] swap-only bus',
    },
    {
      id: 'tank',
      title: '6. 2LAL LC TANK',
      metric: `${TWOLAL_FJ_PER_OP.toFixed(2)} fJ/op`,
      detail: `Sky130 ${ENERGY_GAIN.toFixed(1)}× recovery vs CMOS`,
    },
  ];

  const flowColor = isReverse ? 'var(--sc-rev)' : 'var(--sc-fwd)';
  const regAccentCls = isReverse ? 'rev' : 'fwd';

  return (
    <div className={frame === 'card' ? 'showcase-frame-card' : 'showcase-frame-wide'}>
      {cleanMode && (
        <button
          type="button"
          className="showcase-clean-exit"
          onClick={onToggleCleanMode}
          title="Exit Clean View (Esc)"
        >
          Exit Clean View (Esc)
        </button>
      )}

      {!cleanMode && (
        <div className="showcase-controls card">
          <div className="showcase-ctrl-group">
            <span className="showcase-ctrl-lbl">Workload</span>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              {SHOWCASE_PROGRAMS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`btn btn-sm ${programId === p.id ? 'primary' : ''}`}
                  onClick={() => setProgramId(p.id)}
                >
                  {p.id === 'feistel_rev_cpu' ? 'Feistel "REV_CPU!"' : 'Fibonacci F(11)'}
                </button>
              ))}
            </div>
          </div>

          <div className="showcase-ctrl-group">
            <span className="showcase-ctrl-lbl">Tick Rate</span>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              {[5, 12, 20, 30].map((hz) => (
                <button
                  key={hz}
                  type="button"
                  className={`btn btn-sm ${speedHz === hz ? 'primary' : ''}`}
                  onClick={() => setSpeedHz(hz)}
                >
                  {hz} Hz
                </button>
              ))}
            </div>
          </div>

          <div className="showcase-ctrl-group">
            <span className="showcase-ctrl-lbl">Look & Frame</span>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`btn btn-sm ${theme === 'dark' ? 'primary' : ''}`}
                onClick={() => setTheme('dark')}
              >
                Dark
              </button>
              <button
                type="button"
                className={`btn btn-sm ${theme === 'paper' ? 'primary' : ''}`}
                onClick={() => setTheme('paper')}
              >
                Paper
              </button>
              <button
                type="button"
                className={`btn btn-sm ${frame === 'wide' ? 'primary' : ''}`}
                onClick={() => setFrame('wide')}
              >
                Wide 16:9
              </button>
              <button
                type="button"
                className={`btn btn-sm ${frame === 'card' ? 'primary' : ''}`}
                onClick={() => setFrame('card')}
              >
                4:5 X-Card
              </button>
            </div>
          </div>

          <div className="showcase-ctrl-group">
            <span className="showcase-ctrl-lbl">Capture</span>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`btn btn-sm ${autoLoop ? 'success' : ''}`}
                onClick={() => setAutoLoop((v) => !v)}
              >
                Loop: {autoLoop ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => resetSimulation(progDef)}
              >
                ↺ Restart
              </button>
              <button
                type="button"
                className="btn btn-sm reverse"
                onClick={onToggleCleanMode}
              >
                ⛶ Clean View
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Kinetic Terminal Canvas */}
      <section className={`showcase-terminal ${theme === 'paper' ? 'paper' : ''}`}>
        {/* Chrome Top Bar */}
        <header className="sc-chrome">
          <div className="sc-chrome-left">
            <span className="sc-dots" aria-hidden="true">
              <i className="d-red" />
              <i className="d-amb" />
              <i className="d-grn" />
            </span>
            <span className="sc-title">PISA Reversible CPU Terminal</span>
            <span className="sc-subtitle">
              6 micro-stages · zero history stack · Sky130 calibrated
            </span>
          </div>
          <div className="sc-chrome-right">
            <span className={`sc-pill ${statusPill.cls}`}>{statusPill.text}</span>
            <span className="sc-mono-dim">
              {activeCount}/{progDef.expectedForwardSteps} ticks
            </span>
          </div>
        </header>

        {/* Hero Odometer Strip */}
        <div className="sc-hero">
          <div className="sc-hero-left">
            <button
              type="button"
              className={`sc-play-btn ${isReverse ? 'rev' : 'fwd'}`}
              onClick={() => setPlaying((p) => !p)}
              title={playing ? 'Pause simulation' : 'Resume simulation'}
              aria-label={playing ? 'Pause simulation' : 'Resume simulation'}
            >
              {playing ? '❚❚' : '▶'}
            </button>
            <div style={{ minWidth: 0 }}>
              <div className="sc-hero-name">{progDef.title}</div>
              <div className="sc-progress-track">
                <div
                  className={`sc-progress-fill ${isReverse ? 'rev' : 'fwd'}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="sc-hero-caption">
                {phase === 'pause_top'
                  ? 'HALT reached — reversing instruction stream without trace log'
                  : phase === 'pause_bottom'
                    ? 'Exact initial bits recovered cleanly at PC=0'
                    : progDef.subtitle}
              </div>
            </div>
          </div>

          <div className="sc-hero-center">
            <div className="sc-odo-label">{heroLabel}</div>
            <div
              className={`sc-odo-value ${
                snap.verifiedRestored
                  ? 'verified'
                  : phase === 'pause_top'
                    ? 'warn'
                    : isReverse
                      ? 'rev'
                      : 'fwd'
              }`}
            >
              {heroValue}
            </div>
            <div className="sc-odo-sub">{heroSub}</div>
          </div>

          <div className="sc-hero-stats">
            <div className="sc-stat">
              <span>FWD / REV</span>
              <strong>
                {state.forwardSteps} / {state.backwardSteps}
              </strong>
            </div>
            <div className="sc-stat">
              <span>BITS ERASED</span>
              <strong className="sc-green">0 bits</strong>
            </div>
            <div className="sc-stat">
              <span>HISTORY STACK</span>
              <strong className="sc-green">0 B</strong>
            </div>
          </div>
        </div>

        {/* Body: 6 Micro-Stages + Right Telemetry */}
        <div className={`sc-body ${frame === 'card' ? 'card-stack' : ''}`}>
          {/* Left Column: 6 Live Pipeline/Micro-Stage Cards */}
          <div className="sc-stages">
            {stageCards.map((st) => {
              const on = isStageOn(st.id);
              const cleanZero = st.id === 'uncompute' && state.regs[5] === 0;
              return (
                <div
                  key={st.id}
                  className={`sc-stage-card ${
                    cleanZero && on
                      ? 'clean'
                      : on
                        ? isReverse
                          ? 'active-rev'
                          : 'active-fwd'
                        : ''
                  }`}
                >
                  <div className="sc-stage-head">
                    <span className="sc-stage-title">{st.title}</span>
                    <span className={`sc-stage-dot ${on ? (isReverse ? 'rev' : 'fwd') : ''}`} />
                  </div>
                  <div className="sc-stage-metric">{st.metric}</div>
                  <div className="sc-stage-detail">{st.detail}</div>
                </div>
              );
            })}
          </div>

          {/* Right Column */}
          <div className="sc-right-col">
            {/* 1. Live Register Strip */}
            <div className="sc-panel">
              <div className="sc-panel-head">
                <span>LIVE REGISTERS &amp; CONTROL</span>
                <span className="sc-mono-dim">
                  DIR={state.dir > 0 ? '+1' : '-1'} · BR={state.br >= 0 ? `+${state.br}` : state.br}
                </span>
              </div>
              <div className="sc-regs-strip">
                {[1, 2, 3, 4, 5, 6, 7].map((idx) => {
                  const changed = snap.changedRegs.includes(idx);
                  const cleanAncilla = idx === 5 && state.regs[5] === 0 && changed;
                  return (
                    <div
                      key={idx}
                      className={`sc-reg-cell ${
                        cleanAncilla ? 'flash-clean' : changed ? `flash-${regAccentCls}` : ''
                      }`}
                    >
                      <span className="sc-reg-name">r{idx}</span>
                      <span className="sc-reg-val">
                        {state.regs[idx] > 0xffff ? hex32(state.regs[idx]).slice(2) : state.regs[idx]}
                      </span>
                    </div>
                  );
                })}
                <div className="sc-reg-cell ctrl">
                  <span className="sc-reg-name">PC</span>
                  <span className="sc-reg-val">{String(state.pc).padStart(2, '0')}</span>
                </div>
                <div className="sc-reg-cell ctrl">
                  <span className="sc-reg-name">BR</span>
                  <span className="sc-reg-val">{state.br}</span>
                </div>
              </div>
            </div>

            {/* 2. Datapath Flow + Sky130 Heat Recovery */}
            <div className="sc-mid-split">
              {/* Datapath SVG */}
              <div className="sc-panel">
                <div className="sc-panel-head">
                  <span>BIJECTIVE DATAPATH FLOW</span>
                  <span className="sc-mono-dim">{isReverse ? '← UNWIND' : 'FORWARD →'}</span>
                </div>
                <svg viewBox="0 0 360 112" width="100%" className="sc-datapath-svg">
                  {/* Links */}
                  <line
                    x1={78}
                    y1={46}
                    x2={122}
                    y2={46}
                    stroke={isStageOn('fetch') ? flowColor : 'var(--sc-border-strong)'}
                    strokeWidth={isStageOn('fetch') ? 2.4 : 1.5}
                  />
                  <line
                    x1={174}
                    y1={46}
                    x2={216}
                    y2={46}
                    stroke={
                      isStageOn('alu') || isStageOn('branch') || isStageOn('uncompute')
                        ? flowColor
                        : 'var(--sc-border-strong)'
                    }
                    strokeWidth={
                      isStageOn('alu') || isStageOn('branch') || isStageOn('uncompute') ? 2.4 : 1.5
                    }
                  />
                  <line
                    x1={270}
                    y1={46}
                    x2={304}
                    y2={46}
                    stroke={isStageOn('mem') || snap.changedRegs.length > 0 ? flowColor : 'var(--sc-border-strong)'}
                    strokeWidth={isStageOn('mem') || snap.changedRegs.length > 0 ? 2.4 : 1.5}
                  />

                  {/* Direction chevrons along links */}
                  {[100, 195, 287].map((cx) => (
                    <text
                      key={cx}
                      x={cx}
                      y={38}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={700}
                      fill={flowColor}
                    >
                      {isReverse ? '◀' : '▶'}
                    </text>
                  ))}

                  {/* 4 Stage Nodes */}
                  {[
                    { x: 46, label: 'PC/DIR', sub: `${state.pc}/${state.dir > 0 ? '+1' : '-1'}`, on: isStageOn('fetch') },
                    { x: 148, label: 'DECODE', sub: snap.lastOp ?? 'IDLE', on: isStageOn('fetch') },
                    {
                      x: 243,
                      label: isStageOn('uncompute') ? 'UNCOMP' : isStageOn('branch') ? 'BRANCH' : 'ALU',
                      sub: snap.lastTag,
                      on: isStageOn('alu') || isStageOn('branch') || isStageOn('uncompute'),
                    },
                    {
                      x: 326,
                      label: 'REG/MEM',
                      sub: snap.changedMem.length > 0 ? 'mem[0]' : `${snap.changedRegs.length}Δ`,
                      on: snap.changedRegs.length > 0 || isStageOn('mem'),
                    },
                  ].map((n) => (
                    <g key={n.label}>
                      <rect
                        x={n.x - 28}
                        y={24}
                        width={56}
                        height={44}
                        rx={10}
                        fill="var(--sc-surface-2)"
                        stroke={n.on ? flowColor : 'var(--sc-border-strong)'}
                        strokeWidth={n.on ? 2.2 : 1.2}
                      />
                      <text
                        x={n.x}
                        y={43}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={700}
                        fontFamily="var(--font-mono)"
                        fill="var(--sc-text)"
                      >
                        {n.label}
                      </text>
                      <text
                        x={n.x}
                        y={57}
                        textAnchor="middle"
                        fontSize={8.5}
                        fontFamily="var(--font-mono)"
                        fill={n.on ? flowColor : 'var(--sc-text-dim)'}
                      >
                        {n.sub.slice(0, 9)}
                      </text>
                    </g>
                  ))}

                  {/* Bottom status badge inside datapath */}
                  <rect
                    x={74}
                    y={82}
                    width={212}
                    height={22}
                    rx={11}
                    fill="var(--sc-green-soft)"
                    stroke="var(--sc-green)"
                    strokeOpacity={0.45}
                  />
                  <text
                    x={180}
                    y={96}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontWeight={700}
                    fontFamily="var(--font-mono)"
                    fill="var(--sc-green)"
                  >
                    NO TRACE LOG · LANDAUER-SAFE INVERT
                  </text>
                </svg>
              </div>

              {/* Cumulative Silicon Energy Recovery */}
              <div className="sc-panel">
                <div className="sc-panel-head">
                  <span>SKY130 CUMULATIVE ENERGY ({totalTicks}t)</span>
                  <span className="sc-green" style={{ fontWeight: 700 }}>
                    {ENERGY_GAIN.toFixed(1)}× tank gain
                  </span>
                </div>
                <div className="sc-energy-bars">
                  <div className="sc-ebar-row">
                    <span>Static CMOS</span>
                    <div className="sc-ebar-track">
                      <div className="sc-ebar-fill cmos" style={{ width: totalTicks > 0 ? '100%' : '0%' }} />
                    </div>
                    <strong>{cumCmosFj.toFixed(0)} fJ</strong>
                  </div>
                  <div className="sc-ebar-row">
                    <span>2LAL LC Tank</span>
                    <div className="sc-ebar-track">
                      <div
                        className="sc-ebar-fill lal"
                        style={{
                          width: totalTicks > 0 ? `${Math.max(2, (TWOLAL_FJ_PER_OP / CMOS_FJ_PER_OP) * 100)}%` : '0%',
                        }}
                      />
                    </div>
                    <strong className="sc-green">{cumTwoLalFj.toFixed(1)} fJ</strong>
                  </div>
                </div>
                <div className="sc-energy-note">
                  Sky130 130nm SPICE @ 2 MHz U-min: {TWOLAL_FJ_PER_OP.toFixed(2)} fJ vs{' '}
                  {CMOS_FJ_PER_OP.toFixed(2)} fJ/op (98.9% recycled)
                </div>
              </div>
            </div>

            {/* 3. Live Instruction Execution Tape */}
            <div className="sc-panel">
              <div className="sc-panel-head">
                <span>LIVE INSTRUCTION TAPE</span>
                <span className="sc-mono-dim">latest 7 cycles</span>
              </div>
              <div className="sc-tape">
                {snap.tape.length === 0 ? (
                  <div className="sc-tape-empty">Waiting for clock edge…</div>
                ) : (
                  snap.tape.map((row, idx) => (
                    <div key={`${row.seq}-${row.pc}`} className={`sc-tape-row ${idx === 0 ? 'head' : ''}`}>
                      <span className="sc-tape-seq">#{String(row.seq).padStart(3, '0')}</span>
                      <span className={`sc-tape-dir ${row.dir === 'FWD' ? 'fwd' : 'rev'}`}>
                        {row.dir}
                      </span>
                      <span className="sc-tape-pc">{String(row.pc).padStart(2, '0')}</span>
                      <span className="sc-tape-instr">{row.text}</span>
                      <span className="sc-tape-tag">{row.tag}</span>
                      <span className="sc-tape-delta">{row.summary}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        <footer className="sc-footer">
          <span>
            Zero-garbage bijective execution · Every step invertible cleanly via DIR = −1
          </span>
          <span className="sc-mono-dim">SkyWater SKY130A · ngspice 44.2 verified</span>
        </footer>
      </section>
    </div>
  );
}
