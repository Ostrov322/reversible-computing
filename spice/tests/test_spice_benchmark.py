"""Pytest suite for Sky130 Half Adder SPICE benchmark."""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))

import pytest
from benchmark import find_ngspice, parse_measurements, verify_cmos_truth, verify_pfal_truth, verify_2lal_truth
from netlists import (
    build_cmos_half_adder_netlist,
    build_pfal_half_adder_netlist,
    build_2lal_half_adder_netlist,
    get_pdk_root,
)

NGSPICE = find_ngspice()


def run_ngspice_netlist(netlist: str) -> dict[str, float]:
    """Run ngspice and return parsed measurements."""
    import tempfile
    import subprocess
    import re
    from pathlib import Path

    with tempfile.TemporaryDirectory() as tmpdir:
        workdir = Path(tmpdir)
        netlist_path = workdir / "circuit.cir"
        netlist_path.write_text(netlist)

        spiceinit_src = Path.home() / ".spiceinit"
        if spiceinit_src.exists():
            import shutil
            shutil.copy2(spiceinit_src, workdir / ".spiceinit")

        result = subprocess.run(
            [NGSPICE, "-b", "circuit.cir"],
            cwd=workdir,
            capture_output=True,
            text=True,
            timeout=120,
        )
        if result.returncode != 0:
            raise RuntimeError(f"ngspice failed:\n{result.stderr}\n{result.stdout}")

        stdout = result.stdout

    # Parse measurements - ngspice format: "name = value from=... to=..." or "name = value"
    measurements = {}
    pattern = re.compile(r"^\s*(\w+)\s*=\s*([+-]?\d+\.?\d*(?:[eE][+-]?\d+)?)(?:\s|$)")
    for line in stdout.splitlines():
        m = pattern.match(line)
        if m:
            name = m.group(1)
            try:
                value = float(m.group(2))
                measurements[name] = value
            except ValueError:
                pass
    return measurements


# Truth table: vectors 00, 01, 10, 11 -> Sum=A^B, Carry=A&B
TRUTH_SUM = [0, 1, 1, 0]
TRUTH_CARRY = [0, 0, 0, 1]


def verify_cmos(meas: dict[str, float]) -> bool:
    v_sum = [meas.get(f"v_sum_{s}", 0) for s in ["00", "01", "10", "11"]]
    v_carry = [meas.get(f"v_carry_{c}", 0) for c in ["00", "01", "10", "11"]]
    for i, (exp_s, exp_c) in enumerate(zip(TRUTH_SUM, TRUTH_CARRY)):
        if exp_s == 1:
            if v_sum[i] < 1.2:
                return False
        else:
            if v_sum[i] > 0.5:
                return False
        if exp_c == 1:
            if v_carry[i] < 1.2:
                return False
        else:
            if v_carry[i] > 0.5:
                return False
    return True


def verify_pfal(meas: dict[str, float]) -> bool:
    v_sum = [meas.get(f"v_sum_{s}", 0) for s in ["00", "01", "10", "11"]]
    v_sumb = [meas.get(f"v_sumb_{s}", 0) for s in ["00", "01", "10", "11"]]
    v_carry = [meas.get(f"v_carry_{c}", 0) for c in ["00", "01", "10", "11"]]
    v_carryb = [meas.get(f"v_carryb_{c}", 0) for c in ["00", "01", "10", "11"]]
    for i, (exp_s, exp_c) in enumerate(zip(TRUTH_SUM, TRUTH_CARRY)):
        if exp_s == 1:
            if v_sum[i] < 1.2 or v_sumb[i] > 0.5:
                return False
        else:
            if v_sum[i] > 0.5 or v_sumb[i] < 1.2:
                return False
        if exp_c == 1:
            if v_carry[i] < 1.2 or v_carryb[i] > 0.5:
                return False
        else:
            if v_carry[i] > 0.5 or v_carryb[i] < 1.2:
                return False
    return True


