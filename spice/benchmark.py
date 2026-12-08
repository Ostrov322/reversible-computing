#!/usr/bin/env python3
"""Sky130 Half Adder SPICE benchmark runner (Static CMOS vs PFAL vs 2LAL)."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional

from netlists import (
    build_2lal_half_adder_netlist,
    build_cmos_half_adder_netlist,
    build_pfal_half_adder_netlist,
    get_pdk_root,
)

FREQS = [1e6, 2e6, 5e6, 10e6, 20e6, 50e6, 100e6, 200e6, 300e6, 500e6]

TRUTH_SUM = [0, 1, 1, 0]
TRUTH_CARRY = [0, 0, 0, 1]


def find_ngspice() -> str:
    """Locate ngspice binary portably via PATH or ~/.local/bin/ngspice."""
    found = shutil.which("ngspice")
    if found:
        return found
    local_bin = Path.home() / ".local" / "bin" / "ngspice"
    if local_bin.exists():
        return str(local_bin)
    return "ngspice"


@dataclass
class BenchmarkPoint:
    freqHz: float
    cmosJ: float
    pfalJ: Optional[float]
    twoLalJ: float


def run_ngspice(netlist: str, workdir: Path) -> str:
    """Run ngspice in batch mode and return stdout."""
    netlist_path = workdir / "circuit.cir"
    netlist_path.write_text(netlist)

    spiceinit_src = Path(__file__).parent / ".spiceinit"
    if not spiceinit_src.exists():
        spiceinit_src = Path.home() / ".spiceinit"
    if spiceinit_src.exists():
        shutil.copy2(spiceinit_src, workdir / ".spiceinit")

    result = subprocess.run(
        [find_ngspice(), "-b", "circuit.cir"],
        cwd=workdir,
        capture_output=True,
        text=True,
        timeout=120,
    )
    if result.returncode != 0:
        raise RuntimeError(f"ngspice failed:\n{result.stderr}\n{result.stdout}")
    return result.stdout


def parse_measurements(stdout: str) -> dict[str, float]:
    """Parse `.meas tran` lines from ngspice stdout."""
    measurements: dict[str, float] = {}
    pattern = re.compile(r"^\s*(\w+)\s*=\s*([+-]?\d+\.?\d*(?:[eE][+-]?\d+)?)(?:\s|$)")
    for line in stdout.splitlines():
        match = pattern.match(line)
        if match:
            measurements[match.group(1)] = float(match.group(2))
    return measurements


def verify_cmos_truth(meas: dict[str, float]) -> bool:
    v_sum = [meas.get(f"v_sum_{s}", -1.0) for s in ["00", "01", "10", "11"]]
    v_carry = [meas.get(f"v_carry_{c}", -1.0) for c in ["00", "01", "10", "11"]]
    for vs, vc, exp_s, exp_c in zip(v_sum, v_carry, TRUTH_SUM, TRUTH_CARRY):
        if (vs < 1.2 if exp_s else vs > 0.5) or (vc < 1.2 if exp_c else vc > 0.5):
            return False
    return True


def _verify_dual_rail(
    meas: dict[str, float], v_hi: float, v_lo: float
) -> bool:
    for suffix, exp_s, exp_c in zip(["00", "01", "10", "11"], TRUTH_SUM, TRUTH_CARRY):
        vs = meas.get(f"v_sum_{suffix}", -1.0)
        vsb = meas.get(f"v_sumb_{suffix}", -1.0)
        vc = meas.get(f"v_carry_{suffix}", -1.0)
        vcb = meas.get(f"v_carryb_{suffix}", -1.0)
        if exp_s == 1:
            if vs < v_hi or vsb > v_lo:
                return False
        else:
            if vs > v_lo or vsb < v_hi:
                return False
        if exp_c == 1:
            if vc < v_hi or vcb > v_lo:
                return False
        else:
            if vc > v_lo or vcb < v_hi:
                return False
    return True


def verify_pfal_truth(meas: dict[str, float]) -> bool:
    return _verify_dual_rail(meas, v_hi=1.2, v_lo=0.5)


def verify_2lal_truth(meas: dict[str, float]) -> bool:
    return _verify_dual_rail(meas, v_hi=1.5, v_lo=0.25)


def run_cmos(freq_hz: float, pdk_root: str) -> tuple[float, dict[str, float]]:
    netlist = build_cmos_half_adder_netlist(freq_hz, pdk_root)
    with tempfile.TemporaryDirectory() as tmpdir:
        meas = parse_measurements(run_ngspice(netlist, Path(tmpdir)))
    if not verify_cmos_truth(meas):
        raise ValueError(f"CMOS truth table failed at {freq_hz} Hz: {meas}")
    e_total = meas.get("e_total", 0.0)
    if e_total <= 0:
        raise ValueError(f"CMOS energy <= 0 at {freq_hz} Hz: {e_total}")
    return e_total / 4.0, meas


def run_pfal(freq_hz: float, pdk_root: str) -> tuple[float, dict[str, float]]:
    netlist = build_pfal_half_adder_netlist(freq_hz, pdk_root)
    with tempfile.TemporaryDirectory() as tmpdir:
        meas = parse_measurements(run_ngspice(netlist, Path(tmpdir)))
    if not verify_pfal_truth(meas):
        raise ValueError(f"PFAL truth table failed at {freq_hz} Hz: {meas}")
    e_total = meas.get("e_phi0", 0.0) + meas.get("e_well", 0.0)
    if e_total <= 0:
        raise ValueError(f"PFAL energy <= 0 at {freq_hz} Hz: {e_total}")
    if meas.get("i_min", 0.0) >= 0:
        raise ValueError(f"PFAL lacks charge recovery at {freq_hz} Hz: {meas.get('i_min')}")
    return e_total / 4.0, meas


def run_2lal(
    freq_hz: float, pdk_root: str, dump_waveform_path: Optional[str] = None
) -> tuple[float, dict[str, float]]:
    netlist = build_2lal_half_adder_netlist(freq_hz, pdk_root, dump_waveform_path)
    with tempfile.TemporaryDirectory() as tmpdir:
        meas = parse_measurements(run_ngspice(netlist, Path(tmpdir)))
    if not verify_2lal_truth(meas):
        raise ValueError(f"2LAL truth table failed at {freq_hz} Hz: {meas}")
    e_total = meas.get("e_phi0", 0.0) + meas.get("e_well", 0.0)
    if e_total <= 0:
        raise ValueError(f"2LAL energy <= 0 at {freq_hz} Hz: {e_total}")
    if meas.get("i_min", 0.0) >= 0:
        raise ValueError(f"2LAL lacks charge recovery at {freq_hz} Hz: {meas.get('i_min')}")
    return e_total / 4.0, meas


def run_single_freq(freq_hz: float, waveform_csv_str: Optional[str] = None) -> BenchmarkPoint:
    pdk_root = get_pdk_root()
    cmos_j, _ = run_cmos(freq_hz, pdk_root)
    pfal_j: Optional[float]
    try:
        pfal_j, _ = run_pfal(freq_hz, pdk_root)
    except ValueError as err:
        if freq_hz >= 400e6 and "PFAL truth table failed" in str(err):
            pfal_j = None
            print(f"  [note] PFAL reached RC speed cutoff at {freq_hz/1e6:.0f} MHz; omitting pfalJ.")
        else:
            raise
    two_lal_j, _ = run_2lal(freq_hz, pdk_root, waveform_csv_str)
    return BenchmarkPoint(freqHz=freq_hz, cmosJ=cmos_j, pfalJ=pfal_j, twoLalJ=two_lal_j)


def _load_numeric_table(csv_path: Path, min_cols: int = 5):
    import numpy as np

    rows: list[list[float]] = []
    for line in csv_path.read_text().splitlines():
        parts = line.strip().split()
        if len(parts) >= min_cols:
            try:
                rows.append([float(x) for x in parts[:min_cols]])
            except ValueError:
                continue
    return np.array(rows, dtype=float)


def generate_plots(
    points: list[BenchmarkPoint], output_dir: Path, waveform_csv: Optional[Path]
) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    freqs_mhz = [p.freqHz / 1e6 for p in points]
    cmos_fj = [p.cmosJ * 1e15 for p in points]
    pfal_pairs = [(p.freqHz / 1e6, p.pfalJ * 1e15) for p in points if p.pfalJ is not None]
    lal_fj = [p.twoLalJ * 1e15 for p in points]

    plt.style.use("dark_background")
    fig, ax = plt.subplots(figsize=(9.5, 5.8), facecolor="#0b0e14")
    ax.set_facecolor("#121722")

    ax.loglog(freqs_mhz, cmos_fj, "s--", label="Static CMOS", color="#f87171", lw=2.2, ms=6.5)
    if pfal_pairs:
        ax.loglog(
            [x for x, _ in pfal_pairs],
            [y for _, y in pfal_pairs],
            "^:",
            label="PFAL (semi-adiabatic)",
            color="#fbbf24",
            lw=2.2,
            ms=7,
        )
    ax.loglog(freqs_mhz, lal_fj, "o-", label="2LAL Reversible TG", color="#38bdf8", lw=2.5, ms=7)

    # Annotate key physical regimes without crowding data lines
    min_lal_pt = min(points, key=lambda p: p.twoLalJ)
    ax.annotate(
        f"Leakage U-min\n{min_lal_pt.twoLalJ*1e15:.2f} fJ ({min_lal_pt.cmosJ/min_lal_pt.twoLalJ:.0f}x)",
        xy=(min_lal_pt.freqHz / 1e6, min_lal_pt.twoLalJ * 1e15),
        xytext=(min_lal_pt.freqHz / 1e6 * 1.45, min_lal_pt.twoLalJ * 1e15 * 0.48),
        arrowprops={"arrowstyle": "->", "color": "#38bdf8", "lw": 1.1},
        fontsize=9,
        color="#bae6fd",
    )

    if len(pfal_pairs) < len(points) and pfal_pairs:
        last_pfal_x, last_pfal_y = pfal_pairs[-1]
        ax.annotate(
            f"PFAL RC cutoff\n(> {last_pfal_x:.0f} MHz)",
            xy=(last_pfal_x, last_pfal_y),
            xytext=(last_pfal_x * 0.25, last_pfal_y * 1.95),
            arrowprops={"arrowstyle": "->", "color": "#fbbf24", "lw": 1.1},
            fontsize=9,
            ha="center",
            color="#fde68a",
        )

    crossover_pts = [p for p in points if p.twoLalJ > p.cmosJ]
    if crossover_pts:
        xover = crossover_pts[0]
        ax.annotate(
            f"2LAL > CMOS\n({xover.twoLalJ*1e15:.1f} vs {xover.cmosJ*1e15:.1f} fJ)",
            xy=(xover.freqHz / 1e6, xover.twoLalJ * 1e15),
            xytext=(xover.freqHz / 1e6 * 0.92, xover.twoLalJ * 1e15 * 2.15),
            arrowprops={"arrowstyle": "->", "color": "#f87171", "lw": 1.1},
            fontsize=9,
            ha="right",
            color="#fecaca",
        )

    ax.set_xlabel("Frequency (MHz)", fontsize=11.5, color="#e6edf7")
    ax.set_ylabel("Measured Energy per Operation (fJ)", fontsize=11.5, color="#e6edf7")
    ax.set_title(
        "SkyWater SKY130 Half Adder: Energy vs Frequency (C_L = 20 fF, Vdd = 1.8 V, tt @ 27°C)",
        fontsize=12.5,
        color="#e6edf7",
        pad=12,
    )
    ax.set_xlim(0.7, 750)
    ax.set_ylim(min(lal_fj) * 0.28, max(max(cmos_fj), max(lal_fj)) * 3.8)
    ax.legend(fontsize=10.5, facecolor="#181f2e", edgecolor="#273248", loc="lower right")
    ax.grid(True, which="both", color="#273248", alpha=0.6, linestyle="--")

    plt.tight_layout()
    plt.savefig(output_dir / "sky130_energy_vs_freq.png", dpi=160, facecolor="#0b0e14")
    plt.close(fig)

    if waveform_csv is not None and waveform_csv.exists():
        data = _load_numeric_table(waveform_csv, min_cols=5)
        if data.ndim == 2 and data.shape[0] > 0 and data.shape[1] >= 5:
            t_ns = data[:, 0] * 1e9
            v_phi0 = data[:, 1]
            v_sum = data[:, 2]
            v_carry = data[:, 3]
            i_draw_ua = -data[:, 4] * 1e6  # Positive = draw from tank; negative = LC recovery

            fig2, (ax1, ax2) = plt.subplots(
                2,
                1,
                figsize=(10, 6.8),
                sharex=True,
                gridspec_kw={"height_ratios": [1.1, 1.0]},
                facecolor="#0b0e14",
            )
            for a in (ax1, ax2):
                a.set_facecolor("#121722")
                a.grid(True, color="#273248", alpha=0.55, linestyle="--")

            ax1.plot(t_ns, v_phi0, label="Power-clock φ0", color="#fbbf24", lw=1.8, alpha=0.85)
            ax1.plot(t_ns, v_sum, label="V(sum)", color="#38bdf8", lw=2.0)
            ax1.plot(t_ns, v_carry, label="V(carry)", color="#c084fc", lw=2.0)
            for idx, vec_label in enumerate(["00", "01", "10", "11"]):
                ax1.text(
                    137.5 + idx * 100.0,
                    1.89,
                    f"AB={vec_label}",
                    ha="center",
                    va="bottom",
                    fontsize=8.5,
                    color="#94a3b8",
                )
            ax1.set_ylabel("Voltage (V)", fontsize=11, color="#e6edf7")
            ax1.set_title(
                "Sky130 2LAL Reversible Half Adder @ 10 MHz (Vectors 00, 01, 10, 11)",
                fontsize=12.5,
                color="#e6edf7",
            )
            ax1.set_ylim(-0.12, 2.38)
            ax1.legend(
                fontsize=9.5, facecolor="#181f2e", edgecolor="#273248", loc="upper left", ncol=3
            )
            ax1.set_xlim(100, 500)

            ax2.fill_between(
                t_ns, 0, i_draw_ua, where=(i_draw_ua >= 0), alpha=0.35, color="#38bdf8",
                label="EVAL charge draw (I > 0)",
            )
            ax2.fill_between(
                t_ns, 0, i_draw_ua, where=(i_draw_ua < 0), alpha=0.38, color="#34d399",
                label="RECOVER charge return to tank (I < 0)",
            )
            ax2.plot(t_ns, i_draw_ua, color="#e6edf7", lw=1.1)
            ax2.axhline(0, color="#66758f", lw=1.0, linestyle="--")
            ax2.set_xlabel("Time (ns)", fontsize=11, color="#e6edf7")
            ax2.set_ylabel("Clock Supply Current (µA, zoomed)", fontsize=11, color="#e6edf7")
            ax2.set_ylim(-14, 18)
            ax2.legend(
                fontsize=9.5, facecolor="#181f2e", edgecolor="#273248", loc="upper left", ncol=2
            )
            ax2.set_xlim(100, 500)

            plt.tight_layout()
            plt.savefig(output_dir / "sky130_waveforms_10mhz.png", dpi=160, facecolor="#0b0e14")
            plt.close(fig2)


def main() -> None:
    print("=" * 72)
    print("SkyWater SKY130 Half Adder SPICE Benchmark: CMOS vs PFAL vs 2LAL")
    print("=" * 72)
    print(f"PDK     : {get_pdk_root()}")
    print(f"ngspice : {find_ngspice()}")

    root_dir = Path(__file__).resolve().parent
    output_dir = root_dir / "results"
    output_dir.mkdir(parents=True, exist_ok=True)
    data_dir = root_dir.parent / "src" / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    waveform_csv = output_dir / "waveform_10mhz.csv"
    if waveform_csv.exists():
        waveform_csv.unlink()

    points: list[BenchmarkPoint] = []
    with ProcessPoolExecutor(max_workers=4) as pool:
        futures = {
            pool.submit(
                run_single_freq,
                freq,
                str(waveform_csv) if abs(freq - 10e6) < 1e3 else None,
            ): freq
            for freq in FREQS
        }
        for fut in as_completed(futures):
            pts = fut.result()
            points.append(pts)
            pfal_str = f"{pts.pfalJ*1e15:7.2f} fJ" if pts.pfalJ is not None else "RC cutoff"
            print(
                f"  {pts.freqHz/1e6:>5.0f} MHz | CMOS={pts.cmosJ*1e15:7.2f} fJ | "
                f"PFAL={pfal_str:>10} | 2LAL={pts.twoLalJ*1e15:7.2f} fJ "
                f"({pts.cmosJ/pts.twoLalJ:5.1f}x)"
            )

    points.sort(key=lambda p: p.freqHz)

    dataset = {
        "source": "ngspice-44.2 + SkyWater SKY130 (sky130_fd_pr tt @ 27C)",
        "pdk": "sky130A",
        "nodeName": "Sky130 130nm Half Adder (C_L=20fF)",
        "vdd": 1.8,
        "loadCapF": 2e-14,
        "circuit": "HalfAdder (Sum + Carry)",
        "points": [
            {k: v for k, v in asdict(p).items() if v is not None}
            for p in points
        ],
    }

    json_path = data_dir / "sky130_half_adder.json"
    json_path.write_text(json.dumps(dataset, indent=2) + "\n")

    generate_plots(points, output_dir, waveform_csv)
    if waveform_csv.exists():
        waveform_csv.unlink()

    print("\nSummary (sorted):")
    print("-" * 78)
    print(f"{'Freq (MHz)':>10} | {'CMOS (fJ)':>11} | {'PFAL (fJ)':>11} | {'2LAL (fJ)':>11} | {'CMOS/2LAL':>10}")
    print("-" * 78)
    for p in points:
        pfal_col = f"{p.pfalJ*1e15:11.2f}" if p.pfalJ is not None else f"{'RC cutoff':>11}"
        print(
            f"{p.freqHz/1e6:>10.0f} | {p.cmosJ*1e15:>11.2f} | {pfal_col} | "
            f"{p.twoLalJ*1e15:>11.2f} | {p.cmosJ/p.twoLalJ:>9.1f}x"
        )
    print("-" * 78)
    print(f"Saved: {json_path}")


if __name__ == "__main__":
    main()
