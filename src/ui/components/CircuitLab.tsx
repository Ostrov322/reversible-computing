import { useMemo, useState } from 'react';
import {
  CIRCUIT_PRESETS,
  buildPresetCircuit,
  computeCircuitMetrics,
  exportOpenQASM,
  exportReal,
  simulateCircuit,
  verifyCircuit,
  type Bit,
  type ReversibleGate,
} from '../../core/circuits';

type PresetKind = (typeof CIRCUIT_PRESETS)[number]['kind'];

function buildExpectedFn(kind: PresetKind, bits: number): (inputs: Bit[]) => Bit[] {
  if (kind === 'halfadder') {
    return ([a, b]) => [(a ^ b) as Bit, (a & b) as Bit];
  }
  if (kind === 'fulladder') {
    return ([a, b, cin]) => [
      (a ^ b ^ cin) as Bit,
      ((a & b) | (a & cin) | (b & cin)) as Bit,
    ];
  }
  if (kind === 'multiplier2x2') {
    return ([a0, a1, b0, b1]) => {
      const p = (a0 + 2 * a1) * (b0 + 2 * b1);
      return [(p & 1) as Bit, ((p >> 1) & 1) as Bit, ((p >> 2) & 1) as Bit, ((p >> 3) & 1) as Bit];
    };
  }
  return (inputs) => {
    const a = inputs.slice(0, bits);
    const b = inputs.slice(bits, 2 * bits);
    let carry = 0;
    const out: Bit[] = [];
    for (let i = 0; i < bits; i++) {
      out.push((a[i] ^ b[i] ^ carry) as Bit);
      carry = (a[i] & b[i]) | (a[i] & carry) | (b[i] & carry);
    }
    out.push(carry as Bit);
    return out;
  };
}

function gateSpan(gate: ReversibleGate): [number, number] {
  if (gate.type === 'NOT') return [gate.target, gate.target];
  if (gate.type === 'CNOT') {
    return [Math.min(gate.control, gate.target), Math.max(gate.control, gate.target)];
  }
  const wires = [gate.controls[0], gate.controls[1], gate.target];
  return [Math.min(...wires), Math.max(...wires)];
}

function stageColor(stage?: string): string {
  if (stage === 'copy') return 'var(--purple)';
  if (stage === 'uncompute') return 'var(--green)';
  return 'var(--accent)';
}

