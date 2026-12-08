"""SPICE netlist generators for SkyWater SKY130 Half Adder benchmark."""

import os
from pathlib import Path


def get_pdk_root() -> str:
    """Resolve the installed Sky130 PDK root directory."""
    pdk_root = os.environ.get("SKY130_PDK_ROOT")
    if pdk_root:
        return pdk_root
    return str(Path.home() / ".volare" / "sky130A")


def sky130_header(pdk_root: str | None = None) -> str:
    """Standard Sky130 ngspice tt-corner transistor header (4x faster than full sky130.lib.spice)."""
    if pdk_root is None:
        pdk_root = get_pdk_root()
    return f""".param mc_mm_switch=0
.param mc_pr_switch=0
.include "{pdk_root}/libs.tech/ngspice/parameters/lod.spice"
.include "{pdk_root}/libs.tech/ngspice/parameters/invariant.spice"
.include "{pdk_root}/libs.tech/ngspice/parameters/typical.spice"
.include "{pdk_root}/libs.ref/sky130_fd_pr/spice/sky130_fd_pr__nfet_01v8__tt.pm3.spice"
.include "{pdk_root}/libs.ref/sky130_fd_pr/spice/sky130_fd_pr__pfet_01v8__tt.corner.spice"
.option SCALE=1e-6
"""


def _pwl_voltage(name: str, nodes: str, pairs: list[tuple[float, float]]) -> str:
    pwl_str = " ".join(f"{t:.6e} {v:.4f}" for t, v in pairs)
    return f"V{name} {nodes} PWL({pwl_str})"


def _make_trapezoid_clock_pwl(T: float) -> str:
    pairs: list[tuple[float, float]] = []
    for k in range(5):
        base = k * T
        pairs.extend(
            [
                (base, 0.0),
                (base + 0.25 * T, 1.8),
                (base + 0.50 * T, 1.8),
                (base + 0.75 * T, 0.0),
                (base + 1.00 * T, 0.0),
            ]
        )
    return _pwl_voltage("phi0", "phi0 0", pairs)


def _make_dry_switch_pwl(
    name: str, values: list[int], T: float, tr: float, *, invert: bool = False
) -> str:
    """Inputs held across EVAL+HOLD+RECOVER and switched strictly during WAIT (0V).

    `values` has length 6: [warmup(0), v1(00), v2(01), v3(10), v4(11), tail(00)]
    so t=T and t=5T share identical boundary state (`v1`).
    """
    v_high, v_low = (0.0, 1.8) if invert else (1.8, 0.0)
    pairs: list[tuple[float, float]] = [(0.0, v_high if values[0] else v_low)]
    for k in range(1, len(values)):
        t_switch = k * T - 0.125 * T
        old_v = v_high if values[k - 1] else v_low
        new_v = v_high if values[k] else v_low
        pairs.append((t_switch, old_v))
        pairs.append((t_switch + tr, new_v))
    pairs.append((5.0 * T, v_high if values[-1] else v_low))
    return _pwl_voltage(name, f"{name} 0", pairs)


def _make_phi3_pipelined_pwl(
    name: str, values: list[int], T: float, *, invert: bool = False
) -> str:
    """4-phase pipelined dual-rail inputs arriving on phase phi3 (90 deg ahead of phi0).

    For cycle k, if bit==1, input ramps 0->1.8V during [kT-0.25T, kT], holds 1.8V during
    phi0 EVAL [kT, kT+0.25T], and recovers 1.8V->0 during phi0 HOLD [kT+0.25T, kT+0.50T].
    `values` has length 6 so t=T and t=5T share identical boundary state.
    """
    raw_pairs: list[tuple[float, float]] = []
    bit0 = (values[0] ^ 1) if invert else values[0]
    raw_pairs.append((0.0, 1.8 if bit0 else 0.0))
    if bit0:
        raw_pairs.extend([(0.25 * T, 1.8), (0.50 * T, 0.0)])

    for k in range(1, len(values)):
        bit = (values[k] ^ 1) if invert else values[k]
        if bit:
            raw_pairs.extend(
                [
                    (k * T - 0.25 * T, 0.0),
                    (k * T, 1.8),
                    (k * T + 0.25 * T, 1.8),
                    (k * T + 0.50 * T, 0.0),
                ]
            )
    raw_pairs.append((5.5 * T, 0.0))

    cleaned: list[tuple[float, float]] = []
    for t, v in raw_pairs:
        t_clamped = max(0.0, min(5.0 * T, t))
        if not cleaned:
            cleaned.append((t_clamped, v))
        elif abs(t_clamped - cleaned[-1][0]) < 1e-18:
            cleaned[-1] = (t_clamped, v)
        elif t_clamped > cleaned[-1][0]:
            cleaned.append((t_clamped, v))
    if cleaned[-1][0] < 5.0 * T:
        cleaned.append((5.0 * T, cleaned[-1][1]))
    return _pwl_voltage(name, f"{name} 0", cleaned)


