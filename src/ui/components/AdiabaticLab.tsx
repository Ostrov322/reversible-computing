import { useMemo, useState } from 'react';
import {
  SCALED_22NM_PARAMS,
  SKY130_DEFAULT_PARAMS,
  computeEnergyCurve,
  computeEnergyPoint,
  samplePowerClocks,
  type AdiabaticParams,
  type MeasuredBenchmarkDataset,
} from '../../core/adiabatic';
import sky130Raw from '../../data/sky130_half_adder.json';

const SKY130_BENCHMARK = sky130Raw as MeasuredBenchmarkDataset;

function formatFreq(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(2)} GHz`;
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}

function formatEnergy(j: number): string {
  if (j >= 1e-12) return `${(j * 1e12).toFixed(2)} pJ`;
  if (j >= 1e-15) return `${(j * 1e15).toFixed(2)} fJ`;
  if (j >= 1e-18) return `${(j * 1e18).toFixed(2)} aJ`;
  return `${(j * 1e21).toFixed(2)} zJ`;
}

function formatTime(s: number): string {
  if (s >= 1e-6) return `${(s * 1e6).toFixed(2)} µs`;
  if (s >= 1e-9) return `${(s * 1e9).toFixed(2)} ns`;
  return `${(s * 1e12).toFixed(1)} ps`;
}

export function AdiabaticLab() {
  const [nodePreset, setNodePreset] = useState<'sky130' | '22nm' | 'custom'>('sky130');
  const [params, setParams] = useState<AdiabaticParams>({ ...SKY130_DEFAULT_PARAMS });
  const [logFreq, setLogFreq] = useState<number>(7.0); // 10 MHz
  const [showSpiceOverlay, setShowSpiceOverlay] = useState<boolean>(true);

  const freqHz = Math.pow(10, logFreq);

  const selectNodePreset = (kind: 'sky130' | '22nm') => {
    setNodePreset(kind);
    setParams(kind === 'sky130' ? { ...SKY130_DEFAULT_PARAMS } : { ...SCALED_22NM_PARAMS });
  };

  const updateParam = <K extends keyof AdiabaticParams>(key: K, value: number) => {
    setNodePreset('custom');
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const currentPoint = useMemo(
    () => computeEnergyPoint(freqHz, params),
    [freqHz, params]
  );

  const curve = useMemo(
    () => computeEnergyCurve(params, 1e5, 1e9, 81),
    [params]
  );

  const waveforms = useMemo(
    () => samplePowerClocks(freqHz, params, 120),
    [freqHz, params]
  );

  const tauS = params.resistanceOhm * params.capacitanceF;
  const adiabaticityRatio = tauS > 0 ? currentPoint.rampTimeS / tauS : 999;

  // ------------------------------------------------------------------
  // Oscilloscope SVG geometry (1.5 periods: tNorm 0 .. 1.5)
  // ------------------------------------------------------------------
  const scopeW = 680;
  const scopeH = 274;
  const scLeft = 48;
  const scRight = 664;
  const scSpanX = scRight - scLeft;
  const vTop = 26;
  const vBot = 136;
  const iTop = 166;
  const iBot = 250;
  const iMid = (iTop + iBot) / 2;

  const xScope = (tNorm: number) => scLeft + (tNorm / 1.5) * scSpanX;
  const yVolt = (v: number) => vBot - (v / Math.max(params.vdd * 1.08, 0.1)) * (vBot - vTop);

  const maxAbsI = useMemo(() => {
    let m = 1e-9;
    for (const s of waveforms) {
      m = Math.max(m, Math.abs(s.iLoadAdiabaticA));
    }
    return m * 1.15;
  }, [waveforms]);

  const yCurr = (currA: number) => iMid - (currA / maxAbsI) * ((iBot - iTop) / 2 - 4);

  const polyFrom = (pts: Array<[number, number]>) =>
    pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  const phi0Pts = polyFrom(waveforms.map((s) => [xScope(s.tNorm), yVolt(s.phi0)]));
  const phi1Pts = polyFrom(waveforms.map((s) => [xScope(s.tNorm), yVolt(s.phi1)]));
  const phi2Pts = polyFrom(waveforms.map((s) => [xScope(s.tNorm), yVolt(s.phi2)]));
  const phi3Pts = polyFrom(waveforms.map((s) => [xScope(s.tNorm), yVolt(s.phi3)]));
  const vOutPts = polyFrom(waveforms.map((s) => [xScope(s.tNorm), yVolt(s.vOutAdiabatic)]));

  const currLinePts = polyFrom(
    waveforms.map((s) => [xScope(s.tNorm), yCurr(s.iLoadAdiabaticA)])
  );
  const currPosAreaPts = polyFrom([
    [xScope(0), iMid],
    ...waveforms.map((s): [number, number] => [
      xScope(s.tNorm),
      yCurr(Math.max(0, s.iLoadAdiabaticA)),
    ]),
    [xScope(1.5), iMid],
  ]);
  const currNegAreaPts = polyFrom([
    [xScope(0), iMid],
    ...waveforms.map((s): [number, number] => [
      xScope(s.tNorm),
      yCurr(Math.min(0, s.iLoadAdiabaticA)),
    ]),
    [xScope(1.5), iMid],
  ]);

  // ------------------------------------------------------------------
  // Log-Log E(f) Chart geometry
  // ------------------------------------------------------------------
  const chW = 680;
  const chH = 264;
  const chLeft = 64;
  const chRight = 660;
  const chTop = 22;
  const chBot = 226;

  const { logEMin, logEMax, yTicks } = useMemo(() => {
    let minE = Infinity;
    let maxE = 0;
    for (const p of curve) {
      minE = Math.min(minE, p.twoLalJ, p.pfalJ, p.cmosJ);
      maxE = Math.max(maxE, p.twoLalJ, p.pfalJ, p.cmosJ);
    }
    if (showSpiceOverlay) {
      for (const sp of SKY130_BENCHMARK.points) {
        if (sp.cmosJ !== undefined) {
          minE = Math.min(minE, sp.cmosJ);
          maxE = Math.max(maxE, sp.cmosJ);
        }
        if (sp.pfalJ !== undefined) {
          minE = Math.min(minE, sp.pfalJ);
          maxE = Math.max(maxE, sp.pfalJ);
        }
        if (sp.twoLalJ !== undefined) {
          minE = Math.min(minE, sp.twoLalJ);
          maxE = Math.max(maxE, sp.twoLalJ);
        }
      }
    }
    const lo = Math.floor(Math.log10(Math.max(minE * 0.6, 1e-21)));
    const hi = Math.ceil(Math.log10(Math.max(maxE * 1.4, 1e-12)));
    const ticks: number[] = [];
    for (let e = lo; e <= hi; e++) ticks.push(e);
    return { logEMin: lo, logEMax: Math.max(hi, lo + 1), yTicks: ticks };
  }, [curve, showSpiceOverlay]);

  const xFreq = (hz: number) => {
    const frac = (Math.log10(hz) - 5) / 4; // 1e5..1e9
    return chLeft + Math.max(0, Math.min(1, frac)) * (chRight - chLeft);
  };
  const yEnergy = (j: number) => {
    const lj = Math.log10(Math.max(j, 1e-22));
    const frac = (lj - logEMin) / (logEMax - logEMin);
    return chBot - Math.max(0, Math.min(1, frac)) * (chBot - chTop);
  };

  const cmosPts = polyFrom(curve.map((p) => [xFreq(p.freqHz), yEnergy(p.cmosJ)]));
  const pfalPts = polyFrom(curve.map((p) => [xFreq(p.freqHz), yEnergy(p.pfalJ)]));
  const twoLalPts = polyFrom(curve.map((p) => [xFreq(p.freqHz), yEnergy(p.twoLalJ)]));

  const spiceCmosPts = polyFrom(
    SKY130_BENCHMARK.points
      .filter((p) => p.cmosJ !== undefined)
      .map((p) => [xFreq(p.freqHz), yEnergy(p.cmosJ!)])
  );
  const spicePfalPts = polyFrom(
    SKY130_BENCHMARK.points
      .filter((p) => p.pfalJ !== undefined)
      .map((p) => [xFreq(p.freqHz), yEnergy(p.pfalJ!)])
  );
  const spiceTwoLalPts = polyFrom(
    SKY130_BENCHMARK.points
      .filter((p) => p.twoLalJ !== undefined)
      .map((p) => [xFreq(p.freqHz), yEnergy(p.twoLalJ!)])
  );

  const markerX = xFreq(freqHz);

  return (
    <div className="grid-controls">
      {/* Left: Controls */}
      <div className="card stack-gap">
        <div>
          <div className="card-title" style={{ marginBottom: 8 }}>
            Technology & Power-Clock Parameters
          </div>
          <div className="toolbar">
            <button
              type="button"
              className={`btn btn-sm ${nodePreset === 'sky130' ? 'primary' : ''}`}
              onClick={() => selectNodePreset('sky130')}
            >
              Sky130 (130nm, 1.8V)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${nodePreset === '22nm' ? 'primary' : ''}`}
              onClick={() => selectNodePreset('22nm')}
            >
              Scaled 22nm (0.8V)
            </button>
          </div>
        </div>

        <div className="slider-group">
          <div className="slider-label">
            <span>Clock Frequency f</span>
            <strong>{formatFreq(freqHz)}</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={5}
            max={9}
            step={0.05}
            value={logFreq}
            onChange={(e) => setLogFreq(Number(e.target.value))}
          />
          <div className="muted-caption">
            Ramp T = {formatTime(currentPoint.rampTimeS)} · τ = RC = {formatTime(tauS)}
          </div>
        </div>

        <div className="slider-group">
          <div className="slider-label">
            <span>Supply Swing Vdd</span>
            <strong>{params.vdd.toFixed(2)} V</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={0.6}
            max={2.2}
            step={0.05}
            value={params.vdd}
            onChange={(e) => updateParam('vdd', Number(e.target.value))}
          />
        </div>

        <div className="slider-group">
          <div className="slider-label">
            <span>Threshold Vth (PFAL floor)</span>
            <strong>{params.vth.toFixed(2)} V</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={0.15}
            max={0.7}
            step={0.01}
            value={params.vth}
            onChange={(e) => updateParam('vth', Number(e.target.value))}
          />
        </div>

        <div className="slider-group">
          <div className="slider-label">
            <span>Load Capacitance C_L</span>
            <strong>{(params.capacitanceF * 1e15).toFixed(0)} fF</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={1}
            max={100}
            step={1}
            value={Math.round(params.capacitanceF * 1e15)}
            onChange={(e) => updateParam('capacitanceF', Number(e.target.value) * 1e-15)}
          />
        </div>

        <div className="slider-group">
          <div className="slider-label">
            <span>Channel Resistance R_on</span>
            <strong>{params.resistanceOhm} Ω</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={200}
            max={10000}
            step={100}
            value={params.resistanceOhm}
            onChange={(e) => updateParam('resistanceOhm', Number(e.target.value))}
          />
        </div>

        <div className="slider-group">
          <div className="slider-label">
            <span>Static Leakage I_leak</span>
            <strong>{(params.leakageCurrentA * 1e9).toFixed(1)} nA</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={0}
            max={20}
            step={0.5}
            value={params.leakageCurrentA * 1e9}
            onChange={(e) => updateParam('leakageCurrentA', Number(e.target.value) * 1e-9)}
          />
        </div>

        <div className="slider-group" style={{ marginBottom: 0 }}>
          <div className="slider-label">
            <span>Temperature T</span>
            <strong>{params.tempK} K</strong>
          </div>
          <input
            type="range"
            className="slider"
            min={77}
            max={400}
            step={1}
            value={params.tempK}
            onChange={(e) => updateParam('tempK', Number(e.target.value))}
          />
        </div>
      </div>

      {/* Right: Metrics + Charts */}
      <div className="stack-gap">
        <div className="card">
          <div className="metrics-strip" style={{ marginBottom: 0 }}>
            <div className="metric-box">
              <div className="metric-label">Static CMOS (α=0.5)</div>
              <div className="metric-value" style={{ color: 'var(--red)' }}>
                {formatEnergy(currentPoint.cmosJ)}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Semi-Adiabatic PFAL</div>
              <div className="metric-value" style={{ color: 'var(--amber)' }}>
                {formatEnergy(currentPoint.pfalJ)}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Reversible 2LAL</div>
              <div className="metric-value" style={{ color: 'var(--accent)' }}>
                {formatEnergy(currentPoint.twoLalJ)}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">2LAL Savings</div>
              <div className="metric-value" style={{ color: 'var(--green)' }}>
                {currentPoint.savingRatio2Lal.toFixed(1)}×
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Adiabaticity T/RC</div>
              <div
                className="metric-value"
                style={{ color: adiabaticityRatio >= 3 ? 'var(--green)' : 'var(--amber)' }}
              >
                {adiabaticityRatio >= 100
                  ? `${adiabaticityRatio.toFixed(0)}×`
                  : `${adiabaticityRatio.toFixed(1)}×`}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Landauer kT·ln2</div>
              <div className="metric-value" style={{ color: 'var(--purple)' }}>
                {formatEnergy(currentPoint.landauerJ)}
              </div>
            </div>
          </div>
        </div>

        {/* Oscilloscope */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">
              4-Phase Power-Clock (φ0…φ3) & Bidirectional Charge Recovery Current
            </span>
            <div className="toolbar">
              <span className="pill info">I &gt; 0: charging C_L</span>
              <span className="pill ok">I &lt; 0: charge returning to LC tank</span>
            </div>
          </div>
          <div className="svg-scroll" style={{ padding: 8 }}>
            <svg
              viewBox={`0 0 ${scopeW} ${scopeH}`}
              width="100%"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Cycle 1 phase guides */}
              {[
                { label: 'EVAL', a: 0, b: 0.25, col: 'var(--accent)' },
                { label: 'HOLD', a: 0.25, b: 0.5, col: 'var(--green)' },
                { label: 'RECOVER', a: 0.5, b: 0.75, col: 'var(--amber)' },
                { label: 'WAIT', a: 0.75, b: 1.0, col: 'var(--text-dim)' },
              ].map((ph) => (
                <g key={ph.label}>
                  <rect
                    x={xScope(ph.a)}
                    y={vTop}
                    width={xScope(ph.b) - xScope(ph.a)}
                    height={vBot - vTop}
                    fill={ph.col}
                    fillOpacity={0.05}
                  />
                  <text
                    x={(xScope(ph.a) + xScope(ph.b)) / 2}
                    y={16}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontFamily="var(--font-mono)"
                    fontWeight={700}
                    fill={ph.col}
                  >
                    {ph.label}
                  </text>
                </g>
              ))}

              {/* Voltage Axes */}
              <line x1={scLeft} y1={vBot} x2={scRight} y2={vBot} stroke="var(--border-strong)" />
              <line x1={scLeft} y1={vTop} x2={scLeft} y2={vBot} stroke="var(--border-strong)" />
              <text x={scLeft - 6} y={vTop + 8} textAnchor="end" fontSize={9.5} fontFamily="var(--font-mono)" fill="var(--text-muted)">
                {params.vdd.toFixed(1)}V
              </text>
              <text x={scLeft - 6} y={vBot + 3} textAnchor="end" fontSize={9.5} fontFamily="var(--font-mono)" fill="var(--text-muted)">
                0V
              </text>

              {/* Clocks & Vout */}
              <polyline points={phi3Pts} fill="none" stroke="var(--purple)" strokeOpacity={0.5} strokeWidth={1.3} strokeDasharray="3 3" />
              <polyline points={phi2Pts} fill="none" stroke="var(--amber)" strokeOpacity={0.5} strokeWidth={1.3} strokeDasharray="3 3" />
              <polyline points={phi1Pts} fill="none" stroke="var(--green)" strokeOpacity={0.65} strokeWidth={1.5} strokeDasharray="5 3" />
              <polyline points={phi0Pts} fill="none" stroke="var(--accent)" strokeWidth={2} />
              <polyline points={vOutPts} fill="none" stroke="#f8fafc" strokeWidth={2.2} strokeDasharray="4 2" />

              {/* Current section */}
              <text x={scLeft} y={156} fontSize={10} fontFamily="var(--font-mono)" fill="var(--text-muted)">
                Load current I(t) [max ±{(maxAbsI * 1e6).toFixed(1)} µA]
              </text>
              <line x1={scLeft} y1={iMid} x2={scRight} y2={iMid} stroke="var(--border-strong)" strokeDasharray="4 3" />
              <line x1={scLeft} y1={iTop} x2={scLeft} y2={iBot} stroke="var(--border-strong)" />
              <text x={scLeft - 6} y={iMid + 3} textAnchor="end" fontSize={9.5} fontFamily="var(--font-mono)" fill="var(--text-muted)">
                0
              </text>

              <polygon points={currPosAreaPts} fill="var(--accent)" fillOpacity={0.22} />
              <polygon points={currNegAreaPts} fill="var(--green)" fillOpacity={0.26} />
              <polyline points={currLinePts} fill="none" stroke="var(--accent)" strokeWidth={1.8} />

              {/* X labels */}
              {[0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5].map((tn) => (
                <text
                  key={tn}
                  x={xScope(tn)}
                  y={scopeH - 6}
                  textAnchor="middle"
                  fontSize={9.5}
                  fontFamily="var(--font-mono)"
                  fill="var(--text-dim)"
                >
                  {tn}T
                </text>
              ))}
            </svg>
          </div>
        </div>

        {/* Log-Log E(f) Benchmark */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Energy per Operation vs Frequency E(f) [Log-Log]</span>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`btn btn-sm ${showSpiceOverlay ? 'primary' : ''}`}
                onClick={() => setShowSpiceOverlay((v) => !v)}
              >
                {showSpiceOverlay ? 'Hide Sky130 ngspice' : 'Show Sky130 ngspice'}
              </button>
              <span className="pill ok">ngspice 44.2 · 1–500 MHz</span>
            </div>
          </div>
          <div className="svg-scroll" style={{ padding: 8 }}>
            <svg
              viewBox={`0 0 ${chW} ${chH}`}
              width="100%"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Horizontal log decades */}
              {yTicks.map((exp) => {
                const y = yEnergy(Math.pow(10, exp));
                return (
                  <g key={exp}>
                    <line
                      x1={chLeft}
                      y1={y}
                      x2={chRight}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={chLeft - 8}
                      y={y + 3}
                      textAnchor="end"
                      fontSize={9.5}
                      fontFamily="var(--font-mono)"
                      fill="var(--text-dim)"
                    >
                      1e{exp}J
                    </text>
                  </g>
                );
              })}

              {/* Vertical frequency decades */}
              {[
                { hz: 1e5, lbl: '100kHz' },
                { hz: 1e6, lbl: '1MHz' },
                { hz: 1e7, lbl: '10MHz' },
                { hz: 1e8, lbl: '100MHz' },
                { hz: 1e9, lbl: '1GHz' },
              ].map((t) => {
                const x = xFreq(t.hz);
                return (
                  <g key={t.hz}>
                    <line
                      x1={x}
                      y1={chTop}
                      x2={x}
                      y2={chBot}
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={x}
                      y={chBot + 16}
                      textAnchor="middle"
                      fontSize={10}
                      fontFamily="var(--font-mono)"
                      fill="var(--text-dim)"
                    >
                      {t.lbl}
                    </text>
                  </g>
                );
              })}

              {/* Axes */}
              <line x1={chLeft} y1={chBot} x2={chRight} y2={chBot} stroke="var(--border-strong)" />
              <line x1={chLeft} y1={chTop} x2={chLeft} y2={chBot} stroke="var(--border-strong)" />

              {/* Curves */}
              <polyline points={cmosPts} fill="none" stroke="var(--red)" strokeWidth={2.2} strokeDasharray="6 4" />
              <polyline points={pfalPts} fill="none" stroke="var(--amber)" strokeWidth={2.2} strokeDasharray="3 3" />
              <polyline points={twoLalPts} fill="none" stroke="var(--accent)" strokeWidth={2.6} />

              {/* Empirical Sky130 ngspice Half Adder overlay */}
              {showSpiceOverlay && (
                <g>
                  <polyline
                    points={spiceCmosPts}
                    fill="none"
                    stroke="var(--red)"
                    strokeOpacity={0.55}
                    strokeWidth={1.5}
                  />
                  <polyline
                    points={spicePfalPts}
                    fill="none"
                    stroke="var(--amber)"
                    strokeOpacity={0.55}
                    strokeWidth={1.5}
                  />
                  <polyline
                    points={spiceTwoLalPts}
                    fill="none"
                    stroke="var(--accent)"
                    strokeOpacity={0.7}
                    strokeWidth={1.6}
                  />
                  {SKY130_BENCHMARK.points.map((sp) => {
                    const px = xFreq(sp.freqHz);
                    return (
                      <g key={sp.freqHz}>
                        {sp.cmosJ !== undefined && (
                          <rect
                            x={px - 3.5}
                            y={yEnergy(sp.cmosJ) - 3.5}
                            width={7}
                            height={7}
                            fill="var(--bg)"
                            stroke="var(--red)"
                            strokeWidth={1.8}
                          />
                        )}
                        {sp.pfalJ !== undefined && (() => {
                          const py = yEnergy(sp.pfalJ);
                          return (
                            <polygon
                              points={`${px},${py - 4.4} ${px + 4.1},${py + 3.4} ${px - 4.1},${py + 3.4}`}
                              fill="var(--bg)"
                              stroke="var(--amber)"
                              strokeWidth={1.8}
                            />
                          );
                        })()}
                        {sp.twoLalJ !== undefined && (() => {
                          const py = yEnergy(sp.twoLalJ);
                          return (
                            <polygon
                              points={`${px},${py - 4.5} ${px + 4.5},${py} ${px},${py + 4.5} ${px - 4.5},${py}`}
                              fill="var(--accent)"
                              stroke="var(--bg)"
                              strokeWidth={1.2}
                            />
                          );
                        })()}
                      </g>
                    );
                  })}
                </g>
              )}

              {/* Crosshair */}
              <line
                x1={markerX}
                y1={chTop}
                x2={markerX}
                y2={chBot}
                stroke="var(--text-muted)"
                strokeWidth={1.2}
                strokeDasharray="4 2"
              />
              <circle cx={markerX} cy={yEnergy(currentPoint.cmosJ)} r={4.5} fill="var(--red)" />
              <circle cx={markerX} cy={yEnergy(currentPoint.pfalJ)} r={4.5} fill="var(--amber)" />
              <circle cx={markerX} cy={yEnergy(currentPoint.twoLalJ)} r={5} fill="var(--accent)" />

              {/* Inline Legend */}
              <text x={chRight - 6} y={chTop + 14} textAnchor="end" fontSize={10} fontFamily="var(--font-mono)" fontWeight={700} fill="var(--red)">
                --- Static CMOS (½CVdd² + leak)
              </text>
              <text x={chRight - 6} y={chTop + 29} textAnchor="end" fontSize={10} fontFamily="var(--font-mono)" fontWeight={700} fill="var(--amber)">
                ··· PFAL (½CVth² floor + adiab)
              </text>
              <text x={chRight - 6} y={chTop + 44} textAnchor="end" fontSize={10} fontFamily="var(--font-mono)" fontWeight={700} fill="var(--accent)">
                ─── 2LAL Reversible (~f + leak U-min)
              </text>
              {showSpiceOverlay && (
                <text x={chRight - 6} y={chTop + 59} textAnchor="end" fontSize={9.5} fontFamily="var(--font-mono)" fill="var(--text-muted)">
                  □ △ ◆ Measured Sky130 SPICE Half Adder (20 fF)
                </text>
              )}
            </svg>
          </div>
        </div>

        {/* Measured SkyWater SKY130 SPICE Summary Table */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Measured {SKY130_BENCHMARK.nodeName}</span>
            <span className="pill">{SKY130_BENCHMARK.source}</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontFamily: 'var(--font-mono)',
                fontSize: '0.82rem',
              }}
            >
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-strong)', color: 'var(--text-dim)', textAlign: 'right' }}>
                  <th style={{ padding: '6px 8px', textAlign: 'left' }}>Freq</th>
                  <th style={{ padding: '6px 8px', color: 'var(--red)' }}>CMOS</th>
                  <th style={{ padding: '6px 8px', color: 'var(--amber)' }}>PFAL</th>
                  <th style={{ padding: '6px 8px', color: 'var(--accent)' }}>2LAL TG</th>
                  <th style={{ padding: '6px 8px', color: 'var(--green)' }}>Savings</th>
                </tr>
              </thead>
              <tbody>
                {SKY130_BENCHMARK.points.map((pt) => {
                  const ratio =
                    pt.cmosJ !== undefined && pt.twoLalJ !== undefined
                      ? `${(pt.cmosJ / pt.twoLalJ).toFixed(1)}×`
                      : '—';
                  const isNearCurrent = Math.abs(Math.log10(pt.freqHz) - logFreq) < 0.08;
                  return (
                    <tr
                      key={pt.freqHz}
                      onClick={() => setLogFreq(Math.log10(pt.freqHz))}
                      title="Click to inspect this frequency"
                      style={{
                        borderBottom: '1px solid var(--border)',
                        textAlign: 'right',
                        cursor: 'pointer',
                        background: isNearCurrent ? 'rgba(56, 189, 248, 0.08)' : undefined,
                      }}
                    >
                      <td style={{ padding: '6px 8px', textAlign: 'left', fontWeight: 600 }}>
                        {formatFreq(pt.freqHz)}
                      </td>
                      <td style={{ padding: '6px 8px', color: 'var(--red)' }}>
                        {pt.cmosJ !== undefined ? formatEnergy(pt.cmosJ) : '—'}
                      </td>
                      <td style={{ padding: '6px 8px', color: pt.pfalJ !== undefined ? 'var(--amber)' : 'var(--text-dim)' }}>
                        {pt.pfalJ !== undefined ? formatEnergy(pt.pfalJ) : 'RC cutoff'}
                      </td>
                      <td style={{ padding: '6px 8px', color: 'var(--accent)', fontWeight: 600 }}>
                        {pt.twoLalJ !== undefined ? formatEnergy(pt.twoLalJ) : '—'}
                      </td>
                      <td style={{ padding: '6px 8px', color: 'var(--green)', fontWeight: 600 }}>
                        {ratio}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="muted-caption" style={{ marginTop: 8 }}>
            Peak measured advantage: 94.0× at 2 MHz (0.67 fJ vs 63.27 fJ) at the leakage U-minimum. PFAL reaches 130 nm RC evaluation cutoff above 300 MHz; 2LAL crosses above CMOS between 300 MHz (54.20 fJ) and 500 MHz (74.81 fJ). Click any row to snap crosshair.
          </div>
        </div>
      </div>
    </div>
  );
}
