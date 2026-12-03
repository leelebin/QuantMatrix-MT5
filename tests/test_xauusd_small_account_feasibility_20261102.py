"""Pure controls: no terminal, runtime database, source data or market reads."""
from copy import deepcopy
from decimal import Decimal
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/audit-xauusd-small-account-feasibility-20261102.py"
loader = importlib.util.spec_from_file_location("xau_feasibility", SCRIPT)
audit = importlib.util.module_from_spec(loader)
loader.loader.exec_module(audit)


def source_spec():
    return {"name": "XAUUSD", "currency_profit": "USD", "volume_min": 0.01,
            "volume_step": 0.01, "volume_max": 500, "trade_tick_size": 0.01,
            "trade_tick_value": 1, "trade_tick_value_profit": 1,
            "trade_tick_value_loss": 1, "trade_contract_size": 100,
            "swap_mode": 0, "swap_long": -5.83, "swap_short": -2.65}


def trade(side="BUY", distance="10"):
    opening = Decimal("3000")
    stop = opening - Decimal(distance) if side == "BUY" else opening + Decimal(distance)
    return {"symbol": "XAUUSD", "entryTime": "2025-06-03T12:00:00Z", "side": side,
            "entryPrice": str(opening), "originalSl": str(stop), "sl": str(opening)}