def _cmos_inverter(name: str, inp: str, out: str, vdd: str = "vdd") -> str:
    return (
        f"X{name}_p {out} {inp} {vdd} {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_n {out} {inp} 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
    )


def _cmos_nand2(name: str, a: str, b: str, out: str, vdd: str = "vdd") -> str:
    return (
        f"X{name}_p1 {out} {a} {vdd} {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_p2 {out} {b} {vdd} {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_n1 {out} {a} int_{name}_n 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
        f"X{name}_n2 int_{name}_n {b} 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
    )


def _cmos_xnor2(
    name: str, a: str, b: str, an: str, bn: str, out: str, vdd: str = "vdd"
) -> str:
    return (
        f"X{name}_p1 {out} {a} int_{name}_p1 {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_p2 int_{name}_p1 {b} {vdd} {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_p3 {out} {an} int_{name}_p2 {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_p4 int_{name}_p2 {bn} {vdd} {vdd} sky130_fd_pr__pfet_01v8 l=0.15 w=1.68\n"
        f"X{name}_n1 {out} {an} int_{name}_n1 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
        f"X{name}_n2 int_{name}_n1 {b} 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
        f"X{name}_n3 {out} {a} int_{name}_n2 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
        f"X{name}_n4 int_{name}_n2 {bn} 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84\n"
    )


def build_cmos_half_adder_netlist(freq_hz: float, pdk_root: str | None = None) -> str:
    """Build Static CMOS Half Adder netlist over periodic loop 11 -> [00, 01, 10, 11] -> 00."""
    T = 1.0 / freq_hz
    tr = min(0.05 * T, 50e-12)
    tstep = T / 400.0
    tstop = 5.0 * T

    a_vals = [1, 0, 0, 1, 1, 0]
    b_vals = [1, 0, 1, 0, 1, 0]

    return f"""* Sky130 Static CMOS Half Adder @ {freq_hz:.0f} Hz
{sky130_header(pdk_root)}

Vvdd vdd 0 1.8
{_make_dry_switch_pwl("A", a_vals, T, tr)}
{_make_dry_switch_pwl("B", b_vals, T, tr)}

{_cmos_inverter("inv_a", "A", "A_b")}
{_cmos_inverter("inv_b", "B", "B_b")}
{_cmos_xnor2("xnor_sum", "A", "B", "A_b", "B_b", "sum_b")}
{_cmos_inverter("inv_sum", "sum_b", "sum")}
{_cmos_nand2("nand_carry", "A", "B", "carry_b")}
{_cmos_inverter("inv_carry", "carry_b", "carry")}

Cl_sum sum 0 20f
Cl_carry carry 0 20f

.tran {tstep:.6e} {tstop:.6e}

.meas tran v_sum_00 FIND v(sum) AT={(1.375 * T):.6e}
.meas tran v_sum_01 FIND v(sum) AT={(2.375 * T):.6e}
.meas tran v_sum_10 FIND v(sum) AT={(3.375 * T):.6e}
.meas tran v_sum_11 FIND v(sum) AT={(4.375 * T):.6e}
.meas tran v_carry_00 FIND v(carry) AT={(1.375 * T):.6e}
.meas tran v_carry_01 FIND v(carry) AT={(2.375 * T):.6e}
.meas tran v_carry_10 FIND v(carry) AT={(3.375 * T):.6e}
.meas tran v_carry_11 FIND v(carry) AT={(4.375 * T):.6e}
.meas tran e_total INTEG par('-v(vdd)*i(Vvdd)') FROM={T:.6e} TO={5.0 * T:.6e}

.control
run
quit
.endc
.end
"""


