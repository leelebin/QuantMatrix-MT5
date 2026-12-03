"""Synthetic-only boundaries; never open capture/raw, account, MT5, or prices."""

import copy
import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("us30_tom_gate", ROOT / "scripts" / "preflight-us30-monthly-calendar-20261020.py")
G = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(G)


class PricePoison(dict):
    """Any prohibited price access is an assertion failure, not an ordinary stop."""
    def __getitem__(self, key):
        if key in ("open", "high", "low", "close", "spread"):
            raise AssertionError("PRICE_ACCESS_" + key)
        return super().__getitem__(key)

    def get(self, key, default=None):
        if key in ("open", "high", "low", "close", "spread"):
            raise AssertionError("PRICE_ACCESS_" + key)
        return super().get(key, default)


class EntryPoison(dict):
    def __getitem__(self, key):
        if key in ("high", "low", "close", "spread"):
            raise AssertionError("ENTRY_OR_FUTURE_PATH_ACCESS_" + key)
        return super().__getitem__(key)


def receipt(rows):
    count = len(rows)
    epochs = [row["sourceEpoch"] for row in rows]
    return {
        "identity": G.CAPTURE_ID, "accepted": True,
        "status": "PASS_CAPTURE_SHAPE_AND_CLOSED_BAR_ONLY",
        "symbol": "US30", "timeframe": "H1", "terminalPath": G.PAPER,
        "requested": dict(G.REQUESTED), "preregistration": {"sha256": G.PREREG_SHA},
        "tradingOrAccountActions": False,
        "raw": {"complete": True, "bytes": 100, "sha256": "0" * 64},
        "rowCount": count, "validatedRows": count,
        "quality": {"valid": True, "errors": [], "errorCount": 0,
                    "inputOrderPreserved": True, "sorted": False, "filled": False, "repaired": False},
        "finality": {"closedOnly": True, "validatedRows": count, "cutoffExclusiveEpoch": G.CUTOFF,
                     "intervalSeconds": 3600, "acquiredAtEpoch": G.CUTOFF},
        "connection": {"initializeCalls": 1, "copyRatesCalls": 1, "orderCalcProfitCalls": 2,
                       "shutdownCalled": True, "shutdownSucceeded": True},
        "nativeValuation": {"pnlCurrency": "ACCOUNT_CURRENCY_UNQUERIED", "accountInfoRead": False, "tradeAction": False},
        "historicalContractApplicability": "UNATTESTED",
        "acquiredAtUtc": "2026-01-01T00:00:00Z",
        "bounds": {"requestStartEpoch": G.START, "requestEndInclusiveEpoch": G.CUTOFF - 1,
                   "cutoffExclusiveEpoch": G.CUTOFF, "intervalSeconds": 3600,
                   "firstSourceEpoch": epochs[0], "lastSourceEpoch": epochs[-1],
                   "minSourceEpoch": epochs[0], "maxSourceEpoch": epochs[-1],
                   "maxRowCloseEpoch": epochs[-1] + 3600}}


def payload(rows):
    return {"identity": G.CAPTURE_ID, "symbol": "US30", "timeframe": "H1",
            "requested": dict(G.REQUESTED), "acquiredAtUtc": "2026-01-01T00:00:00Z", "rows": rows}


def all_calendar_rows(calendar):
    timestamps = set()
    for day in calendar["tradingDays"]:
        if day["eligible10To15"]:
            entry = G.epoch(day["entryUtc"])
            timestamps.update(entry + offset * 3600 for offset in range(6))
    return [PricePoison(sourceEpoch=value, time=value) for value in sorted(timestamps)]


def price_rows(gap=False):
    entry = G.epoch("2018-01-31T15:00:00Z")
    rows = []
    for index in range(15):
        value = entry - (15 - index) * 3600
        if gap and index < 8:
            value -= 48 * 3600
        center = 1000 if not gap or index == 0 else 1010
        rows.append({"sourceEpoch": value, "time": value, "open": center,
                     "high": center + 1, "low": center - 1, "close": center, "spread": 0})
    rows.append(EntryPoison(sourceEpoch=entry, time=entry, open=1000, spread=100))
    for offset in range(1, 6):
        rows.append(PricePoison(sourceEpoch=entry + offset * 3600, time=entry + offset * 3600))
    return entry, rows