def verify_2lal(meas: dict[str, float]) -> bool:
    v_sum = [meas.get(f"v_sum_{s}", 0) for s in ["00", "01", "10", "11"]]
    v_sumb = [meas.get(f"v_sumb_{s}", 0) for s in ["00", "01", "10", "11"]]
    v_carry = [meas.get(f"v_carry_{c}", 0) for c in ["00", "01", "10", "11"]]
    v_carryb = [meas.get(f"v_carryb_{c}", 0) for c in ["00", "01", "10", "11"]]
    for i, (exp_s, exp_c) in enumerate(zip(TRUTH_SUM, TRUTH_CARRY)):
        if exp_s == 1:
            if v_sum[i] < 1.5 or v_sumb[i] > 0.25:
                return False
        else:
            if v_sum[i] > 0.25 or v_sumb[i] < 1.5:
                return False
        if exp_c == 1:
            if v_carry[i] < 1.5 or v_carryb[i] > 0.25:
                return False
        else:
            if v_carry[i] > 0.25 or v_carryb[i] < 1.5:
                return False
    return True


@pytest.mark.parametrize("freq_hz", [2e6, 20e6])
def test_cmos_half_adder(freq_hz):
    """Test CMOS half adder truth table and positive energy."""
    netlist = build_cmos_half_adder_netlist(freq_hz, get_pdk_root())
    meas = run_ngspice_netlist(netlist)

    assert verify_cmos(meas), f"CMOS truth table failed at {freq_hz} Hz: {meas}"

    e_total = meas.get("e_total", 0.0)
    assert e_total > 0, f"CMOS energy <= 0 at {freq_hz} Hz: {e_total}"


@pytest.mark.parametrize("freq_hz", [2e6, 20e6])
def test_pfal_half_adder(freq_hz):
    """Test PFAL half adder truth table, positive energy, and charge recovery."""
    netlist = build_pfal_half_adder_netlist(freq_hz, get_pdk_root())
    meas = run_ngspice_netlist(netlist)

    assert verify_pfal(meas), f"PFAL truth table failed at {freq_hz} Hz: {meas}"

    e_phi0 = meas.get("e_phi0", 0.0)
    e_well = meas.get("e_well", 0.0)
    e_total = e_phi0 + e_well
    assert e_total > 0, f"PFAL energy <= 0 at {freq_hz} Hz: {e_total}"

    i_min = meas.get("i_min", 0.0)
    assert i_min < 0, f"PFAL i_min not negative (no charge recovery) at {freq_hz} Hz: {i_min}"


@pytest.mark.parametrize("freq_hz", [2e6, 20e6])
def test_2lal_half_adder(freq_hz):
    """Test 2LAL half adder truth table, positive energy, and charge recovery."""
    netlist = build_2lal_half_adder_netlist(freq_hz, get_pdk_root())
    meas = run_ngspice_netlist(netlist)

    assert verify_2lal(meas), f"2LAL truth table failed at {freq_hz} Hz: {meas}"

    e_phi0 = meas.get("e_phi0", 0.0)
    e_well = meas.get("e_well", 0.0)
    e_total = e_phi0 + e_well
    assert e_total > 0, f"2LAL energy <= 0 at {freq_hz} Hz: {e_total}"

    i_min = meas.get("i_min", 0.0)
    assert i_min < 0, f"2LAL i_min not negative (no charge recovery) at {freq_hz} Hz: {i_min}"


