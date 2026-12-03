"""One-shot, outcome-blind US30 TOM feasibility gate. No MT5 or P/L runner.

The CLI opens the frozen capture read-only after an exclusive execution manifest.
Decoding JSON necessarily reads its bytes; decision logic initially accesses only
timestamps. A failed support gate never accesses prices. The historical capture's
unqueried currency cannot certify USD risk. Only separate, preregistered,
hash-bound current valuation proof can support conditional geometry; it cannot
backdate contract applicability. This is not a production backtest snapshot.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import ntpath
import os
import stat
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal, ROUND_FLOOR
from pathlib import Path


PROJECT = Path(__file__).resolve().parents[1]
PARENT_IDENTITY = "US30_TOM_INTRADAY_CALENDAR_20261020_E0_V1"
IDENTITY = "US30_TOM_INTRADAY_CALENDAR_20261021_E0_CAUSAL_V2"
CAPTURE_ID = "US30_MONTHLY_CALENDAR_H1_CAPTURE_20261020_V1"
CAPTURE_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\us30-monthly-calendar-h1-20261020")
OUTPUT_ROOT = PROJECT / "reports" / "us30-monthly-calendar-preflight-20261021-causal"
PREREG = PROJECT / "reports" / "us30-monthly-calendar-20261020-prereg.md"
PREREG_SHA = "9d8f93189b7dc84e337561f15e007213b63c81b24d88cf8e6021a69fcfa938c2"
CALENDAR_PATH = PROJECT / "scripts" / "us30-monthly-calendar-20261020.py"
CALENDAR_SHA = "531c069bbac924c58ecc61bc454fc93ed703dba1e07ea1b2923b599be12e42ab"
CALENDAR_TEST = PROJECT / "tests" / "test_us30_monthly_calendar_20261020.py"
CALENDAR_TEST_SHA = "5ff50cea6a83541f2426a35bfd19267c255e33c02be0c76badaa2dd5af50a1bd"
CALENDAR_SOURCE = PROJECT / "reports" / "us30-monthly-calendar-sources-20261020.json"
CALENDAR_SOURCE_SHA = "60c9e3599db20512a0a4b252cbf5b3bc599cf23e4f5ed8f2fc8f9992c2a788cc"
CAPTURE_SCRIPT = PROJECT / "scripts" / "capture-us30-monthly-calendar-h1-20261020.py"
CAPTURE_TEST = PROJECT / "tests" / "test_capture_us30_monthly_calendar_h1_20261020.py"
CAPTURE_SCRIPT_SHA = "e4900f3062bd9efbc1a4b950ce51decaf132a6906208663346bad35065f53ca8"
RECOVERY_ID = "US30_MONTHLY_CALENDAR_H1_RECOVERY_20261020_V1"
RECOVERY_ROOT = Path(str(CAPTURE_ROOT) + "-recovery")
RECOVERY_PREREG = PROJECT / "reports" / "us30-monthly-calendar-20261020-acquisition-recovery.md"
RECOVERY_PREREG_SHA = "d5a46df5b404d0405fd16429a5f61b910574aa1b402a969aa4164c761758036e"
RECOVERY_SCRIPT = PROJECT / "scripts" / "capture-us30-monthly-calendar-h1-recovery-20261020.py"
RECOVERY_TEST = PROJECT / "tests" / "test_capture_us30_monthly_calendar_h1_recovery_20261020.py"
RECOVERY_SCRIPT_SHA = "6db9713bd79a11f096880145c6b1cb5b9ec0e57a534bb74f0d45899b30cc8882"
RECOVERY_TEST_SHA = "732eab84333a46fc28bbced9df9f48607c750089c49334f6d558aafb971aac7d"
CAUSAL_ADDENDUM = PROJECT / "reports" / "us30-monthly-calendar-20261021-causal-cost-addendum.md"
CAUSAL_ADDENDUM_SHA = "86a89011e0ffcc545744fde6e5b578b2767580258e105e864327795ea25b3d60"
VALUATION_ID = "US30_CURRENT_CURRENCY_VALUATION_20261020_V1"
VALUATION_ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\us30-currency-valuation-20261020")
VALUATION_RECEIPT = VALUATION_ROOT / "receipt.json"
VALUATION_SCRIPT = PROJECT / "scripts" / "capture-us30-currency-valuation-20261020.py"
VALUATION_TEST = PROJECT / "tests" / "test_capture_us30_currency_valuation_20261020.py"
VALUATION_SCRIPT_SHA = "d2c1c4bdaba1a6c2f59a7e482499fb96c056da948dc0d97813f35b3d37307979"
VALUATION_TEST_SHA = "a1976161615813354ceb6ceea697abc0d7f2e75f22765653218c3d6b5c2acb7d"
VALUATION_PREREG = PROJECT / "reports" / "us30-currency-valuation-20261020-prereg.md"
VALUATION_PREREG_SHA = "32a4a43629780f858ee8e232548954485c5af42f1025cfb3c228aa7640ed054d"
VALUATION_ADJUDICATION = PROJECT / "reports" / "us30-current-cfdleverage-valuation-20261021-adjudication.md"
VALUATION_ADJUDICATION_SHA = "c9ab656d99a1b9d529040937c1aae42791cffd2b6eb64932d96a9d95f302bd4f"
ADJUDICATED_RECEIPT_SHA = "b68a64b71b61deb136a6c8128ff4d2aa585a3b1cc353a81099c2c391888998da"
FROZEN_RECOVERY_RECEIPT_SHA = "4dee59ab7a4304bf17f98f4729a1b9e36fe6f2b74cb6be874b79fb78f5a37b19"
FROZEN_RECOVERY_RAW_SHA = "77a123edadc98fc914f8bb0415cf41d5376aa6b99a02f1123d72f9c75af32db8"
VALUATION_REQUEST = {"symbol": "US30", "entry": 40000, "buyStop": 39900,
                     "sellStop": 40100, "stopDistance": 100,
                     "volumeSource": "current_symbol_info.volume_min"}
GATE_TEST = PROJECT / "tests" / "test_preflight_us30_monthly_calendar_20261020.py"
PAPER = r"C:\Program Files\MetaTrader 5 Paper\terminal64.exe"
START = 1514764800
CUTOFF = 1767225600
REQUESTED = {"startEpoch": START, "endInclusiveEpoch": CUTOFF - 1,
             "cutoffExclusiveEpoch": CUTOFF, "intervalSeconds": 3600}
PHASES = ("2018-2020", "2021-2023", "2024-2025")
MAX_RAW_BYTES = 33_292_288
MAX_METADATA_BYTES = 1_048_576
CAPTURE_SOURCES = {
    CAPTURE_ID: {"root": CAPTURE_ROOT, "preregistration": PREREG,
                 "preregistrationSha256": PREREG_SHA,
                 "scriptLabel": "captureScript", "testLabel": "captureTests"},
    RECOVERY_ID: {"root": RECOVERY_ROOT, "preregistration": RECOVERY_PREREG,
                  "preregistrationSha256": RECOVERY_PREREG_SHA,
                  "scriptLabel": "recoveryScript", "testLabel": "recoveryTests"},
}


class GateError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise GateError(code)


def epoch(value, *, allow_fractional=False):
    require(isinstance(value, str) and value.endswith("Z"), "UTC_TIMESTAMP_REQUIRED")
    parsed = datetime.fromisoformat(value[:-1] + "+00:00")
    require(allow_fractional or parsed.microsecond == 0, "INTEGER_UTC_TIMESTAMP_REQUIRED")
    return parsed.timestamp() if allow_fractional else int(parsed.timestamp())


def number(value, code="INVALID_NUMBER", *, positive=False, nonnegative=False):
    require(type(value) in (int, float, Decimal) and not isinstance(value, bool), code)
    try:
        result = Decimal(str(value))
        require(result.is_finite(), code)
    except Exception as error:
        if isinstance(error, GateError):
            raise
        raise GateError(code) from None
    require(not positive or result > 0, code)
    require(not nonnegative or result >= 0, code)
    return result


def validate_receipt(receipt):
    """Metadata only: never accesses raw rows, prices, or an account interface."""
    require(receipt.get("identity") in CAPTURE_SOURCES, "CAPTURE_IDENTITY_MISMATCH")
    source = CAPTURE_SOURCES[receipt["identity"]]
    require(receipt.get("accepted") is True
            and receipt.get("status") == "PASS_CAPTURE_SHAPE_AND_CLOSED_BAR_ONLY", "CAPTURE_NOT_ACCEPTED")
    require(receipt.get("symbol") == "US30" and receipt.get("timeframe") == "H1", "CAPTURE_SYMBOL_TIMEFRAME")
    require(ntpath.normcase(ntpath.normpath(receipt.get("terminalPath", "")))
            == ntpath.normcase(ntpath.normpath(PAPER)), "CAPTURE_TERMINAL_MISMATCH")
    require(receipt.get("requested") == REQUESTED, "CAPTURE_RANGE_MISMATCH")
    require(receipt.get("preregistration", {}).get("sha256") == source["preregistrationSha256"], "CAPTURE_PREREG_MISMATCH")
    if receipt["identity"] == RECOVERY_ID:
        require(receipt.get("acquisitionRecovery") == {
            "predecessorIdentity": CAPTURE_ID, "predecessorSourceSha256": CAPTURE_SCRIPT_SHA,
            "originalFailurePreserved": True, "candidateRulesChanged": False}, "RECOVERY_DEBT_CONTRACT_MISMATCH")
    require(receipt.get("tradingOrAccountActions") is False, "CAPTURE_ACTION_BOUNDARY")
    raw = receipt.get("raw") or {}
    require(raw.get("complete") is True and type(raw.get("bytes")) is int
            and 0 < raw["bytes"] <= MAX_RAW_BYTES, "CAPTURE_RAW_INCOMPLETE")
    quality = receipt.get("quality", {})
    require(quality.get("valid") is True and quality.get("errorCount") == 0
            and quality.get("errors") == [] and quality.get("inputOrderPreserved") is True
            and all(quality.get(key) is False for key in ("sorted", "filled", "repaired")), "CAPTURE_QUALITY_FAILED")
    rows = receipt.get("rowCount")
    require(type(rows) is int and rows > 0 and receipt.get("validatedRows") == rows, "CAPTURE_ROWCOUNT_INVALID")
    finality = receipt.get("finality", {})
    require(finality.get("closedOnly") is True and finality.get("validatedRows") == rows
            and finality.get("cutoffExclusiveEpoch") == CUTOFF
            and finality.get("intervalSeconds") == 3600
            and type(finality.get("acquiredAtEpoch")) in (int, float)
            and math.isfinite(finality["acquiredAtEpoch"])
            and finality["acquiredAtEpoch"] >= CUTOFF, "CAPTURE_FINALITY_UNVERIFIED")
    connection = receipt.get("connection", {})
    require(connection.get("initializeCalls") == 1 and connection.get("copyRatesCalls") == 1
            and connection.get("orderCalcProfitCalls") == 2
            and connection.get("shutdownCalled") is True
            and connection.get("shutdownSucceeded") is True, "CAPTURE_CALL_OR_SHUTDOWN_BOUNDARY")
    native = receipt.get("nativeValuation", {})
    require(native.get("accountInfoRead") is False and native.get("tradeAction") is False
            and native.get("pnlCurrency") == "ACCOUNT_CURRENCY_UNQUERIED", "CAPTURE_NATIVE_CURRENCY_CONTRACT_CHANGED")
    require(receipt.get("historicalContractApplicability") == "UNATTESTED", "HISTORICAL_CONTRACT_UNATTESTED_REQUIRED")


class TimestampView:
    """Index source order without reading any OHLC/spread field or sorting rows."""

    def __init__(self, rows, *, acquired_at=CUTOFF):
        require(isinstance(rows, list) and bool(rows), "EMPTY_SOURCE_ROWS")
        require(type(acquired_at) in (int, float) and math.isfinite(acquired_at), "INVALID_ACQUISITION_EPOCH")
        self.rows = tuple(rows)
        self.epochs = []
        self.positions = {}
        previous = None
        for index, row in enumerate(self.rows):
            value = row.get("sourceEpoch")
            require(type(value) is int and row.get("time") == value
                    and type(row.get("time")) is int, "SOURCE_TIMESTAMP_IDENTITY_INVALID")
            require(START <= value < CUTOFF and value % 3600 == 0
                    and value + 3600 <= min(CUTOFF, acquired_at), "SOURCE_TIMESTAMP_OR_FINALITY_INVALID")
            require(previous is None or value > previous, "SOURCE_TIMESTAMP_ORDER_OR_DUPLICATE")
            self.epochs.append(value)
            self.positions[value] = index
            previous = value

    def has_path_timestamps(self, entry, exit_time):
        require(exit_time - entry == 5 * 3600, "CALENDAR_HORIZON_MISMATCH")
        return all(entry + offset * 3600 in self.positions for offset in range(6))

    def entry_open(self, entry):
        require(entry in self.positions, "ENTRY_TIMESTAMP_MISSING")
        return number(self.rows[self.positions[entry]]["open"], "ENTRY_OPEN_INVALID", positive=True)

    def prior_closed_spread(self, entry):
        require(entry in self.positions, "ENTRY_TIMESTAMP_MISSING")
        index = self.positions[entry] - 1
        require(index >= 0 and self.epochs[index] + 3600 <= entry, "PRIOR_CLOSED_SPREAD_MISSING")
        spread = self.rows[index]["spread"]
        require(type(spread) is int and spread >= 0, "PRIOR_CLOSED_SPREAD_INVALID")
        return (Decimal(spread),
                self.epochs[index])

    def atr14(self, entry):
        require(entry in self.positions, "ENTRY_TIMESTAMP_MISSING")
        # Source rows are strictly ordered. Never inspect the entry's H/L/C or
        # any future price; gaps are retained, never filled or compressed.
        position = self.positions[entry]
        indices = list(range(max(0, position - 15), position))
        require(len(indices) == 15, "ATR_HISTORY_INSUFFICIENT")
        history = []
        for index in indices:
            require(self.epochs[index] + 3600 <= entry, "ATR_LOOKAHEAD_BLOCKED")
            row = self.rows[index]
            o, h, l, c = (number(row[key], "ATR_PRICE_INVALID", positive=True)
                          for key in ("open", "high", "low", "close"))
            require(l <= min(o, c) <= max(o, c) <= h, "ATR_OHLC_INVALID")
            history.append((h, l, c))
        ranges = [max(current[0] - current[1], abs(current[0] - previous[2]),
                      abs(current[1] - previous[2]))
                  for previous, current in zip(history, history[1:])]
        result = sum(ranges, Decimal(0)) / Decimal(14)
        require(result > 0, "ATR_NONPOSITIVE")
        return result


def timestamp_support(view, calendar):
    complete = [cycle for cycle in calendar["cycles"] if cycle["completeCalendarCycle"]]
    require(len(complete) == 95 and Counter(cycle["phase"] for cycle in complete)
            == Counter({"2018-2020": 36, "2021-2023": 36, "2024-2025": 23}), "FROZEN_CALENDAR_CYCLE_MISMATCH")
    controls = []
    for day in calendar["tradingDays"]:
        if day["eligible10To15"] and not day["isTomCalendarDate"]:
            entry, exit_time = epoch(day["entryUtc"]), epoch(day["exitUtc"])
            controls.append({"date": day["date"], "entryEpoch": entry, "exitEpoch": exit_time,
                             "timestampSupported": view.has_path_timestamps(entry, exit_time)})
    matched = {}
    for control in controls:
        if control["timestampSupported"]:
            day = datetime.fromisoformat(control["date"])
            matched.setdefault((control["date"][:7], day.weekday()), []).append(control["date"])
    events = []
    cycles = []
    phases = Counter()
    full4_phases = Counter()
    for cycle in complete:
        cycle_events = []
        for event in cycle["events"]:
            item = {"date": event["date"], "cycleId": cycle["cycleId"], "phase": cycle["phase"],
                    "tomOrdinal": event["tomOrdinal"], "calendarEligible": event["eligible10To15"],
                    "timestampSupported": False, "matchedControlDates": []}
            if item["calendarEligible"]:
                entry, exit_time = epoch(event["entryUtc"]), epoch(event["exitUtc"])
                item.update(entryEpoch=entry, exitEpoch=exit_time,
                            timestampSupported=view.has_path_timestamps(entry, exit_time))
                day = datetime.fromisoformat(item["date"])
                item["matchedControlDates"] = matched.get((item["date"][:7], day.weekday()), [])
            cycle_events.append(item)
            events.append(item)
        count = sum(event["timestampSupported"] for event in cycle_events)
        supported = count >= 3
        if supported:
            phases[cycle["phase"]] += 1
        if count == 4:
            full4_phases[cycle["phase"]] += 1
        cycles.append({"cycleId": cycle["cycleId"], "phase": cycle["phase"],
                       "supportedEventCount": count, "supportedAtLeast3": supported,
                       "supportedFull4": count == 4})
    counts = {phase: phases[phase] for phase in PHASES}
    missing_controls = [event["date"] for event in events
                        if event["timestampSupported"] and not event["matchedControlDates"]]
    total = sum(counts.values())
    return {"canonicalCycles": 95, "canonicalEvents": len(events),
            "calendarEligibleEvents": sum(event["calendarEligible"] for event in events),
            "timestampSupportedEvents": sum(event["timestampSupported"] for event in events),
            "supportedCyclesAtLeast3": total, "supportedCyclesByPhase": counts,
            "minimumCycles": 80, "minimumPerPhase": 20,
            "passesCycleSupport": total >= 80 and all(counts[phase] >= 20 for phase in PHASES),
            "full4Sensitivity": {"cycles": sum(full4_phases.values()),
                                 "phases": {phase: full4_phases[phase] for phase in PHASES},
                                 "primary": False},
            "eventsWithoutTimestampSupportedMatchedControl": missing_controls,
            "controls": controls, "events": events, "cycles": cycles}


def native_linear_model(contract, native, *, currency_attested=False, documented_mode=2):
    """Current linear P/L model after receipt proof; no CLI currency override."""
    require(currency_attested is True and native.get("pnlCurrency") == "USD", "VALUATION_CURRENCY_UNVERIFIED")
    require(contract.get("name") == "US30" and contract.get("currency_profit") == "USD", "CONTRACT_SYMBOL_CURRENCY")
    require(documented_mode in (2, 4) and type(contract.get("trade_calc_mode")) is int
            and contract["trade_calc_mode"] == documented_mode, "CONTRACT_DOCUMENTED_MODE_REQUIRED")
    digits = contract.get("digits")
    require(type(digits) is int and 0 <= digits <= 12, "CONTRACT_DIGITS_INVALID")
    fields = {key: number(contract.get(key), "CONTRACT_" + key.upper(), positive=True)
              for key in ("point", "trade_tick_size", "trade_tick_value", "trade_tick_value_loss", "trade_tick_value_profit",
                          "trade_contract_size", "volume_min", "volume_max", "volume_step")}
    minimum, maximum, step = (fields[key] for key in ("volume_min", "volume_max", "volume_step"))
    require(minimum <= maximum and minimum % step == 0 and maximum % step == 0, "CONTRACT_VOLUME_GRID")
    require(fields["trade_tick_size"] % fields["point"] == 0, "CONTRACT_TICK_POINT_GRID")
    require(fields["point"] == Decimal(10) ** -digits, "CONTRACT_POINT_DIGITS_MISMATCH")
    require(native.get("status") in ("PASS_CURRENT_NATIVE_FIXED_STOP_CALC_ONLY", "CURRENT_NATIVE_NEGATIVE_LOSSES_OBSERVED")
            and native.get("symbol") == "US30" and native.get("entry") == 40000
            and native.get("buyStop") == 39900 and native.get("sellStop") == 40100
            and native.get("stopDistance") == 100
            and number(native.get("volume"), "NATIVE_VOLUME") == minimum, "NATIVE_CALIBRATION_CONTRACT")
    buy, sell = number(native.get("buyProfit"), "NATIVE_BUY"), number(native.get("sellProfit"), "NATIVE_SELL")
    require(buy < 0 and sell < 0, "NATIVE_LOSS_SIGN")
    slope = abs(buy) / (Decimal(100) * minimum)
    candidates = (abs(sell) / (Decimal(100) * minimum),
                  fields["trade_contract_size"],
                  fields["trade_tick_value"] / fields["trade_tick_size"],
                  fields["trade_tick_value_loss"] / fields["trade_tick_size"],
                  fields["trade_tick_value_profit"] / fields["trade_tick_size"])
    require(all(abs(value - slope) <= abs(slope) * Decimal("0.00000001")
                for value in candidates), "NATIVE_TICK_VALUATION_MISMATCH")
    fields["lossPerPriceUnitPerLot"] = slope
    fields["minimumStopDistance"] = number(contract.get("trade_stops_level"), "CONTRACT_STOPS_LEVEL", nonnegative=True) * fields["point"]
    return fields


def valuation_model(receipt, history_receipt, *, receipt_sha=None):
    """Validate same-session current USD proof; historical applicability stays open."""
    validation = receipt.get("modelValidation", {})
    adjudicated_mode4 = (receipt_sha == ADJUDICATED_RECEIPT_SHA
                         and receipt.get("identity") == VALUATION_ID
                         and receipt.get("accepted") is False
                         and receipt.get("status") == "STOP_CURRENCY_VALUATION_INCOMPLETE"
                         and receipt.get("error") == "CURRENCY_OR_NATIVE_LINEAR_MODEL_FAILED"
                         and validation.get("valid") is False
                         and validation.get("errors") == ["LINEAR_CFD_CALC_MODE_2_REQUIRED"]
                         and receipt.get("symbolContract", {}).get("trade_calc_mode") == 4)
    require(adjudicated_mode4 or (receipt.get("identity") == VALUATION_ID and receipt.get("accepted") is True
            and receipt.get("status") == "PASS_CURRENT_USD_LINEAR_CFD_MODEL"), "VALUATION_RECEIPT_NOT_ACCEPTED")
    require(receipt.get("symbol") == "US30" and receipt.get("terminalPath") == PAPER
            and receipt.get("requested") == VALUATION_REQUEST, "VALUATION_IDENTITY_OR_REQUEST")
    require(receipt.get("preregistration") == {"path": str(VALUATION_PREREG), "sha256": VALUATION_PREREG_SHA},
            "VALUATION_PREREG_MISMATCH")
    require(receipt.get("accountCurrency") == "USD" and receipt.get("tradingOrPermissionActions") is False,
            "VALUATION_CURRENCY_OR_ACTION_BOUNDARY")
    terminal, connection = receipt.get("terminal", {}), receipt.get("connection", {})
    require(terminal.get("connected") is True
            and ntpath.normcase(ntpath.normpath(terminal.get("path", "")))
            == ntpath.normcase(ntpath.normpath(ntpath.dirname(PAPER))), "VALUATION_EXACT_PAPER_SESSION")
    require(type(connection.get("processId")) is int and connection["processId"] > 0
            and connection.get("initializeCalls") == 1 and connection.get("accountInfoCalls") == 1
            and connection.get("symbolInfoCalls") == 1 and connection.get("orderCalcProfitCalls") == 2
            and connection.get("shutdownCalled") is True and connection.get("shutdownSucceeded") is True
            and connection.get("terminalProcessStopRequested") is False, "VALUATION_CALL_SESSION_BOUNDARY")
    native, contract = receipt.get("nativeValuation", {}), receipt.get("symbolContract", {})
    require(native.get("nonCurrencyAccountFieldsRead") is False and native.get("tradeAction") is False
            and native.get("status") == "CURRENT_NATIVE_NEGATIVE_LOSSES_OBSERVED"
            and native.get("historicalApplicability") == "UNATTESTED"
            and receipt.get("historicalContractApplicability") == "UNATTESTED", "VALUATION_SCOPE_BOUNDARY")
    require((adjudicated_mode4 or (validation.get("valid") is True and validation.get("errors") == []))
            and validation.get("scope") == "CURRENT_SPEC_SAME_SESSION_ONLY"
            and validation.get("historicalApplicability") == "UNATTESTED"
            and number(validation.get("relativeTolerance"), "VALUATION_TOLERANCE", positive=True) <= Decimal("0.00000001"),
            "VALUATION_PRODUCER_VALIDATION_FAILED")
    acquired_at = epoch(receipt.get("acquiredAtUtc"), allow_fractional=True)
    finished_at = epoch(receipt.get("finishedAtUtc"), allow_fractional=True)
    require(CUTOFF <= acquired_at <= finished_at, "VALUATION_SESSION_TIMESTAMP_BOUNDARY")
    result = native_linear_model(contract, native, currency_attested=True, documented_mode=4 if adjudicated_mode4 else 2)
    # A different current contract cannot silently replace the one attached to
    # the historical capture. Neither receipt proves historical specifications.
    history_contract = history_receipt.get("symbolContract", {})
    for field in ("point", "digits", "trade_tick_size", "trade_tick_value", "trade_tick_value_loss",
                  "trade_tick_value_profit", "trade_contract_size", "volume_min", "volume_max", "volume_step"):
        require(number(contract.get(field), "VALUATION_CONTRACT_NUMBER")
                == number(history_contract.get(field), "CAPTURE_CONTRACT_NUMBER"), "CURRENT_CONTRACT_DRIFT_" + field.upper())
    require(history_contract.get("name") == "US30" and history_contract.get("currency_profit") == "USD",
            "CAPTURE_CONTRACT_CURRENCY_MISMATCH")
    result["offlineMode4Adjudicated"] = adjudicated_mode4
    return result


def risk_geometry(view, entry, model):
    """Planned stop-fill loss plus fixed fees; no return or path-price access."""
    bid = view.entry_open(entry)
    prior_spread, spread_epoch = view.prior_closed_spread(entry)
    spread = prior_spread * model["point"]
    atr = view.atr14(entry)
    tick = model["trade_tick_size"]
    stop = ((bid - Decimal("1.5") * atr) / tick).to_integral_value(rounding=ROUND_FLOOR) * tick
    require(stop > 0 and bid - stop >= model["minimumStopDistance"], "STOP_LEVEL_OR_PRICE_INVALID")
    baseline_entry = bid + max(Decimal(3), spread) + Decimal(1)
    stress_entry = bid + max(Decimal(6), Decimal(2) * spread) + Decimal(2)
    slope = model["lossPerPriceUnitPerLot"]
    baseline_per_lot = (baseline_entry - (stop - Decimal(1))) * slope + Decimal(7)
    stress_per_lot = (stress_entry - (stop - Decimal(2))) * slope + Decimal(7)
    step = model["volume_step"]
    volume = (min(Decimal(25) / stress_per_lot, model["volume_max"]) / step).to_integral_value(rounding=ROUND_FLOOR) * step
    require(volume >= model["volume_min"], "STRICT_BUDGET_BELOW_MIN_VOLUME")
    base_risk, stress_risk = baseline_per_lot * volume, stress_per_lot * volume
    require(0 < base_risk <= stress_risk <= Decimal(25), "FINAL_VOLUME_BUDGET_OVERFLOW")
    return {"entryEpoch": entry, "spreadSourceEpoch": spread_epoch, "spreadSourceClosedAtEpoch": spread_epoch + 3600,
            "spreadTimingRule": "LATEST_STRICTLY_PRIOR_CLOSED_H1", "atr14": str(atr), "bidOpen": str(bid), "bidStop": str(stop),
            "volume": str(volume), "baselineEntryProxy": str(baseline_entry),
            "stressEntryProxy": str(stress_entry), "baselinePlannedRisk": str(base_risk),
            "stressPlannedRisk": str(stress_risk), "fixedInitialBalance": 500,
            "fixedInitialRiskBudget": 25, "compounding": False, "roundtripFeePerLot": 7,
            "historicalSpreadTiming": "UNATTESTED", "historicalContractApplicability": "UNATTESTED",
            "gapAndMarginMaximumLossCertified": False}


def price_risk_support(view, support, model):
    """Conditional geometry for a separately proven current valuation model.

    All timestamp-confirmed events and every full non-TOM control are attempted.
    Both cost scenarios share the stress-sized volume. There is no return filter.
    """
    attempts = {}
    inputs = ([item for item in support["events"] if item["timestampSupported"]]
              + [item for item in support["controls"] if item["timestampSupported"]])
    for item in inputs:
        try:
            attempts[item["date"]] = {"accepted": True, "geometry": risk_geometry(view, item["entryEpoch"], model)}
        except GateError as error:
            attempts[item["date"]] = {"accepted": False, "reason": str(error)}
    events = [item for item in support["events"] if item["timestampSupported"]]
    rejects = sum(not attempts[item["date"]]["accepted"] for item in events)
    phases = Counter()
    full4_phases = Counter()
    cycle_counts = Counter()
    unmatched = []
    for item in events:
        if attempts[item["date"]]["accepted"]:
            matched = [day for day in item["matchedControlDates"] if attempts.get(day, {}).get("accepted")]
            if not matched:
                unmatched.append(item["date"])
            cycle_counts[(item["cycleId"], item["phase"])] += 1
    for (_, phase), count in cycle_counts.items():
        if count >= 3:
            phases[phase] += 1
        if count == 4:
            full4_phases[phase] += 1
    passed = (bool(events) and rejects * 2 <= len(events) and sum(phases.values()) >= 80
              and all(phases[phase] >= 20 for phase in PHASES) and not unmatched)
    return {"attempts": attempts, "eventCount": len(events), "riskRejectedEvents": rejects,
            "riskFeasibleEvents": len(events) - rejects,
            "riskRejectionReasons": dict(Counter(attempts[item["date"]].get("reason") for item in events
                                                   if not attempts[item["date"]]["accepted"])),
            "riskRejectedMoreThanHalf": rejects * 2 > len(events),
            "supportedCyclesAtLeast3": sum(phases.values()),
            "supportedCyclesByPhase": {phase: phases[phase] for phase in PHASES},
            "full4Sensitivity": {"cycles": sum(full4_phases.values()), "primary": False,
                                 "phases": {phase: full4_phases[phase] for phase in PHASES}},
            "eventsWithoutRiskFeasibleMatchedControl": unmatched, "passes": passed,
            "conditionalModelOnly": True,
            "outcomeReplay": "NOT_RUN"}


def analyze(payload, receipt, calendar, *, valuation_loader=None):
    validate_receipt(receipt)
    require(payload.get("identity") == receipt["identity"] and payload.get("symbol") == "US30"
            and payload.get("timeframe") == "H1" and payload.get("requested") == REQUESTED, "RAW_IDENTITY_OR_RANGE_MISMATCH")
    require(payload.get("acquiredAtUtc") == receipt.get("acquiredAtUtc"), "RAW_ACQUISITION_MISMATCH")
    acquired_at = epoch(payload["acquiredAtUtc"], allow_fractional=True)
    require(abs(acquired_at - receipt["finality"]["acquiredAtEpoch"]) <= 0.000001, "RAW_ACQUISITION_EPOCH_MISMATCH")
    view = TimestampView(payload.get("rows"), acquired_at=acquired_at)
    require(len(view.rows) == receipt["rowCount"], "RAW_ROWCOUNT_MISMATCH")
    bounds = receipt.get("bounds", {})
    expected = {"requestStartEpoch": START, "requestEndInclusiveEpoch": CUTOFF - 1,
                "cutoffExclusiveEpoch": CUTOFF, "intervalSeconds": 3600,
                "firstSourceEpoch": view.epochs[0], "lastSourceEpoch": view.epochs[-1],
                "minSourceEpoch": view.epochs[0], "maxSourceEpoch": view.epochs[-1],
                "maxRowCloseEpoch": view.epochs[-1] + 3600}
    require(all(bounds.get(key) == value for key, value in expected.items()), "RAW_RECEIPT_BOUNDS_MISMATCH")
    support = timestamp_support(view, calendar)
    result = {"identity": IDENTITY, "parentIdentity": PARENT_IDENTITY, "kind": "OUTCOME_BLIND_GATE_ONLY",
              "supersededHarness": {"entryBarSpreadRule": "INVALID_PIT_NOT_RUN", "trialDebtInherited": True},
              "captureIdentity": receipt["identity"],
              "acquisitionRecovery": receipt.get("acquisitionRecovery"),
              "timestampSupport": support, "priceAccess": "NOT_RUN", "atrAndRiskGeometry": "NOT_RUN",
              "marketOutcomeReplay": "NOT_RUN", "promotionEligible": False,
              "currencyRiskCertifiedUSD": False, "currentNativePnlCurrencyVerifiedUSD": False,
              "outcomePrerequisitesSatisfied": False, "productionBacktestSnapshotCreated": False,
              "historicalContractApplicability": "UNATTESTED", "historicalSpreadTiming": "UNATTESTED",
              "calendarCompletenessCertifiedOutsideRequestedSessions": False,
              "limitations": ["JSON bytes decoded; gate decisions read timestamps only.",
                              "Exact entry/exit timestamp coverage is not all-session completeness.",
                              "Historical-capture native currency was unqueried; current proof cannot backdate suitability.",
                              "No outcome, edge, profitability or trading authorization."]}
    if not support["passesCycleSupport"]:
        result["status"] = "STOP_TIMESTAMP_CYCLE_SUPPORT"
    elif support["eventsWithoutTimestampSupportedMatchedControl"]:
        result["status"] = "STOP_MATCHED_CONTROL_TIMESTAMP_SUPPORT"
    elif valuation_loader is None:
        # Frozen capture explicitly never queried the account. Symbol currency,
        # tick arithmetic and numerical native values cannot supply this proof.
        result["status"] = "STOP_VALUATION_CURRENCY_UNVERIFIED"
    else:
        # Lazy loading is intentional: failed timestamp support must not read
        # the independent currency receipt, ATR, entry prices or spread proxy.
        try:
            valuation_receipt, evidence = valuation_loader()
            result["valuationEvidence"] = evidence
            result["currencyObservedUSD"] = valuation_receipt.get("accountCurrency") == "USD"
            result["valuationProducerAcceptance"] = valuation_receipt.get("accepted")
            result["valuationProducerStatus"] = valuation_receipt.get("status")
            result["valuationProducerModelErrors"] = valuation_receipt.get("modelValidation", {}).get("errors")
            model = valuation_model(valuation_receipt, receipt, receipt_sha=evidence.get("receiptSha256"))
        except GateError as error:
            result["status"] = "STOP_VALUATION_PROOF_INVALID"
            result["valuationFailure"] = str(error)
            return result
        result["valuationEvidence"] = evidence
        result["valuationOfflineAdjudication"] = ({"identity": "US30_CURRENT_CFDLEVERAGE_USD_MODEL_20261021_V1",
                                                   "path": str(VALUATION_ADJUDICATION), "sha256": VALUATION_ADJUDICATION_SHA,
                                                   "originalProducerFailurePreserved": True,
                                                   "currentModelOnly": True} if model["offlineMode4Adjudicated"] else None)
        result["currentNativePnlCurrencyVerifiedUSD"] = True
        result["priceAccess"] = "ENTRY_OPEN_AND_STRICTLY_PRIOR_CLOSED_H1_OHLC_SPREAD"
        result["atrAndRiskGeometry"] = "CONDITIONAL_CURRENT_SPEC_MODEL_ONLY"
        result["riskSupport"] = price_risk_support(view, support, model)
        result["status"] = ("PASS_CONDITIONAL_GEOMETRY_ONLY_NO_OUTCOME" if result["riskSupport"]["passes"]
                            else "STOP_CONDITIONAL_RISK_GEOMETRY")
        result["limitations"].append("Current USD proof does not certify historical contract, margin, fees or execution.")
    return result


def regular_chain(path):
    current = path.absolute()
    for candidate in (current, *current.parents):
        info = candidate.lstat()
        require(stat.S_ISDIR(info.st_mode) and not candidate.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "DIRECTORY_REPARSE_OR_NONREGULAR")


def read_bytes(path, limit):
    regular_chain(path.parent)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink()
            and not getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 < before.st_size <= limit, "FILE_BOUNDARY")
    with path.open("rb") as handle:
        data = handle.read(limit + 1)
        after = os.fstat(handle.fileno())
    require(len(data) == before.st_size == after.st_size
            and before.st_mtime_ns == after.st_mtime_ns
            and before.st_ino == after.st_ino, "SOURCE_CHANGED_DURING_READ")
    return data


def digest(data):
    return hashlib.sha256(data).hexdigest()


def atomic_json(path, value):
    """Publish a complete write-once file via an exclusive hard link, no replace."""
    regular_chain(path.parent)
    pending = path.with_name(path.name + ".pending")
    data = (json.dumps(value, indent=2, sort_keys=True, allow_nan=False) + "\n").encode("utf-8")
    require(not path.exists() and not pending.exists(), "OUTPUT_ALREADY_EXISTS_SINGLE_ATTEMPT")
    with pending.open("xb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    # os.link fails if final exists; a crash leaves a visible pending attempt.
    os.link(pending, path)
    pending.unlink()


def source_manifest(*, include_valuation=False):
    paths = {"gateScript": Path(__file__), "gateTests": GATE_TEST,
             "calendarScript": CALENDAR_PATH, "calendarTests": CALENDAR_TEST,
             "calendarReferences": CALENDAR_SOURCE, "preregistration": PREREG,
             "captureScript": CAPTURE_SCRIPT, "captureTests": CAPTURE_TEST,
             "recoveryScript": RECOVERY_SCRIPT, "recoveryTests": RECOVERY_TEST,
             "recoveryPreregistration": RECOVERY_PREREG, "causalCostAddendum": CAUSAL_ADDENDUM}
    if include_valuation:
        paths.update(valuationScript=VALUATION_SCRIPT, valuationTests=VALUATION_TEST,
                     valuationPreregistration=VALUATION_PREREG, valuationAdjudication=VALUATION_ADJUDICATION)
    result = {key: {"path": str(path), "sha256": digest(read_bytes(path, MAX_METADATA_BYTES))}
              for key, path in paths.items()}
    for key, expected in (("calendarScript", CALENDAR_SHA), ("calendarTests", CALENDAR_TEST_SHA),
                          ("calendarReferences", CALENDAR_SOURCE_SHA), ("preregistration", PREREG_SHA),
                          ("captureScript", CAPTURE_SCRIPT_SHA),
                          ("recoveryScript", RECOVERY_SCRIPT_SHA), ("recoveryTests", RECOVERY_TEST_SHA),
                          ("recoveryPreregistration", RECOVERY_PREREG_SHA),
                          ("causalCostAddendum", CAUSAL_ADDENDUM_SHA)):
        require(result[key]["sha256"] == expected, "FROZEN_SOURCE_HASH_MISMATCH_" + key.upper())
    if include_valuation:
        require(result["valuationPreregistration"]["sha256"] == VALUATION_PREREG_SHA, "FROZEN_VALUATION_PREREG_HASH_MISMATCH")
        require(result["valuationScript"]["sha256"] == VALUATION_SCRIPT_SHA
                and result["valuationTests"]["sha256"] == VALUATION_TEST_SHA, "FROZEN_VALUATION_SOURCE_HASH_MISMATCH")
        require(result["valuationAdjudication"]["sha256"] == VALUATION_ADJUDICATION_SHA, "FROZEN_VALUATION_ADJUDICATION_HASH_MISMATCH")
    return result


def load_valuation_receipt(path, expected_sha, sources):
    """Called lazily only after timestamp gates; never query any external API."""
    require(path == VALUATION_RECEIPT, "VALUATION_RECEIPT_PATH_NOT_ALLOWLISTED")
    data = read_bytes(path, 65_536)
    require(digest(data) == expected_sha, "VALUATION_RECEIPT_HASH_MISMATCH")
    receipt = json.loads(data)
    expected_sources = {"captureScript": sources["valuationScript"], "syntheticTests": sources["valuationTests"]}
    require(receipt.get("sourceFiles") == expected_sources, "VALUATION_SOURCE_HASH_OR_PATH_MISMATCH")
    intent_path = VALUATION_ROOT / "intent.json"
    intent_bytes = read_bytes(intent_path, 65_536)
    intent = json.loads(intent_bytes)
    require(intent.get("identity") == VALUATION_ID and intent.get("sourceFiles") == expected_sources
            and intent.get("preregistration") == receipt.get("preregistration")
            and intent.get("requested") == VALUATION_REQUEST and intent.get("terminalPath") == PAPER
            and intent.get("processId") == receipt.get("connection", {}).get("processId")
            and intent.get("tradingOrPermissionActions") is False, "VALUATION_INTENT_SESSION_MISMATCH")
    require(epoch(intent.get("startedAtUtc"), allow_fractional=True)
            <= epoch(receipt.get("acquiredAtUtc"), allow_fractional=True), "VALUATION_INTENT_TIME_MISMATCH")
    return receipt, {"receiptPath": str(path), "receiptSha256": expected_sha,
                     "intentPath": str(intent_path), "intentSha256": digest(intent_bytes),
                     "currency": receipt.get("accountCurrency"), "historicalApplicability": "UNATTESTED"}


def load_calendar():
    spec = importlib.util.spec_from_file_location("us30_frozen_calendar_20261020", CALENDAR_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.build_calendar()


def run_once(expected_receipt_sha, *, capture="recovery", valuation_receipt_path=None, valuation_sha=None):
    require(len(expected_receipt_sha) == 64 and all(character in "0123456789abcdef" for character in expected_receipt_sha), "RECEIPT_SHA256_REQUIRED")
    require(capture in ("original", "recovery"), "CAPTURE_SOURCE_NOT_ALLOWLISTED")
    include_valuation = valuation_receipt_path is not None or valuation_sha is not None
    if include_valuation:
        require(valuation_receipt_path is not None and valuation_sha is not None
                and Path(valuation_receipt_path) == VALUATION_RECEIPT
                and len(valuation_sha) == 64 and all(character in "0123456789abcdef" for character in valuation_sha),
                "VALUATION_PATH_AND_SHA_REQUIRED_NO_OVERRIDE")
    capture_id = CAPTURE_ID if capture == "original" else RECOVERY_ID
    source = CAPTURE_SOURCES[capture_id]
    capture_root = source["root"]
    regular_chain(capture_root)
    sources = source_manifest(include_valuation=include_valuation)
    receipt_bytes = read_bytes(capture_root / "receipt.json", MAX_METADATA_BYTES)
    require(digest(receipt_bytes) == expected_receipt_sha, "RECEIPT_HASH_MISMATCH")
    receipt = json.loads(receipt_bytes)
    require(receipt.get("identity") == capture_id, "SELECTED_CAPTURE_IDENTITY_MISMATCH")
    validate_receipt(receipt)
    if capture == "recovery":
        require(expected_receipt_sha == FROZEN_RECOVERY_RECEIPT_SHA
                and receipt["raw"]["sha256"] == FROZEN_RECOVERY_RAW_SHA, "CAUSAL_ADDENDUM_RECOVERY_EVIDENCE_MISMATCH")
    require(receipt.get("preregistration") == {"path": str(source["preregistration"]),
                                               "sha256": source["preregistrationSha256"]}, "CAPTURE_PREREG_PATH_MISMATCH")
    for key, manifest_key in (("captureScript", source["scriptLabel"]), ("syntheticTests", source["testLabel"])):
        require(receipt.get("sourceFiles", {}).get(key) == sources[manifest_key], "CAPTURE_SOURCE_HASH_OR_PATH_MISMATCH")
    if capture == "recovery":
        require(receipt.get("sourceFiles", {}).get("predecessorCaptureScript") == sources["captureScript"], "RECOVERY_PREDECESSOR_SOURCE_MISMATCH")
    capture_intent_bytes = read_bytes(capture_root / "intent.json", MAX_METADATA_BYTES)
    capture_intent = json.loads(capture_intent_bytes)
    require(capture_intent.get("identity") == capture_id
            and capture_intent.get("requested") == REQUESTED
            and capture_intent.get("sourceFiles") == receipt.get("sourceFiles")
            and capture_intent.get("preregistration") == receipt.get("preregistration"), "CAPTURE_INTENT_MISMATCH")
    predecessor_failure = None
    if capture == "recovery":
        failure_bytes = read_bytes(CAPTURE_ROOT / "receipt.json", MAX_METADATA_BYTES)
        failure = json.loads(failure_bytes)
        require(failure.get("identity") == CAPTURE_ID and failure.get("status") == "STOP_WORKER_TIMEOUT"
                and failure.get("accepted") is False and failure.get("raw") is None, "ORIGINAL_CAPTURE_FAILURE_DEBT_MISMATCH")
        predecessor_failure = {"path": str(CAPTURE_ROOT / "receipt.json"), "sha256": digest(failure_bytes),
                               "identity": CAPTURE_ID, "status": "STOP_WORKER_TIMEOUT", "debtPreserved": True}
        require(capture_intent.get("acquisitionRecovery") == receipt.get("acquisitionRecovery"), "RECOVERY_INTENT_DEBT_MISMATCH")
    raw_path = capture_root / "rates.raw.json"
    require(ntpath.normcase(ntpath.normpath(receipt["raw"]["path"]))
            == ntpath.normcase(ntpath.normpath(str(raw_path))), "RAW_PATH_MISMATCH")
    # Creating this exclusive directory is the run lock. Even an interrupted
    # manifest attempt cannot be retried under this identity.
    regular_chain(OUTPUT_ROOT.parent)
    OUTPUT_ROOT.mkdir(exist_ok=False)
    manifest = {"identity": IDENTITY, "kind": "GATE_EXECUTION_INTENT_NOT_PRODUCTION_SNAPSHOT",
                "createdAtUtc": datetime.now(timezone.utc).isoformat(), "sourceFiles": sources,
                "captureIdentity": capture_id, "predecessorFailure": predecessor_failure,
                "captureReceipt": {"path": str(capture_root / "receipt.json"), "sha256": expected_receipt_sha},
                "captureIntent": {"path": str(capture_root / "intent.json"), "sha256": digest(capture_intent_bytes)},
                "readOnlyRaw": dict(receipt["raw"]), "noSourceMutation": True,
                "conditionalValuationInput": ({"path": str(VALUATION_RECEIPT), "sha256": valuation_sha,
                                               "parseOnlyAfterTimestampPass": True} if include_valuation else None),
                "causalCostAddendum": sources["causalCostAddendum"],
                "parentIdentity": PARENT_IDENTITY, "supersededEntrySpreadHarness": "INVALID_PIT_NOT_RUN",
                "marketOutcomeReplay": "NOT_RUN", "usdCurrencyOverrideAllowed": False,
                "singleAttempt": True}
    atomic_json(OUTPUT_ROOT / "intent.json", manifest)
    try:
        require(source_manifest(include_valuation=include_valuation) == sources, "SOURCE_DRIFT_BEFORE_RAW")
        raw_bytes = read_bytes(raw_path, MAX_RAW_BYTES)
        require(len(raw_bytes) == receipt["raw"]["bytes"]
                and digest(raw_bytes) == receipt["raw"]["sha256"], "RAW_HASH_OR_SIZE_MISMATCH")
        payload = json.loads(raw_bytes)
        loader = (lambda: load_valuation_receipt(VALUATION_RECEIPT, valuation_sha, sources)) if include_valuation else None
        result = analyze(payload, receipt, load_calendar(), valuation_loader=loader)
        require(source_manifest(include_valuation=include_valuation) == sources, "SOURCE_DRIFT_DURING_GATE")
        require(digest(read_bytes(capture_root / "receipt.json", MAX_METADATA_BYTES)) == expected_receipt_sha
                and digest(read_bytes(capture_root / "intent.json", MAX_METADATA_BYTES)) == digest(capture_intent_bytes),
                "CAPTURE_METADATA_DRIFT_DURING_GATE")
        result["evidence"] = {"executionIntent": str(OUTPUT_ROOT / "intent.json"),
                              "rawSha256": receipt["raw"]["sha256"], "rawBytes": len(raw_bytes),
                              "receiptSha256": expected_receipt_sha, "sourceFiles": sources}
        result["evidence"]["predecessorFailure"] = predecessor_failure
    except Exception as error:
        reason = str(error) if isinstance(error, GateError) else type(error).__name__
        result = {"identity": IDENTITY, "status": "STOP_GATE_SOURCE_OR_CONTRACT", "reason": reason,
                  "marketOutcomeReplay": "NOT_RUN", "promotionEligible": False,
                  "currencyRiskCertifiedUSD": False, "executionIntent": str(OUTPUT_ROOT / "intent.json")}
    atomic_json(OUTPUT_ROOT / "result.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save", action="store_true", help="Consume the one gate attempt; write exclusive intent and result.")
    parser.add_argument("--receipt-sha256", help="Externally frozen hash of the saved capture receipt.")
    parser.add_argument("--capture", choices=("original", "recovery"), default="recovery",
                        help="Two fixed identity/path/preregistration sources only; no arbitrary input override.")
    parser.add_argument("--valuation-receipt", help="Only the independently preregistered fixed currency-receipt path is allowed.")
    parser.add_argument("--valuation-sha256", help="Externally frozen independent currency-receipt hash; never a USD override.")
    args = parser.parse_args()
    require(args.save and args.receipt_sha256, "EXPLICIT_SAVE_AND_RECEIPT_HASH_REQUIRED")
    result = run_once(args.receipt_sha256, capture=args.capture,
                      valuation_receipt_path=args.valuation_receipt, valuation_sha=args.valuation_sha256)
    support = result.get("timestampSupport", {})
    print(json.dumps({"status": result["status"], "supportedCycles": support.get("supportedCyclesAtLeast3"),
                      "phases": support.get("supportedCyclesByPhase"),
                      "priceAccess": result.get("priceAccess", "NOT_RUN"),
                      "marketOutcomeReplay": "NOT_RUN", "output": str(OUTPUT_ROOT / "result.json")}))


if __name__ == "__main__":
    main()