def build_pfal_half_adder_netlist(freq_hz: float, pdk_root: str | None = None) -> str:
    """Build Positive Feedback Adiabatic Logic (PFAL) 4-phase pipelined Half Adder netlist.

    Inputs follow upstream phi3 timing (evaluating during phi0 EVAL, returning to 0 during
    phi0 HOLD), exposing PFAL's intrinsic Vth threshold recovery floor.
    """
    T = 1.0 / freq_hz
    tstep = T / 400.0
    tstop = 5.0 * T

    a_vals = [1, 0, 0, 1, 1, 0]
    b_vals = [1, 0, 1, 0, 1, 0]

    return f"""* Sky130 PFAL Half Adder (4-phase phi3->phi0 pipelined) @ {freq_hz:.0f} Hz
{sky130_header(pdk_root)}

Vvdd_well vdd_well 0 1.8
{_make_trapezoid_clock_pwl(T)}

{_make_phi3_pipelined_pwl("A", a_vals, T)}
{_make_phi3_pipelined_pwl("A_b", a_vals, T, invert=True)}
{_make_phi3_pipelined_pwl("B", b_vals, T)}
{_make_phi3_pipelined_pwl("B_b", b_vals, T, invert=True)}

* PFAL Sum (dual-rail latch + parallel NMOS pull-up F-trees from phi0)
Xp_sum1 sum sum_b phi0 vdd_well sky130_fd_pr__pfet_01v8 l=0.15 w=1.68
Xp_sum2 sum_b sum phi0 vdd_well sky130_fd_pr__pfet_01v8 l=0.15 w=1.68
Xn_sum1 sum sum_b 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84
Xn_sum2 sum_b sum 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84

Xnf_s1a phi0 A n_s1 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_s1b n_s1 B_b sum 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_s2a phi0 A_b n_s2 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_s2b n_s2 B sum 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68

Xnf_sb1a phi0 A n_sb1 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_sb1b n_sb1 B sum_b 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_sb2a phi0 A_b n_sb2 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_sb2b n_sb2 B_b sum_b 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68

* PFAL Carry (dual-rail latch + parallel NMOS pull-up F-trees from phi0)
Xp_carry1 carry carry_b phi0 vdd_well sky130_fd_pr__pfet_01v8 l=0.15 w=1.68
Xp_carry2 carry_b carry phi0 vdd_well sky130_fd_pr__pfet_01v8 l=0.15 w=1.68
Xn_carry1 carry carry_b 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84
Xn_carry2 carry_b carry 0 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84

Xnf_c1a phi0 A n_c1 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_c1b n_c1 B carry 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_cb1 phi0 A_b carry_b 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68
Xnf_cb2 phi0 B_b carry_b 0 sky130_fd_pr__nfet_01v8 l=0.15 w=1.68

Cl_sum sum 0 20f
Cl_sumb sum_b 0 20f
Cl_carry carry 0 20f
Cl_carryb carry_b 0 20f

.tran {tstep:.6e} {tstop:.6e}

.meas tran v_sum_00 FIND v(sum) AT={(1.375 * T):.6e}
.meas tran v_sum_01 FIND v(sum) AT={(2.375 * T):.6e}
.meas tran v_sum_10 FIND v(sum) AT={(3.375 * T):.6e}
.meas tran v_sum_11 FIND v(sum) AT={(4.375 * T):.6e}
.meas tran v_sumb_00 FIND v(sum_b) AT={(1.375 * T):.6e}
.meas tran v_sumb_01 FIND v(sum_b) AT={(2.375 * T):.6e}
.meas tran v_sumb_10 FIND v(sum_b) AT={(3.375 * T):.6e}
.meas tran v_sumb_11 FIND v(sum_b) AT={(4.375 * T):.6e}
.meas tran v_carry_00 FIND v(carry) AT={(1.375 * T):.6e}
.meas tran v_carry_01 FIND v(carry) AT={(2.375 * T):.6e}
.meas tran v_carry_10 FIND v(carry) AT={(3.375 * T):.6e}
.meas tran v_carry_11 FIND v(carry) AT={(4.375 * T):.6e}
.meas tran v_carryb_00 FIND v(carry_b) AT={(1.375 * T):.6e}
.meas tran v_carryb_01 FIND v(carry_b) AT={(2.375 * T):.6e}
.meas tran v_carryb_10 FIND v(carry_b) AT={(3.375 * T):.6e}
.meas tran v_carryb_11 FIND v(carry_b) AT={(4.375 * T):.6e}
.meas tran e_phi0 INTEG par('-v(phi0)*i(Vphi0)') FROM={T:.6e} TO={5.0 * T:.6e}
.meas tran e_well INTEG par('-v(vdd_well)*i(Vvdd_well)') FROM={T:.6e} TO={5.0 * T:.6e}
.meas tran i_min MIN par('-i(Vphi0)') FROM={T:.6e} TO={5.0 * T:.6e}

.control
run
quit
.endc
.end
"""