def test_energy_ordering_low_freq():
    """Verify 2LAL < PFAL < CMOS at 2 MHz."""
    pdk_root = get_pdk_root()

    cmos_netlist = build_cmos_half_adder_netlist(2e6, pdk_root)
    cmos_meas = run_ngspice_netlist(cmos_netlist)
    cmos_e = cmos_meas.get("e_total", 0.0) / 4.0

    pfal_netlist = build_pfal_half_adder_netlist(2e6, pdk_root)
    pfal_meas = run_ngspice_netlist(pfal_netlist)
    pfal_e = (pfal_meas.get("e_phi0", 0.0) + pfal_meas.get("e_well", 0.0)) / 4.0

    lal_netlist = build_2lal_half_adder_netlist(2e6, pdk_root)
    lal_meas = run_ngspice_netlist(lal_netlist)
    lal_e = (lal_meas.get("e_phi0", 0.0) + lal_meas.get("e_well", 0.0)) / 4.0

    assert cmos_e > 0 and pfal_e > 0 and lal_e > 0, "All energies must be positive"
    assert lal_e < pfal_e < cmos_e, f"Energy ordering violated at 2 MHz: 2LAL={lal_e:.3e}, PFAL={pfal_e:.3e}, CMOS={cmos_e:.3e}"


def test_energy_ordering_10mhz():
    """Verify 2LAL < PFAL < CMOS at 10 MHz."""
    pdk_root = get_pdk_root()

    cmos_netlist = build_cmos_half_adder_netlist(10e6, pdk_root)
    cmos_meas = run_ngspice_netlist(cmos_netlist)
    cmos_e = cmos_meas.get("e_total", 0.0) / 4.0

    pfal_netlist = build_pfal_half_adder_netlist(10e6, pdk_root)
    pfal_meas = run_ngspice_netlist(pfal_netlist)
    pfal_e = (pfal_meas.get("e_phi0", 0.0) + pfal_meas.get("e_well", 0.0)) / 4.0

    lal_netlist = build_2lal_half_adder_netlist(10e6, pdk_root)
    lal_meas = run_ngspice_netlist(lal_netlist)
    lal_e = (lal_meas.get("e_phi0", 0.0) + lal_meas.get("e_well", 0.0)) / 4.0

    assert cmos_e > 0 and pfal_e > 0 and lal_e > 0, "All energies must be positive"
    assert lal_e < pfal_e < cmos_e, f"Energy ordering violated at 10 MHz: 2LAL={lal_e:.3e}, PFAL={pfal_e:.3e}, CMOS={cmos_e:.3e}"


def test_2lal_energy_increases_with_freq():
    """Verify 2LAL energy at 2 MHz < 2LAL energy at 20 MHz."""
    pdk_root = get_pdk_root()

    lal_netlist_2m = build_2lal_half_adder_netlist(2e6, pdk_root)
    lal_meas_2m = run_ngspice_netlist(lal_netlist_2m)
    lal_e_2m = (lal_meas_2m.get("e_phi0", 0.0) + lal_meas_2m.get("e_well", 0.0)) / 4.0

    lal_netlist_20m = build_2lal_half_adder_netlist(20e6, pdk_root)
    lal_meas_20m = run_ngspice_netlist(lal_netlist_20m)
    lal_e_20m = (lal_meas_20m.get("e_phi0", 0.0) + lal_meas_20m.get("e_well", 0.0)) / 4.0

    assert lal_e_2m > 0 and lal_e_20m > 0, "Energies must be positive"
    assert lal_e_2m < lal_e_20m, f"2LAL energy should increase with frequency: 2MHz={lal_e_2m:.3e}, 20MHz={lal_e_20m:.3e}"


def test_charge_recovery_pfal_2mhz():
    """Verify PFAL shows negative current (charge recovery) at 2 MHz."""
    netlist = build_pfal_half_adder_netlist(2e6, get_pdk_root())
    meas = run_ngspice_netlist(netlist)
    i_min = meas.get("i_min", 0.0)
    assert i_min < 0, f"PFAL i_min not negative at 2 MHz: {i_min}"


def test_charge_recovery_2lal_2mhz():
    """Verify 2LAL shows negative current (charge recovery) at 2 MHz."""
    netlist = build_2lal_half_adder_netlist(2e6, get_pdk_root())
    meas = run_ngspice_netlist(netlist)
    i_min = meas.get("i_min", 0.0)
    assert i_min < 0, f"2LAL i_min not negative at 2 MHz: {i_min}"