class FeasibilityControls(unittest.TestCase):
    def setUp(self):
        self.spec = audit.validate_spec(source_spec())

    def test_minimum_lot_is_never_forced_above_budget(self):
        result = audit.trade_projection(trade(distance="10"), self.spec)
        self.assertEqual(result["minimumLotStopRiskUsdProjection"], Decimal("10"))
        self.assertEqual(result["strictLotAt250StopOnlyBudget"], 0)
        self.assertFalse(result["fitsStopOnlyBudget"])

    def test_initial_stop_is_used_even_when_final_stop_is_breakeven(self):
        result = audit.trade_projection(trade(distance="10"), self.spec)
        self.assertEqual(result["stopDistance"], Decimal("10"))
        altered = trade(); del altered["originalSl"]
        with self.assertRaisesRegex(ValueError, "originalSl"):
            audit.trade_projection(altered, self.spec)

    def test_buy_and_sell_have_symmetric_initial_stop_risk(self):
        buy = audit.trade_projection(trade("BUY", "8.25"), self.spec)
        sell = audit.trade_projection(trade("SELL", "8.25"), self.spec)
        self.assertEqual(buy["minimumLotStopRiskUsdProjection"], sell["minimumLotStopRiskUsdProjection"])

    def test_exact_budget_boundary_is_permitted_for_stop_only_arithmetic(self):
        result = audit.trade_projection(trade(distance="2.5"), self.spec)
        self.assertTrue(result["fitsStopOnlyBudget"])
        self.assertEqual(result["strictLotAt250StopOnlyBudget"], Decimal("0.01"))
        self.assertEqual(result["arithmeticBalanceAtHalfPercentExcludingFees"], 500)

    def test_one_fraction_above_boundary_does_not_round_to_minimum(self):
        result = audit.trade_projection(trade(distance="2.5000001"), self.spec)
        self.assertFalse(result["fitsStopOnlyBudget"])
        self.assertEqual(result["strictLotAt250StopOnlyBudget"], 0)

    def test_legal_lots_are_floored_and_capped(self):
        result = audit.trade_projection(trade(distance="0.6"), self.spec)
        self.assertEqual(result["strictLotAt250StopOnlyBudget"], Decimal("0.04"))
        small_max = source_spec(); small_max["volume_max"] = "0.02"
        result = audit.trade_projection(trade(distance="0.6"), audit.validate_spec(small_max))
        self.assertEqual(result["strictLotAt250StopOnlyBudget"], Decimal("0.02"))

    def test_invalid_numeric_fields_fail_closed(self):
        for value in [None, True, False, "", "nan", "Infinity", float("nan"), 0, -1]:
            with self.subTest(value=value):
                source = source_spec(); source["trade_tick_size"] = value
                with self.assertRaisesRegex(ValueError, "INVALID_NUMERIC"):
                    audit.validate_spec(source)

    def test_asymmetric_currency_and_volume_grid_fail_closed(self):
        for key, value, code in [("currency_profit", "EUR", "USD_PROFIT"),
                                 ("trade_tick_value_loss", 2, "ASYMMETRIC"),
                                 ("volume_min", "0.015", "VOLUME_GRID"),
                                 ("trade_contract_size", 10, "PROJECTION_INCONSISTENT")]:
            with self.subTest(key=key):
                source = source_spec(); source[key] = value
                with self.assertRaisesRegex(ValueError, code):
                    audit.validate_spec(source)

    def test_protective_geometry_and_scope_are_enforced(self):
        for key, value, code in [("originalSl", "3001", "GEOMETRY"),
                                 ("symbol", "US30", "SYMBOL"),
                                 ("side", "NONE", "SIDE"),
                                 ("entryTime", "2026-01-01T00:00:00Z", "ONLY_EXPOSED"),
                                 ("entryTime", "2025-06-03T12:00:00", "ONLY_EXPOSED")]:
            with self.subTest(key=key):
                row = trade(); row[key] = value
                with self.assertRaisesRegex(ValueError, code):
                    audit.trade_projection(row, self.spec)

    def test_quantile_uses_preregistered_nearest_rank_without_interpolation(self):
        values = [Decimal("4"), Decimal("1"), Decimal("3"), Decimal("2")]
        self.assertEqual(audit.quantile(values, Decimal("0.5")), 2)
        self.assertEqual(audit.quantile(values, Decimal("0.9")), 4)
        with self.assertRaisesRegex(ValueError, "QUANTILE"):
            audit.quantile([], Decimal("0.5"))

    def test_hash_mismatch_blocks_even_valid_json(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "source.json"
            raw = b'{"verified":true}'
            path.write_bytes(raw)
            value, receipt = audit.read_pinned(path, hashlib.sha256(raw).hexdigest())
            self.assertTrue(value["verified"])
            self.assertEqual(receipt["bytes"], len(raw))
            path.write_bytes(b'{"verified":false}')
            with self.assertRaisesRegex(ValueError, "HASH_MISMATCH"):
                audit.read_pinned(path, hashlib.sha256(raw).hexdigest())

    def make_sources(self):
        spec = source_spec()
        summary = {"verdict": "NO_ACCEPTED_EDGE", "scenarios": {
            name: {"summary": {"trades": 1}} for name in ("baseline", "stress")}}
        result = {"verdict": "NO_ACCEPTED_EDGE", "currentCaptureSpecsDiagnosticOnly": spec,
                  "results": {name: {"trades": [trade(distance="2.5")]} for name in ("baseline", "stress")}}
        receipt = {"accepted": True, "symbol": "XAUUSD", "symbolContract": spec,
                   "acquiredAtUtc": "2026-10-17T20:00:00Z"}
        return summary, result, receipt

    def test_a_stop_fit_cannot_turn_unknown_full_costs_into_pass(self):
        report, rows = audit.analyze(*self.make_sources())
        self.assertEqual(len(rows), 2)
        self.assertEqual(report["cohorts"]["baseline"]["fitsFixed250StopOnlyBudget"], 1)
        self.assertEqual(report["cohorts"]["baseline"]["fullCostFeasibility"], "UNVERIFIED")
        self.assertEqual(report["costEvidence"]["financing"], "UNVERIFIED")
        self.assertEqual(report["costEvidence"]["commission"], "UNVERIFIED")
        self.assertTrue(report["stage1Status"].startswith("BLOCKED"))
        self.assertEqual(report["realOrders"], 0)
        self.assertEqual(report["marketSimulationsRun"], 0)

    def test_source_cohort_count_and_spec_drift_are_rejected(self):
        summary, result, receipt = self.make_sources()
        result["results"]["baseline"]["trades"] = []
        with self.assertRaisesRegex(ValueError, "COHORT_COUNT"):
            audit.analyze(summary, result, receipt)
        summary, result, receipt = self.make_sources()
        result["currentCaptureSpecsDiagnosticOnly"] = deepcopy(receipt["symbolContract"])
        result["currentCaptureSpecsDiagnosticOnly"]["volume_min"] = 0.1
        with self.assertRaisesRegex(ValueError, "SPEC_IDENTITY_DRIFT"):
            audit.analyze(summary, result, receipt)


if __name__ == "__main__":
    unittest.main()