def model():
    return {"point": Decimal("0.01"), "trade_tick_size": Decimal("0.5"),
            "minimumStopDistance": Decimal("0"), "volume_min": Decimal("0.1"),
            "volume_max": Decimal("10"), "volume_step": Decimal("0.1"),
            "lossPerPriceUnitPerLot": Decimal("1")}


def native_fixture():
    contract = {"name": "US30", "currency_profit": "USD", "point": 0.01,
                "digits": 2, "trade_calc_mode": 2, "trade_tick_value": 0.5,
                "trade_tick_size": 0.5, "trade_tick_value_loss": 0.5,
                "trade_tick_value_profit": 0.5, "trade_contract_size": 1,
                "volume_min": 0.1, "volume_max": 10, "volume_step": 0.1, "trade_stops_level": 0}
    native = {"status": "PASS_CURRENT_NATIVE_FIXED_STOP_CALC_ONLY", "symbol": "US30",
              "entry": 40000, "buyStop": 39900, "sellStop": 40100, "stopDistance": 100,
              "volume": 0.1, "buyProfit": -10, "sellProfit": -10, "pnlCurrency": "USD"}
    return contract, native


def valuation_fixture():
    contract, native = native_fixture()
    native.update(status="CURRENT_NATIVE_NEGATIVE_LOSSES_OBSERVED", historicalApplicability="UNATTESTED",
                  nonCurrencyAccountFieldsRead=False, tradeAction=False)
    return {"identity": G.VALUATION_ID, "accepted": True, "status": "PASS_CURRENT_USD_LINEAR_CFD_MODEL",
            "symbol": "US30", "terminalPath": G.PAPER, "requested": dict(G.VALUATION_REQUEST),
            "preregistration": {"path": str(G.VALUATION_PREREG), "sha256": G.VALUATION_PREREG_SHA},
            "accountCurrency": "USD", "tradingOrPermissionActions": False,
            "terminal": {"connected": True, "path": str(Path(G.PAPER).parent)},
            "connection": {"processId": 123, "initializeCalls": 1, "accountInfoCalls": 1,
                           "symbolInfoCalls": 1, "orderCalcProfitCalls": 2,
                           "shutdownCalled": True, "shutdownSucceeded": True, "terminalProcessStopRequested": False},
            "symbolContract": contract, "nativeValuation": native,
            "modelValidation": {"valid": True, "errors": [], "relativeTolerance": 1e-8,
                                "scope": "CURRENT_SPEC_SAME_SESSION_ONLY", "historicalApplicability": "UNATTESTED"},
            "historicalContractApplicability": "UNATTESTED",
            "acquiredAtUtc": "2026-10-21T03:00:00.123456Z", "finishedAtUtc": "2026-10-21T03:00:01.654321Z"}


def mode4_fixture():
    value = valuation_fixture()
    value.update(accepted=False, status="STOP_CURRENCY_VALUATION_INCOMPLETE",
                 error="CURRENCY_OR_NATIVE_LINEAR_MODEL_FAILED")
    value["symbolContract"].update(trade_calc_mode=4, digits=1, point=0.1,
                                  trade_tick_size=0.1, trade_tick_value=1,
                                  trade_tick_value_profit=1, trade_tick_value_loss=1,
                                  trade_contract_size=10, volume_min=0.01, volume_step=0.01)
    value["nativeValuation"].update(volume=0.01, buyProfit=-10, sellProfit=-10)
    value["modelValidation"].update(valid=False, errors=["LINEAR_CFD_CALC_MODE_2_REQUIRED"])
    return value


class GateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # This module is pure calendar code; build_calendar has no file/market IO.
        cls.calendar = G.load_calendar()

    def test_timestamp_failure_never_reads_any_price(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        with patch.object(G.TimestampView, "atr14", side_effect=AssertionError("ATR_CALLED")):
            loader = lambda: (_ for _ in ()).throw(AssertionError("VALUATION_READ_BEFORE_SUPPORT"))
            result = G.analyze(payload(rows), receipt(rows), self.calendar, valuation_loader=loader)
        self.assertEqual(result["status"], "STOP_TIMESTAMP_CYCLE_SUPPORT")
        self.assertEqual(result["timestampSupport"]["supportedCyclesAtLeast3"], 0)
        self.assertEqual(result["priceAccess"], "NOT_RUN")
        self.assertEqual(result["marketOutcomeReplay"], "NOT_RUN")

    def test_full_timestamp_support_stops_unknown_currency_before_atr(self):
        rows = all_calendar_rows(self.calendar)
        with patch.object(G.TimestampView, "atr14", side_effect=AssertionError("ATR_CALLED")):
            result = G.analyze(payload(rows), receipt(rows), self.calendar)
        support = result["timestampSupport"]
        self.assertEqual(support["supportedCyclesAtLeast3"], 95)
        self.assertEqual(support["supportedCyclesByPhase"], {"2018-2020": 36, "2021-2023": 36, "2024-2025": 23})
        self.assertEqual(support["calendarEligibleEvents"], 372)
        self.assertEqual(support["full4Sensitivity"]["cycles"], 87)
        self.assertFalse(support["full4Sensitivity"]["primary"])
        self.assertEqual(result["status"], "STOP_VALUATION_CURRENCY_UNVERIFIED")
        self.assertFalse(result["currencyRiskCertifiedUSD"])

    def test_fractional_acquisition_timestamp_is_preserved(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        raw, saved = payload(rows), receipt(rows)
        acquired = "2026-10-21T01:02:03.456789Z"
        raw["acquiredAtUtc"] = saved["acquiredAtUtc"] = acquired
        saved["finality"]["acquiredAtEpoch"] = datetime.fromisoformat(acquired.replace("Z", "+00:00")).timestamp()
        self.assertIsInstance(saved["finality"]["acquiredAtEpoch"], float)
        self.assertEqual(G.analyze(raw, saved, self.calendar)["status"], "STOP_TIMESTAMP_CYCLE_SUPPORT")
        saved["finality"]["acquiredAtEpoch"] += 0.01
        with self.assertRaisesRegex(G.GateError, "RAW_ACQUISITION_EPOCH_MISMATCH"):
            G.analyze(raw, saved, self.calendar)

    def test_recovery_fixed_identity_and_prereg_with_failure_debt(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        raw, saved = payload(rows), receipt(rows)
        raw["identity"] = saved["identity"] = G.RECOVERY_ID
        saved["preregistration"]["sha256"] = G.RECOVERY_PREREG_SHA
        saved["acquisitionRecovery"] = {"predecessorIdentity": G.CAPTURE_ID,
                                        "predecessorSourceSha256": G.CAPTURE_SCRIPT_SHA,
                                        "originalFailurePreserved": True, "candidateRulesChanged": False}
        result = G.analyze(raw, saved, self.calendar)
        self.assertEqual(result["captureIdentity"], G.RECOVERY_ID)
        self.assertEqual(result["status"], "STOP_TIMESTAMP_CYCLE_SUPPORT")
        self.assertTrue(result["acquisitionRecovery"]["originalFailurePreserved"])
        saved["acquisitionRecovery"]["candidateRulesChanged"] = True
        with self.assertRaisesRegex(G.GateError, "RECOVERY_DEBT_CONTRACT_MISMATCH"):
            G.analyze(raw, saved, self.calendar)

    def test_unknown_or_crossed_capture_identity_cannot_override_allowlist(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        saved = receipt(rows)
        saved["identity"] = "US30_CUSTOM_OVERRIDE"
        with self.assertRaisesRegex(G.GateError, "CAPTURE_IDENTITY_MISMATCH"):
            G.validate_receipt(saved)
        saved = receipt(rows)
        saved["preregistration"]["sha256"] = G.RECOVERY_PREREG_SHA
        with self.assertRaisesRegex(G.GateError, "CAPTURE_PREREG_MISMATCH"):
            G.validate_receipt(saved)

    def test_acquisition_nonfinite_and_bar_fractional_are_rejected(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        for value in (float("nan"), float("inf"), True):
            saved = receipt(rows)
            saved["finality"]["acquiredAtEpoch"] = value
            with self.subTest(value=value), self.assertRaisesRegex(G.GateError, "CAPTURE_FINALITY_UNVERIFIED"):
                G.validate_receipt(saved)
        with self.assertRaisesRegex(G.GateError, "SOURCE_TIMESTAMP_IDENTITY_INVALID"):
            G.TimestampView([PricePoison(sourceEpoch=G.START + 0.5, time=G.START + 0.5)])
        with self.assertRaisesRegex(G.GateError, "INTEGER_UTC_TIMESTAMP_REQUIRED"):
            G.epoch("2018-01-31T15:00:00.123456Z")

    def test_phase_floor_failure_is_not_hidden_by_total(self):
        rows = all_calendar_rows(self.calendar)
        remove = {event["date"] for cycle in self.calendar["cycles"]
                  if cycle["completeCalendarCycle"] and cycle["phase"] == "2024-2025"
                  for event in cycle["eligibleEvents"]}
        remove = sorted(remove)[:20]
        starts = {G.epoch(day["entryUtc"]) for day in self.calendar["tradingDays"] if day["date"] in remove}
        rows = [row for row in rows if row["sourceEpoch"] not in starts]
        result = G.analyze(payload(rows), receipt(rows), self.calendar)
        self.assertGreaterEqual(result["timestampSupport"]["supportedCyclesAtLeast3"], 80)
        self.assertLess(result["timestampSupport"]["supportedCyclesByPhase"]["2024-2025"], 20)
        self.assertEqual(result["status"], "STOP_TIMESTAMP_CYCLE_SUPPORT")

    def test_missing_exact_exit_is_not_replaced(self):
        entry, rows = price_rows()
        view = G.TimestampView(rows[:-1])
        self.assertFalse(view.has_path_timestamps(entry, entry + 5 * 3600))

    def test_missing_intermediate_timestamp_is_not_filled(self):
        entry, rows = price_rows()
        view = G.TimestampView([row for row in rows if row["sourceEpoch"] != entry + 2 * 3600])
        self.assertFalse(view.has_path_timestamps(entry, entry + 5 * 3600))

    def test_boundary_tom_dates_are_never_controls(self):
        support = G.timestamp_support(G.TimestampView(all_calendar_rows(self.calendar)), self.calendar)
        controls = {item["date"] for item in support["controls"]}
        self.assertTrue(all(day not in controls for day in ("2018-01-02", "2018-01-03", "2018-01-04")))
        self.assertEqual(len(support["events"]), 380)

    def test_source_order_duplicate_and_cutoff_fail_without_prices(self):
        for timestamps in ((G.START + 3600, G.START), (G.START, G.START), (G.CUTOFF,)):
            with self.subTest(timestamps=timestamps), self.assertRaises(G.GateError):
                G.TimestampView([PricePoison(sourceEpoch=value, time=value) for value in timestamps])

    def test_raw_time_must_equal_source_epoch(self):
        with self.assertRaisesRegex(G.GateError, "SOURCE_TIMESTAMP_IDENTITY_INVALID"):
            G.TimestampView([PricePoison(sourceEpoch=G.START, time=G.START + 3600)])

    def test_atr_uses_exactly_prior_fifteen_closed_bars(self):
        entry, rows = price_rows()
        view = G.TimestampView(rows)
        self.assertEqual(view.atr14(entry), Decimal(2))
        self.assertEqual(view.entry_open(entry), Decimal(1000))

    def test_causal_spread_uses_latest_prior_closed_bar_never_entry_spread(self):
        entry, rows = price_rows()
        rows[14]["spread"] = 700
        view = G.TimestampView(rows)
        prior_spread, source_epoch = view.prior_closed_spread(entry)
        self.assertEqual(prior_spread, Decimal(700))
        self.assertEqual(source_epoch + 3600, entry)
        result = G.risk_geometry(view, entry, model())
        self.assertEqual(result["spreadSourceEpoch"], entry - 3600)
        self.assertEqual(Decimal(result["baselineEntryProxy"]), Decimal(1008))
        self.assertEqual(Decimal(result["stressEntryProxy"]), Decimal(1016))

    def test_prior_spread_preserves_gap_and_does_not_use_future(self):
        entry, rows = price_rows()
        del rows[14]
        rows[13]["spread"] = 400
        value, source_epoch = G.TimestampView(rows).prior_closed_spread(entry)
        self.assertEqual(value, Decimal(400))
        self.assertEqual(source_epoch, entry - 2 * 3600)

    def test_prior_spread_rejects_fractional_points(self):
        entry, rows = price_rows()
        rows[14]["spread"] = 0.5
        with self.assertRaisesRegex(G.GateError, "PRIOR_CLOSED_SPREAD_INVALID"):
            G.TimestampView(rows).prior_closed_spread(entry)

    def test_atr_retains_cross_gap_true_range(self):
        entry, rows = price_rows(gap=True)
        self.assertEqual(G.TimestampView(rows).atr14(entry), Decimal(37) / Decimal(14))

    def test_insufficient_history_not_future_filled(self):
        entry, rows = price_rows()
        with self.assertRaisesRegex(G.GateError, "ATR_HISTORY_INSUFFICIENT"):
            G.TimestampView(rows[1:]).atr14(entry)

    def test_risk_strict_floor_same_volume_and_full_fee(self):
        entry, rows = price_rows()
        result = G.risk_geometry(G.TimestampView(rows), entry, model())
        self.assertEqual(Decimal(result["volume"]), Decimal("1.2"))
        self.assertEqual(Decimal(result["bidStop"]), Decimal(997))
        self.assertEqual(Decimal(result["baselinePlannedRisk"]), Decimal(18))
        self.assertEqual(Decimal(result["stressPlannedRisk"]), Decimal(24))
        self.assertEqual(result["historicalSpreadTiming"], "UNATTESTED")

    def test_minimum_lot_is_never_rounded_up(self):
        entry, rows = price_rows()
        current = model()
        current.update(volume_min=Decimal(2), volume_step=Decimal(1))
        with self.assertRaisesRegex(G.GateError, "STRICT_BUDGET_BELOW_MIN_VOLUME"):
            G.risk_geometry(G.TimestampView(rows), entry, current)

    def test_stop_is_rounded_down_not_nearest(self):
        entry, rows = price_rows(gap=True)
        result = G.risk_geometry(G.TimestampView(rows), entry, model())
        self.assertEqual(Decimal(result["bidStop"]), Decimal(996))

    def test_stop_level_violation_is_rejected(self):
        entry, rows = price_rows()
        current = model()
        current["minimumStopDistance"] = Decimal(4)
        with self.assertRaisesRegex(G.GateError, "STOP_LEVEL_OR_PRICE_INVALID"):
            G.risk_geometry(G.TimestampView(rows), entry, current)

    def test_native_currency_cannot_be_inferred_from_symbol(self):
        contract, native = native_fixture()
        with self.assertRaisesRegex(G.GateError, "VALUATION_CURRENCY_UNVERIFIED"):
            G.native_linear_model(contract, native)
        native["pnlCurrency"] = "ACCOUNT_CURRENCY_UNQUERIED"
        with self.assertRaisesRegex(G.GateError, "VALUATION_CURRENCY_UNVERIFIED"):
            G.native_linear_model(contract, native, currency_attested=True)

    def test_native_tick_valuation_mismatch_rejected(self):
        contract, native = native_fixture()
        result = G.native_linear_model(contract, native, currency_attested=True)
        self.assertEqual(result["lossPerPriceUnitPerLot"], Decimal(1))
        native["sellProfit"] = -20
        with self.assertRaisesRegex(G.GateError, "NATIVE_TICK_VALUATION_MISMATCH"):
            G.native_linear_model(contract, native, currency_attested=True)

    def test_independent_currency_receipt_validates_current_model_only(self):
        value = valuation_fixture()
        history = {"symbolContract": copy.deepcopy(value["symbolContract"])}
        self.assertEqual(G.valuation_model(value, history)["lossPerPriceUnitPerLot"], Decimal(1))
        value["connection"]["accountInfoCalls"] = 2
        with self.assertRaisesRegex(G.GateError, "VALUATION_CALL_SESSION_BOUNDARY"):
            G.valuation_model(value, history)

    def test_failed_mode2_currency_receipt_is_not_silently_accepted(self):
        value = valuation_fixture()
        value.update(accepted=False, status="STOP_CURRENCY_VALUATION_INCOMPLETE")
        value["symbolContract"]["trade_calc_mode"] = 4
        value["modelValidation"].update(valid=False, errors=["LINEAR_CFD_CALC_MODE_2_REQUIRED"])
        history = {"symbolContract": copy.deepcopy(value["symbolContract"])}
        with self.assertRaisesRegex(G.GateError, "VALUATION_RECEIPT_NOT_ACCEPTED"):
            G.valuation_model(value, history)

    def test_exact_mode4_adjudication_preserves_original_failure(self):
        value = mode4_fixture()
        history = {"symbolContract": copy.deepcopy(value["symbolContract"])}
        model = G.valuation_model(value, history, receipt_sha=G.ADJUDICATED_RECEIPT_SHA)
        self.assertTrue(model["offlineMode4Adjudicated"])
        self.assertEqual(model["lossPerPriceUnitPerLot"], Decimal(10))
        self.assertFalse(value["accepted"])
        self.assertEqual(value["modelValidation"]["errors"], ["LINEAR_CFD_CALC_MODE_2_REQUIRED"])

    def test_mode4_adjudication_cannot_bypass_other_failed_receipts(self):
        for change in ("wrong_hash", "extra_error", "wrong_mode", "fake_accepted", "native_mismatch", "wrong_currency"):
            value = mode4_fixture()
            sha = G.ADJUDICATED_RECEIPT_SHA
            if change == "wrong_hash":
                sha = "0" * 64
            elif change == "extra_error":
                value["modelValidation"]["errors"].append("OTHER_FAILURE")
            elif change == "wrong_mode":
                value["symbolContract"]["trade_calc_mode"] = 3
            elif change == "fake_accepted":
                value["accepted"] = True
            elif change == "native_mismatch":
                value["nativeValuation"]["buyProfit"] = -11
            elif change == "wrong_currency":
                value["accountCurrency"] = "EUR"
            history = {"symbolContract": copy.deepcopy(value["symbolContract"])}
            with self.subTest(change=change), self.assertRaises(G.GateError):
                G.valuation_model(value, history, receipt_sha=sha)

    def test_adjudicated_mode4_result_retains_failed_producer_status(self):
        rows = all_calendar_rows(self.calendar)
        saved, valuation = receipt(rows), mode4_fixture()
        saved["symbolContract"] = copy.deepcopy(valuation["symbolContract"])
        with patch.object(G, "price_risk_support", return_value={"passes": True, "outcomeReplay": "NOT_RUN"}):
            result = G.analyze(payload(rows), saved, self.calendar,
                               valuation_loader=lambda: (valuation, {"receiptSha256": G.ADJUDICATED_RECEIPT_SHA}))
        self.assertEqual(result["status"], "PASS_CONDITIONAL_GEOMETRY_ONLY_NO_OUTCOME")
        self.assertFalse(result["valuationProducerAcceptance"])
        self.assertEqual(result["valuationProducerStatus"], "STOP_CURRENCY_VALUATION_INCOMPLETE")
        self.assertEqual(result["valuationProducerModelErrors"], ["LINEAR_CFD_CALC_MODE_2_REQUIRED"])
        self.assertTrue(result["valuationOfflineAdjudication"]["originalProducerFailurePreserved"])
        self.assertFalse(result["promotionEligible"])

    def test_accepted_flag_cannot_replace_own_model_check(self):
        value = valuation_fixture()
        history = {"symbolContract": copy.deepcopy(value["symbolContract"])}
        value["nativeValuation"]["buyProfit"] = -9
        with self.assertRaisesRegex(G.GateError, "NATIVE_TICK_VALUATION_MISMATCH"):
            G.valuation_model(value, history)

    def test_contract_drift_between_captures_is_not_silent(self):
        value = valuation_fixture()
        history = {"symbolContract": copy.deepcopy(value["symbolContract"])}
        history["symbolContract"]["volume_max"] = 9
        with self.assertRaisesRegex(G.GateError, "CURRENT_CONTRACT_DRIFT_VOLUME_MAX"):
            G.valuation_model(value, history)

    def test_currency_loader_failure_keeps_timestamp_counts_and_no_prices(self):
        rows = all_calendar_rows(self.calendar)
        def broken_loader():
            raise G.GateError("VALUATION_RECEIPT_HASH_MISMATCH")
        result = G.analyze(payload(rows), receipt(rows), self.calendar, valuation_loader=broken_loader)
        self.assertEqual(result["status"], "STOP_VALUATION_PROOF_INVALID")
        self.assertEqual(result["timestampSupport"]["supportedCyclesAtLeast3"], 95)
        self.assertEqual(result["priceAccess"], "NOT_RUN")

    def test_conditional_geometry_never_certifies_historical_usd_or_outcome(self):
        rows = all_calendar_rows(self.calendar)
        saved, valuation = receipt(rows), valuation_fixture()
        saved["symbolContract"] = copy.deepcopy(valuation["symbolContract"])
        with patch.object(G, "price_risk_support", return_value={"passes": True, "outcomeReplay": "NOT_RUN"}):
            result = G.analyze(payload(rows), saved, self.calendar,
                               valuation_loader=lambda: (valuation, {"receiptSha256": "0" * 64}))
        self.assertEqual(result["status"], "PASS_CONDITIONAL_GEOMETRY_ONLY_NO_OUTCOME")
        self.assertTrue(result["currentNativePnlCurrencyVerifiedUSD"])
        self.assertFalse(result["currencyRiskCertifiedUSD"])
        self.assertFalse(result["promotionEligible"])
        self.assertFalse(result["outcomePrerequisitesSatisfied"])
        self.assertEqual(result["supersededHarness"]["entryBarSpreadRule"], "INVALID_PIT_NOT_RUN")

    def test_every_control_gets_risk_attempt_no_result_selection(self):
        entry, rows = price_rows()
        support = {"events": [{"date": "2018-01-31", "cycleId": "2018-01", "phase": "2018-2020",
                                "timestampSupported": True, "entryEpoch": entry,
                                "matchedControlDates": ["2018-01-24"]}],
                   "controls": [{"date": "2018-01-24", "timestampSupported": True, "entryEpoch": entry},
                                {"date": "2018-01-17", "timestampSupported": True, "entryEpoch": entry}]}
        with patch.object(G, "risk_geometry", return_value={}) as calculate:
            result = G.price_risk_support(G.TimestampView(rows), support, model())
        self.assertEqual(calculate.call_count, 3)
        self.assertEqual(set(result["attempts"]), {"2018-01-31", "2018-01-24", "2018-01-17"})
        self.assertEqual(result["outcomeReplay"], "NOT_RUN")

    def test_receipt_shape_failure_precedes_timestamp_access(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        broken = receipt(rows)
        broken["finality"]["closedOnly"] = False
        with patch.object(G, "TimestampView", side_effect=AssertionError("INDEX_CALLED")):
            with self.assertRaisesRegex(G.GateError, "CAPTURE_FINALITY_UNVERIFIED"):
                G.analyze(payload(rows), broken, self.calendar)

    def test_no_implicit_currency_override_in_capture(self):
        rows = [PricePoison(sourceEpoch=G.START, time=G.START)]
        broken = receipt(rows)
        broken["nativeValuation"]["pnlCurrency"] = "USD"
        with self.assertRaisesRegex(G.GateError, "CAPTURE_NATIVE_CURRENCY_CONTRACT_CHANGED"):
            G.analyze(payload(rows), broken, self.calendar)

    def test_atomic_publication_is_exclusive_and_complete(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "result.json"
            G.atomic_json(path, {"hello": "world"})
            self.assertEqual(json.loads(path.read_text()), {"hello": "world"})
            self.assertFalse(path.with_name("result.json.pending").exists())
            with self.assertRaisesRegex(G.GateError, "OUTPUT_ALREADY_EXISTS_SINGLE_ATTEMPT"):
                G.atomic_json(path, {"overwrite": True})

    def test_pending_attempt_is_not_resumed(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "result.json"
            path.with_name("result.json.pending").write_bytes(b"partial")
            with self.assertRaisesRegex(G.GateError, "OUTPUT_ALREADY_EXISTS_SINGLE_ATTEMPT"):
                G.atomic_json(path, {"retry": True})


if __name__ == "__main__":
    unittest.main()