def build_2lal_half_adder_netlist(
    freq_hz: float,
    pdk_root: str | None = None,
    dump_waveform_csv: str | None = None,
) -> str:
    """Build 2LAL Reversible Complementary Transmission-Gate Half Adder netlist.

    Reversible control retention keeps TG controls stable across EVAL+HOLD+RECOVER,
    allowing full rail-to-rail charge recovery down to 0V without a Vth floor.
    """
    T = 1.0 / freq_hz
    tr = min(0.05 * T, 50e-12)
    tstep = T / 400.0
    tstop = 5.0 * T

    a_vals = [1, 0, 0, 1, 1, 0]
    b_vals = [1, 0, 1, 0, 1, 0]

    if dump_waveform_csv:
        control_section = f""".control
set wr_singlescale
run
wrdata {dump_waveform_csv} v(phi0) v(sum) v(carry) i(Vphi0)
quit
.endc"""
    else:
        control_section = """.control
run
quit
.endc"""

    return f"""* Sky130 2LAL Transmission-Gate Half Adder @ {freq_hz:.0f} Hz
{sky130_header(pdk_root)}

Vvdd_well vdd_well 0 1.8
{_make_trapezoid_clock_pwl(T)}

{_make_dry_switch_pwl("A", a_vals, T, tr)}
{_make_dry_switch_pwl("A_b", a_vals, T, tr, invert=True)}
{_make_dry_switch_pwl("B", b_vals, T, tr)}
{_make_dry_switch_pwl("B_b", b_vals, T, tr, invert=True)}

.subckt tg in out ctrl ctrl_b vdd_well
Xn_tg out ctrl in 0 sky130_fd_pr__nfet_01v8 l=0.15 w=0.84
Xp_tg out ctrl_b in vdd_well sky130_fd_pr__pfet_01v8 l=0.15 w=1.68
.ends tg

* Sum = 1 (phi0 -> sum): (A & B_b) | (A_b & B)
Xtg_s1a phi0 s1_m A A_b vdd_well tg
Xtg_s1b s1_m sum B_b B vdd_well tg
Xtg_s2a phi0 s2_m A_b A vdd_well tg
Xtg_s2b s2_m sum B B_b vdd_well tg

* Sum = 0 (0 -> sum): (A & B) | (A_b & B_b)
Xtg_s3a 0 s3_m A A_b vdd_well tg
Xtg_s3b s3_m sum B B_b vdd_well tg
Xtg_s4a 0 s4_m A_b A vdd_well tg
Xtg_s4b s4_m sum B_b B vdd_well tg

* Sum_b = 1 (phi0 -> sum_b): (A & B) | (A_b & B_b)
Xtg_sb1a phi0 sb1_m A A_b vdd_well tg
Xtg_sb1b sb1_m sum_b B B_b vdd_well tg
Xtg_sb2a phi0 sb2_m A_b A vdd_well tg
Xtg_sb2b sb2_m sum_b B_b B vdd_well tg

* Sum_b = 0 (0 -> sum_b): (A & B_b) | (A_b & B)
Xtg_sb3a 0 sb3_m A A_b vdd_well tg
Xtg_sb3b sb3_m sum_b B_b B vdd_well tg
Xtg_sb4a 0 sb4_m A_b A vdd_well tg
Xtg_sb4b sb4_m sum_b B B_b vdd_well tg

* Carry = 1 (phi0 -> carry): A & B
Xtg_c1a phi0 c1_m A A_b vdd_well tg
Xtg_c1b c1_m carry B B_b vdd_well tg

* Carry = 0 (0 -> carry): A_b | (A & B_b)
Xtg_c0a 0 carry A_b A vdd_well tg
Xtg_c0b 0 c0_m A A_b vdd_well tg
Xtg_c0c c0_m carry B_b B vdd_well tg

* Carry_b = 1 (phi0 -> carry_b): A_b | (A & B_b)
Xtg_cb1a phi0 carry_b A_b A vdd_well tg
Xtg_cb1b phi0 cb1_m A A_b vdd_well tg
Xtg_cb1c cb1_m carry_b B_b B vdd_well tg

* Carry_b = 0 (0 -> carry_b): A & B
Xtg_cb0a 0 cb0_m A A_b vdd_well tg
Xtg_cb0b cb0_m carry_b B B_b vdd_well tg

Cl_sum sum 0 20f
Cl_sumb sum_b 0 20f
Cl_carry carry 0 20f
Cl_carryb carry_b 0 20f

.tran {tstep:.6e} {tstop:.6e}

.meas tran v_sum_00 FIND v(sum) AT={(1.375 * T):.6e}
.meas tran v_sum_01 FIND v(sum) AT={(2.375 * T):.6e}
.meas tran v_sum_10 FIND v(sum) AT={(3.375 * T):.6e}
.meas tran v_sum_11 FIND v(sum) AT={(4.375 * T):.6e}
.meas tran v_sumb_00 FIND v(sum_b) AT={(1.375 * T):.6e}
.meas tran v_sumb_01 FIND v(sum_b) AT={(2.375 * T):.6e}
.meas tran v_sumb_10 FIND v(sum_b) AT={(3.375 * T):.6e}
.meas tran v_sumb_11 FIND v(sum_b) AT={(4.375 * T):.6e}
.meas tran v_carry_00 FIND v(carry) AT={(1.375 * T):.6e}
.meas tran v_carry_01 FIND v(carry) AT={(2.375 * T):.6e}
.meas tran v_carry_10 FIND v(carry) AT={(3.375 * T):.6e}
.meas tran v_carry_11 FIND v(carry) AT={(4.375 * T):.6e}
.meas tran v_carryb_00 FIND v(carry_b) AT={(1.375 * T):.6e}
.meas tran v_carryb_01 FIND v(carry_b) AT={(2.375 * T):.6e}
.meas tran v_carryb_10 FIND v(carry_b) AT={(3.375 * T):.6e}
.meas tran v_carryb_11 FIND v(carry_b) AT={(4.375 * T):.6e}
.meas tran e_phi0 INTEG par('-v(phi0)*i(Vphi0)') FROM={T:.6e} TO={5.0 * T:.6e}
.meas tran e_well INTEG par('-v(vdd_well)*i(Vvdd_well)') FROM={T:.6e} TO={5.0 * T:.6e}
.meas tran i_min MIN par('-i(Vphi0)') FROM={T:.6e} TO={5.0 * T:.6e}

{control_section}
.end
"""