export function CircuitLab() {
  const [presetIdx, setPresetIdx] = useState<number>(2); // Default: 2-bit Ripple Carry Adder
  const [uncompute, setUncompute] = useState<boolean>(true);
  const [inputBits, setInputBits] = useState<Bit[]>([1, 1, 1, 0, 0, 0]);
  const [step, setStep] = useState<number | null>(null);
  const [showExport, setShowExport] = useState<'none' | 'real' | 'qasm'>('none');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const preset = CIRCUIT_PRESETS[presetIdx];

  const circuit = useMemo(
    () => buildPresetCircuit(preset.kind, preset.bits, uncompute),
    [preset.kind, preset.bits, uncompute]
  );

  const activeInputs = useMemo(
    () => circuit.inputWireIds.map((_, idx) => (inputBits[idx] ?? 0) as Bit),
    [circuit.inputWireIds, inputBits]
  );

  const trace = useMemo(
    () => simulateCircuit(circuit, activeInputs),
    [circuit, activeInputs]
  );

  const metrics = useMemo(() => computeCircuitMetrics(circuit), [circuit]);

  const expectedFn = useMemo(
    () => buildExpectedFn(preset.kind, preset.bits),
    [preset.kind, preset.bits]
  );

  const verification = useMemo(
    () => verifyCircuit(circuit, expectedFn),
    [circuit, expectedFn]
  );

  const activeCol = step === null ? circuit.gates.length : Math.min(step, circuit.gates.length);
  const currentWireState = trace.columns[activeCol] ?? trace.final;

  const realText = useMemo(() => exportReal(circuit), [circuit]);
  const qasmText = useMemo(() => exportOpenQASM(circuit), [circuit]);

  const toggleInputBit = (idx: number) => {
    setInputBits((prev) => {
      const next = [...prev];
      while (next.length <= idx) next.push(0);
      next[idx] = next[idx] === 1 ? 0 : 1;
      return next;
    });
  };

  const handleSelectPreset = (idx: number) => {
    setPresetIdx(idx);
    setStep(null);
  };

  const handleCopy = async (kind: 'real' | 'qasm') => {
    const text = kind === 'real' ? realText : qasmText;
    setShowExport(kind);
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(`Copied ${kind.toUpperCase()}`);
      setTimeout(() => setCopyFeedback(null), 1600);
    } catch {
      setCopyFeedback(`Showing ${kind.toUpperCase()}`);
      setTimeout(() => setCopyFeedback(null), 1600);
    }
  };

  // Arithmetic summary string for intuitive UX
  const outputSummary = useMemo(() => {
    const outBits = circuit.outputWireIds.map((id) => trace.final[id]);
    const valFromBits = (arr: Bit[]) => arr.reduce<number>((acc, b, i) => acc + (b << i), 0);
    if (preset.kind === 'halfadder' || preset.kind === 'fulladder') {
      const sum = outBits[0];
      const carry = outBits[1];
      return `Inputs (${activeInputs.join(', ')}) → Sum=${sum}, Carry=${carry}`;
    }
    if (preset.kind === 'multiplier2x2') {
      const a = valFromBits(activeInputs.slice(0, 2));
      const b = valFromBits(activeInputs.slice(2, 4));
      const p = valFromBits(outBits);
      return `${a} × ${b} = ${p}`;
    }
    const a = valFromBits(activeInputs.slice(0, preset.bits));
    const b = valFromBits(activeInputs.slice(preset.bits, 2 * preset.bits));
    const s = valFromBits(outBits);
    return `${a} + ${b} = ${s}`;
  }, [circuit.outputWireIds, trace.final, preset.kind, preset.bits, activeInputs]);

  // SVG Layout Geometry
  const leftPad = 148;
  const colW = 40;
  const rightPad = 112;
  const topPad = 42;
  const bottomPad = 24;
  const rowH = 34;

  const svgWidth = Math.max(540, leftPad + circuit.gates.length * colW + rightPad);
  const svgHeight = topPad + circuit.wires.length * rowH + bottomPad;

  // Stage spans for shaded background regions
  const stageSpans = useMemo(() => {
    const spans: Array<{ stage: string; startIdx: number; endIdx: number }> = [];
    for (let i = 0; i < circuit.gates.length; i++) {
      const st = circuit.gates[i].stage ?? 'compute';
      const last = spans[spans.length - 1];
      if (last && last.stage === st) {
        last.endIdx = i;
      } else {
        spans.push({ stage: st, startIdx: i, endIdx: i });
      }
    }
    return spans;
  }, [circuit.gates]);

  return (
    <div className="stack-gap">
      <div className="card">
        <div className="card-header">
          <div className="toolbar">
            <label htmlFor="circuit-preset" className="muted-caption">
              Circuit:
            </label>
            <select
              id="circuit-preset"
              className="select"
              value={presetIdx}
              onChange={(e) => handleSelectPreset(Number(e.target.value))}
            >
              {CIRCUIT_PRESETS.map((p, idx) => (
                <option key={`${p.kind}-${p.bits}`} value={idx}>
                  {p.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              className={`btn ${uncompute ? 'success' : 'reverse'}`}
              onClick={() => {
                setUncompute((u) => !u);
                setStep(null);
              }}
            >
              {uncompute
                ? '✓ Bennett Uncompute ON (0 garbage)'
                : 'Raw Circuit (garbage retained)'}
            </button>
          </div>

          <div className="toolbar">
            <span className="pill info">{outputSummary}</span>
            <button type="button" className="btn btn-sm" onClick={() => handleCopy('real')}>
              Copy .real
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleCopy('qasm')}>
              Copy OpenQASM
            </button>
            {copyFeedback && <span className="pill ok">{copyFeedback}</span>}
          </div>
        </div>

        <div className="metrics-strip">
          <div className="metric-box">
            <div className="metric-label">Wires</div>
            <div className="metric-value">{metrics.wireCount}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Gates (N/CX/CCX)</div>
            <div className="metric-value">
              {metrics.gateCount}{' '}
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 500 }}>
                ({metrics.notCount}/{metrics.cnotCount}/{metrics.toffoliCount})
              </span>
            </div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Parallel Depth</div>
            <div className="metric-value">{metrics.depth}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Quantum Cost</div>
            <div className="metric-value">{metrics.quantumCost}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Ancilla</div>
            <div className="metric-value">{metrics.ancillaCount}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Garbage Bits</div>
            <div
              className="metric-value"
              style={{ color: metrics.garbageCount === 0 ? 'var(--green)' : 'var(--amber)' }}
            >
              {metrics.garbageCount}
            </div>
          </div>
        </div>

        <div className="toolbar" style={{ justifyContent: 'space-between' }}>
          <div className="toolbar">
            <span className="muted-caption">Click inputs to toggle:</span>
            {circuit.inputWireIds.map((wireId, idx) => {
              const wire = circuit.wires[wireId];
              const bit = activeInputs[idx];
              return (
                <button
                  key={wireId}
                  type="button"
                  className={`btn btn-sm ${bit === 1 ? 'primary' : ''}`}
                  onClick={() => toggleInputBit(idx)}
                >
                  {wire.name}={bit}
                </button>
              );
            })}
          </div>

          <div className="toolbar">
            <span className={`pill ${verification.bijective && verification.outputsExact ? 'ok' : 'err'}`}>
              {verification.bijective && verification.outputsExact
                ? `✓ Exhaustive check: ${verification.testedVectors}/${verification.testedVectors} vectors bijective & exact`
                : `✗ Verification failed (${verification.failures[0] ?? ''})`}
            </span>
            {uncompute && (
              <span className={`pill ${verification.ancillasRestoredZero ? 'ok' : 'err'}`}>
                {verification.ancillasRestoredZero
                  ? '✓ All ancillas & inputs restored'
                  : '✗ Ancilla dirty'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* SVG Diagram Card */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">
            Reversible Gate Network ({circuit.name})
          </span>
          <div className="toolbar">
            <button
              type="button"
              className="btn btn-sm reverse"
              onClick={() => setStep(Math.max(0, activeCol - 1))}
              disabled={activeCol <= 0}
            >
              ◀ Prev Gate
            </button>
            <input
              type="range"
              min={0}
              max={circuit.gates.length}
              value={activeCol}
              onChange={(e) => setStep(Number(e.target.value))}
              className="slider"
              style={{ width: 150 }}
              aria-label="Circuit gate scrubber"
            />
            <button
              type="button"
              className="btn btn-sm primary"
              onClick={() => setStep(Math.min(circuit.gates.length, activeCol + 1))}
              disabled={activeCol >= circuit.gates.length}
            >
              Next Gate ▶
            </button>
            <span className="pill info">
              Step {activeCol} / {circuit.gates.length}
            </span>
          </div>
        </div>

        <div className="svg-scroll">
          <svg
            width={svgWidth}
            height={svgHeight}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* Stage regions */}
            {stageSpans.map((sp) => {
              const x1 = leftPad + sp.startIdx * colW - colW / 2 + 4;
              const x2 = leftPad + sp.endIdx * colW + colW / 2 - 4;
              const color = stageColor(sp.stage);
              const fillOpacity = sp.stage === 'copy' ? 0.1 : sp.stage === 'uncompute' ? 0.08 : 0.06;
              return (
                <g key={`${sp.stage}-${sp.startIdx}`}>
                  <rect
                    x={x1}
                    y={16}
                    width={Math.max(20, x2 - x1)}
                    height={svgHeight - 28}
                    rx={6}
                    fill={color}
                    fillOpacity={fillOpacity}
                  />
                  <text
                    x={(x1 + x2) / 2}
                    y={29}
                    textAnchor="middle"
                    fontSize={10}
                    fontFamily="var(--font-mono)"
                    fontWeight={700}
                    fill={color}
                  >
                    {sp.stage.toUpperCase()}
                  </text>
                </g>
              );
            })}

            {/* Wire horizontal rails and left/right labels */}
            {circuit.wires.map((wire, wIdx) => {
              const y = topPad + wIdx * rowH + rowH / 2;
              const initBit = trace.initial[wIdx];
              const curBit = currentWireState[wIdx];
              const inputIdx = circuit.inputWireIds.indexOf(wire.id);
              const roleBadge =
                wire.role === 'input'
                  ? 'var(--accent)'
                  : wire.role === 'output'
                    ? 'var(--green)'
                    : wire.role === 'garbage'
                      ? 'var(--amber)'
                      : 'var(--text-dim)';

              return (
                <g key={wire.id}>
                  {/* Left wire name + role */}
                  <text
                    x={10}
                    y={y + 4}
                    fontSize={11.5}
                    fontFamily="var(--font-mono)"
                    fontWeight={700}
                    fill={roleBadge}
                  >
                    {wire.name}
                  </text>
                  <text
                    x={86}
                    y={y + 3}
                    fontSize={9.5}
                    fontFamily="var(--font-mono)"
                    fill="var(--text-dim)"
                  >
                    {wire.role}
                  </text>

                  {/* Initial bit pill (clickable if input) */}
                  <g
                    onClick={() => inputIdx >= 0 && toggleInputBit(inputIdx)}
                    style={{ cursor: inputIdx >= 0 ? 'pointer' : 'default' }}
                  >
                    <rect
                      x={120}
                      y={y - 10}
                      width={22}
                      height={20}
                      rx={4}
                      fill={initBit === 1 ? 'rgba(56, 189, 248, 0.22)' : 'var(--surface-2)'}
                      stroke={initBit === 1 ? 'var(--accent)' : 'var(--border-strong)'}
                      strokeWidth={1.2}
                    />
                    <text
                      x={131}
                      y={y + 4}
                      textAnchor="middle"
                      fontSize={11}
                      fontFamily="var(--font-mono)"
                      fontWeight={700}
                      fill={initBit === 1 ? 'var(--accent)' : 'var(--text-muted)'}
                    >
                      {initBit}
                    </text>
                  </g>

                  {/* Horizontal wire */}
                  <line
                    x1={leftPad - 6}
                    y1={y}
                    x2={leftPad + circuit.gates.length * colW + 18}
                    y2={y}
                    stroke={curBit === 1 ? 'var(--accent)' : 'var(--border-strong)'}
                    strokeWidth={curBit === 1 ? 2 : 1.5}
                  />

                  {/* Current bit readout at scrubber / right end */}
                  <rect
                    x={leftPad + circuit.gates.length * colW + 24}
                    y={y - 10}
                    width={24}
                    height={20}
                    rx={4}
                    fill={curBit === 1 ? 'rgba(52, 211, 153, 0.2)' : 'var(--surface-2)'}
                    stroke={curBit === 1 ? 'var(--green)' : 'var(--border-strong)'}
                    strokeWidth={1.2}
                  />
                  <text
                    x={leftPad + circuit.gates.length * colW + 36}
                    y={y + 4}
                    textAnchor="middle"
                    fontSize={11}
                    fontFamily="var(--font-mono)"
                    fontWeight={700}
                    fill={curBit === 1 ? 'var(--green)' : 'var(--text-muted)'}
                  >
                    {curBit}
                  </text>
                  <text
                    x={leftPad + circuit.gates.length * colW + 55}
                    y={y + 3}
                    fontSize={9.5}
                    fontFamily="var(--font-mono)"
                    fill={wire.role === 'garbage' ? 'var(--amber)' : 'var(--text-dim)'}
                  >
                    {wire.role === 'output'
                      ? 'OUT'
                      : wire.role === 'garbage'
                        ? 'GARB'
                        : wire.role === 'ancilla'
                          ? 'ANC'
                          : 'IN'}
                  </text>
                </g>
              );
            })}

            {/* Scrubber Wavefront Line */}
            {(() => {
              const xCursor = leftPad + activeCol * colW - colW / 2;
              return (
                <line
                  x1={xCursor}
                  y1={topPad - 4}
                  x2={xCursor}
                  y2={svgHeight - bottomPad + 4}
                  stroke="var(--amber)"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
              );
            })()}

            {/* Gates */}
            {circuit.gates.map((gate, gIdx) => {
              const x = leftPad + gIdx * colW;
              const [minW, maxW] = gateSpan(gate);
              const yTop = topPad + minW * rowH + rowH / 2;
              const yBot = topPad + maxW * rowH + rowH / 2;
              const yTarget = topPad + gate.target * rowH + rowH / 2;
              const color = stageColor(gate.stage);
              const executed = gIdx < activeCol;
              const opacity = executed ? 1 : 0.45;

              const controls =
                gate.type === 'NOT'
                  ? []
                  : gate.type === 'CNOT'
                    ? [gate.control]
                    : gate.controls;

              return (
                <g
                  key={gIdx}
                  opacity={opacity}
                  onClick={() => setStep(gIdx + 1)}
                  style={{ cursor: 'pointer' }}
                >
                  {/* Hit area */}
                  <rect
                    x={x - colW / 2 + 2}
                    y={topPad}
                    width={colW - 4}
                    height={circuit.wires.length * rowH}
                    fill="transparent"
                  />

                  {/* Vertical connector */}
                  {minW !== maxW && (
                    <line
                      x1={x}
                      y1={yTop}
                      x2={x}
                      y2={yBot}
                      stroke={color}
                      strokeWidth={2}
                    />
                  )}

                  {/* Control dots */}
                  {controls.map((cWire) => {
                    const cy = topPad + cWire * rowH + rowH / 2;
                    return <circle key={cWire} cx={x} cy={cy} r={5} fill={color} />;
                  })}

                  {/* Target XOR circle ⊕ */}
                  <circle
                    cx={x}
                    cy={yTarget}
                    r={9}
                    fill="var(--bg)"
                    stroke={color}
                    strokeWidth={2}
                  />
                  <line x1={x - 6} y1={yTarget} x2={x + 6} y2={yTarget} stroke={color} strokeWidth={1.8} />
                  <line x1={x} y1={yTarget - 6} x2={x} y2={yTarget + 6} stroke={color} strokeWidth={1.8} />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {showExport !== 'none' && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">
              {showExport === 'real' ? 'RevLib (.real) Export' : 'OpenQASM 2.0 Export'}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setShowExport('none')}>
              Close
            </button>
          </div>
          <pre
            style={{
              margin: 0,
              padding: 12,
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              overflowX: 'auto',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
            }}
          >
            {showExport === 'real' ? realText : qasmText}
          </pre>
        </div>
      )}
    </div>
  );
}
