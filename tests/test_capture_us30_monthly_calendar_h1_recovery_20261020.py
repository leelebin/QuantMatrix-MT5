"""Pure/mocked US30 capture checks: never import MT5 or connect a terminal."""
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "capture-us30-monthly-calendar-h1-recovery-20261020.py"
SPEC = importlib.util.spec_from_file_location("us30_calendar_capture_recovery_test_target", MODULE)
capture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(capture)
ACQUIRED = datetime(2026, 10, 20, 1, tzinfo=timezone.utc)
PROCESSES = [{"ProcessId": 1234, "ExecutablePath": capture.TERMINAL_PATH},
             {"ProcessId": 5678, "ExecutablePath": r"C:\Program Files\MetaTrader 5\terminal64.exe"}]
PREREG = {"path": str(capture.PREREG), "sha256": "a" * 64}
SOURCES = {"captureScript": {"path": "synthetic_script", "sha256": "b" * 64},
           "syntheticTests": {"path": "synthetic_tests", "sha256": "c" * 64}}


def rate(epoch=None, **changes):
    epoch = int(capture.START.timestamp()) if epoch is None else epoch
    return {"time": epoch, "open": 40000.125, "high": 40101.25, "low": 39900.25,
            "close": 40050.75, "tick_volume": 150, "spread": 25, "real_volume": 0, **changes}


class FakeMt5:
    TIMEFRAME_H1 = 16385
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1

    def __init__(self, rows=None, initialize_ok=True, connected=True, terminal_path=None,
                 copy_error=False, shutdown_error=False, native_returns=(-10.0, -10.0)):
        self.rows = [rate(), rate(int(capture.CUTOFF.timestamp()) - 3600)] if rows is None else rows
        self.initialize_ok = initialize_ok
        self.connected = connected
        self.terminal_path = terminal_path or r"C:\Program Files\MetaTrader 5 Paper"
        self.copy_error = copy_error
        self.shutdown_error = shutdown_error
        self.native_returns = iter(native_returns)
        self.calls = []

    def initialize(self, *args, **kwargs):
        self.calls.append(("initialize", args, kwargs))
        return self.initialize_ok

    def terminal_info(self):
        self.calls.append(("terminal_info",))
        return SimpleNamespace(connected=self.connected, build=1234, path=self.terminal_path,
                               login="PRIVATE_LOGIN_SENTINEL", data_path="PRIVATE_DATA_SENTINEL")

    def symbol_info(self, symbol):
        self.calls.append(("symbol_info", symbol))
        return SimpleNamespace(name=symbol, point=0.1, digits=1, trade_contract_size=1,
                               volume_min=0.1, volume_step=0.1, swap_long=-20,
                               bid="CURRENT_BID_SENTINEL", ask="CURRENT_ASK_SENTINEL",
                               last="CURRENT_LAST_SENTINEL", time="CURRENT_TIME_SENTINEL")

    def copy_rates_range(self, *args):
        self.calls.append(("copy_rates_range", *args))
        if self.copy_error:
            raise RuntimeError("private account error PRIVATE_LOGIN_SENTINEL")
        return self.rows

    def order_calc_profit(self, *args):
        self.calls.append(("order_calc_profit", *args))
        value = next(self.native_returns)
        if isinstance(value, Exception):
            raise value
        return value

    def shutdown(self):
        self.calls.append(("shutdown",))
        if self.shutdown_error:
            raise RuntimeError("private shutdown details")


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "capture"
        self.addCleanup(self.temp.cleanup)
        self.intent = capture.make_intent(1234, PREREG, SOURCES, clock=lambda: ACQUIRED)

    def writer(self):
        writer = capture.ExclusiveCaptureWriter(self.root)
        writer.write_json("intent.json", self.intent)
        return writer

    def run_worker(self, api=None, process_reader=None, source_reader=None, clock=None):
        api = api or FakeMt5()
        writer = self.writer()
        result = capture.capture_worker(api, self.intent, writer,
                                         process_reader=process_reader or (lambda: PROCESSES),
                                         source_reader=source_reader or (lambda: SOURCES),
                                         clock=clock or (lambda: ACQUIRED))
        writer.refresh_used()
        self.assertLessEqual(writer.used, capture.MAX_BYTES)
        return api, result, writer

    def test_exact_only_api_calls_one_copy_and_no_2026_requested(self):
        api, result, _ = self.run_worker()
        self.assertTrue(result["accepted"])
        self.assertEqual([entry[0] for entry in api.calls], ["initialize", "terminal_info", "symbol_info",
                         "copy_rates_range", "order_calc_profit", "order_calc_profit", "shutdown"])
        self.assertEqual(api.calls[0], ("initialize", (capture.TERMINAL_PATH,), {"timeout": 60_000}))
        self.assertEqual(api.calls[3], ("copy_rates_range", "US30", 16385, capture.START, capture.END_INCLUSIVE))
        self.assertEqual(capture.START.isoformat(), "2018-01-01T00:00:00+00:00")
        self.assertEqual(capture.END_INCLUSIVE.isoformat(), "2025-12-31T23:59:59+00:00")
        self.assertEqual(result["connection"]["copyRatesCalls"], 1)

    def test_native_calculations_use_only_fixed_minlot_stops_no_account_query(self):
        api, result, _ = self.run_worker()
        self.assertEqual(api.calls[4:6], [("order_calc_profit", 0, "US30", 0.1, 40000, 39900),
                                         ("order_calc_profit", 1, "US30", 0.1, 40000, 40100)])
        native = result["nativeValuation"]
        self.assertEqual(native["status"], "PASS_CURRENT_NATIVE_FIXED_STOP_CALC_ONLY")
        self.assertEqual(native["buyRiskPerPriceUnitAtMinVolume"], 0.1)
        self.assertEqual(native["pnlCurrency"], "ACCOUNT_CURRENCY_UNQUERIED")
        self.assertEqual(native["historicalApplicability"], "UNATTESTED")

    def test_unavailable_native_profit_is_not_invented_and_not_retried(self):
        api, result, _ = self.run_worker(FakeMt5(native_returns=(None, ValueError("private"))))
        self.assertTrue(result["accepted"])
        self.assertEqual(result["nativeValuation"]["status"], "NOT_OBTAINED")
        self.assertIsNone(result["nativeValuation"]["buyProfit"])
        self.assertIsNone(result["nativeValuation"]["sellProfit"])
        self.assertEqual(sum(row[0] == "order_calc_profit" for row in api.calls), 2)

    def test_whitelist_excludes_current_quotes_and_private_terminal_fields(self):
        _, result, _ = self.run_worker()
        text = json.dumps(result)
        for sentinel in ("PRIVATE_LOGIN_SENTINEL", "PRIVATE_DATA_SENTINEL", "CURRENT_BID_SENTINEL",
                         "CURRENT_ASK_SENTINEL", "CURRENT_LAST_SENTINEL", "CURRENT_TIME_SENTINEL"):
            self.assertNotIn(sentinel, text)
        self.assertEqual(set(result["terminal"]), {"connected", "build", "path"})
        self.assertEqual(set(result["symbolContract"]), set(capture.SYMBOL_FIELDS))

    def test_raw_keeps_source_epochs_original_ohlc_spread_and_order(self):
        rows = [rate(), rate(int(capture.START.timestamp()) + 3600, spread=31)]
        _, result, _ = self.run_worker(FakeMt5(rows))
        raw_bytes = (self.root / "rates.raw.json").read_bytes()
        raw = json.loads(raw_bytes)
        self.assertEqual(raw["rows"], [{"sourceEpoch": row["time"], **row} for row in rows])
        self.assertEqual(result["raw"]["sha256"], hashlib.sha256(raw_bytes).hexdigest())
        self.assertEqual(result["raw"]["bytes"], len(raw_bytes))
        self.assertEqual(raw["timeframe"], "H1")

    def test_no_full_calendar_or_historical_contract_claim_from_valid_rows(self):
        _, result, _ = self.run_worker()
        self.assertFalse(result["coverage"]["calendarChecked"])
        self.assertFalse(result["coverage"]["completeRangeCertified"])
        self.assertEqual(result["historicalContractApplicability"], "UNATTESTED")

    def test_missing_primary_or_updater_processes_cannot_initialize(self):
        for processes in ([], PROCESSES[1:], [{"ProcessId": 1, "ExecutablePath":
                                              r"C:\Program Files\MetaTrader 5 Paper\liveupdate\terminal64.exe"}]):
            with self.subTest(processes=processes):
                api = FakeMt5()
                writer = self.writer()
                result = capture.capture_worker(api, self.intent, writer, process_reader=lambda: processes,
                                                 source_reader=lambda: SOURCES, clock=lambda: ACQUIRED)
                self.assertFalse(result["accepted"])
                self.assertEqual(api.calls, [])
                # Each subcase owns an independent temp root, with no deletion.
                self.root = Path(self.temp.name) / ("capture-" + str(len(list(Path(self.temp.name).iterdir()))))

    def test_duplicate_exact_path_or_changed_pid_is_rejected(self):
        for processes in ([PROCESSES[0], PROCESSES[0]],
                          [{"ProcessId": 999, "ExecutablePath": capture.TERMINAL_PATH}]):
            with self.subTest(processes=processes):
                with self.assertRaises(ValueError) if len(processes) == 2 else self.subTest():
                    process_id = capture.require_running_paper(lambda: processes)
                    self.assertNotEqual(process_id, self.intent["processId"])

    def test_initialize_failure_shutdown_is_still_attempted_once(self):
        api, result, _ = self.run_worker(FakeMt5(initialize_ok=False))
        self.assertEqual([row[0] for row in api.calls], ["initialize", "shutdown"])
        self.assertEqual(result["error"], "INITIALIZE_FAILED")
        self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_wrong_terminal_path_prevents_symbol_history_and_native_queries(self):
        api, result, _ = self.run_worker(FakeMt5(terminal_path=r"C:\Program Files\MetaTrader 5"))
        self.assertEqual(result["error"], "ATTACHED_TERMINAL_PATH_MISMATCH")
        self.assertEqual([row[0] for row in api.calls], ["initialize", "terminal_info", "shutdown"])

    def test_history_failure_sanitized_no_retry_and_finally_shutdown(self):
        api, result, _ = self.run_worker(FakeMt5(copy_error=True))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "CAPTURE_EXCEPTION")
        self.assertNotIn("PRIVATE_LOGIN_SENTINEL", json.dumps(result))
        self.assertTrue(result["connection"]["shutdownSucceeded"])
        self.assertEqual(sum(call[0] == "copy_rates_range" for call in api.calls), 1)

    def test_shutdown_failure_prevents_acceptance(self):
        _, result, _ = self.run_worker(FakeMt5(shutdown_error=True))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "SHUTDOWN_FAILED")

    def test_2026_bar_and_open_acquisition_bar_reject_without_deletion(self):
        row = rate(int(capture.CUTOFF.timestamp()))
        _, result, _ = self.run_worker(FakeMt5([row]))
        self.assertFalse(result["accepted"])
        self.assertFalse(result["finality"]["closedOnly"])
        self.assertEqual(json.loads((self.root / "rates.raw.json").read_text())["rows"][0]["time"], row["time"])

    def test_unclosed_relative_to_acquisition_is_rejected(self):
        _, result, _ = self.run_worker(FakeMt5([rate()]), clock=lambda: capture.START)
        self.assertFalse(result["accepted"])
        self.assertFalse(result["finality"]["closedOnly"])

    def test_empty_input_retains_raw_and_failure(self):
        _, result, _ = self.run_worker(FakeMt5([]))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["quality"]["errors"], [{"index": None, "code": "EMPTY_RATES"}])
        self.assertEqual(json.loads((self.root / "rates.raw.json").read_text())["rows"], [])

    def test_nonfinite_bad_shape_duplicate_and_offgrid_are_never_repaired(self):
        rows = [rate(close=float("nan")), rate(high=39000), rate(int(capture.START.timestamp()) + 1)]
        _, result, _ = self.run_worker(FakeMt5(rows))
        self.assertFalse(result["accepted"])
        codes = {item["code"] for item in result["quality"]["errors"]}
        self.assertTrue({"OHLC_FINITE_POSITIVE", "OHLC_GEOMETRY", "SOURCE_EPOCH_ORDER_OR_DUPLICATE",
                         "H1_ALIGNMENT"}.issubset(codes))
        raw = json.loads((self.root / "rates.raw.json").read_text())
        self.assertEqual(raw["rows"][0]["close"], {"sourceNonFiniteFloat": "nan"})

    def test_raw_byte_cap_preserves_partial_file_and_always_shuts_down(self):
        with patch.object(capture, "RAW_LIMIT", 50):
            api, result, _ = self.run_worker()
        self.assertEqual(result["error"], "RAW_OUTPUT_BYTE_CAP")
        self.assertFalse(result["raw"]["complete"])
        self.assertEqual((self.root / "rates.raw.json").stat().st_size, 50)
        self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_source_drift_before_or_during_capture_rejects(self):
        api, result, _ = self.run_worker(source_reader=lambda: {})
        self.assertEqual(result["error"], "SOURCE_DRIFT_BEFORE_CAPTURE")
        self.assertEqual(api.calls, [])

    def test_source_drift_after_rows_does_not_accept_or_remove_raw(self):
        versions = iter([SOURCES, {}])
        _, result, _ = self.run_worker(source_reader=lambda: next(versions))
        self.assertEqual(result["error"], "SOURCE_DRIFT_DURING_CAPTURE")
        self.assertFalse(result["accepted"])
        self.assertTrue((self.root / "rates.raw.json").exists())

    def test_supervisor_deadline_preserves_raw_and_shutdown_unknown(self):
        writer = self.writer()
        writer.write_json("rates.raw.json", {"partialSynthetic": True})
        def timed_out(command, **kwargs):
            self.assertEqual(kwargs["timeout"], 120)
            self.assertEqual(command[0], capture.sys.executable)
            self.assertEqual(command[2], str(MODULE.resolve()))
            self.assertIn("--worker", command)
            raise subprocess.TimeoutExpired(command, 120)
        result = capture.supervise_capture(self.intent, writer, runner=timed_out)
        self.assertEqual(result["status"], "STOP_WORKER_TIMEOUT")
        self.assertTrue(result["deadline"]["exceeded"])
        self.assertIsNone(result["connection"]["initializeCalls"])
        self.assertFalse(result["connection"]["shutdownConfirmed"])
        self.assertFalse(result["raw"]["complete"])
        self.assertTrue((self.root / "receipt.json").exists())

    def test_supervisor_accepts_only_identity_and_source_locked_worker_receipt(self):
        writer = self.writer()
        receipt = capture.initial_receipt(self.intent)
        completed = SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
        with patch.object(capture, "source_hashes", return_value=SOURCES):
            result = capture.supervise_capture(self.intent, writer, runner=lambda *args, **kwargs: completed)
        self.assertEqual(result["identity"], capture.IDENTITY)
        self.assertEqual(json.loads((self.root / "receipt.json").read_text()), result)

    def test_bad_worker_stdout_stops_without_outputting_private_text(self):
        writer = self.writer()
        completed = SimpleNamespace(returncode=1, stdout="PRIVATE_LOGIN_SENTINEL", stderr="private")
        result = capture.supervise_capture(self.intent, writer, runner=lambda *args, **kwargs: completed)
        self.assertEqual(result["status"], "STOP_WORKER_RESULT_INVALID")
        self.assertNotIn("PRIVATE_LOGIN_SENTINEL", json.dumps(result))

    def test_output_existing_root_and_path_escape_fail_closed(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError):
            capture.ExclusiveCaptureWriter(self.root)
        with self.assertRaisesRegex(ValueError, "OUTPUT_NAME_SCOPE"):
            writer.write_json("../outside.json", {})
        with self.assertRaises(FileExistsError):
            writer.write_json("intent.json", {})

    def test_reparse_ancestor_is_rejected(self):
        fake = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755,
                               st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake):
            with self.assertRaisesRegex(ValueError, "OUTPUT_REPARSE_POINT"):
                capture.ExclusiveCaptureWriter(self.root)

    def test_budget_and_cutoff_constants_are_fixed(self):
        self.assertEqual(capture.MAX_BYTES, 33_554_432)
        self.assertEqual(capture.REMAINING_AFTER_RESERVATION, 1_593_152_354)
        self.assertEqual(capture.requested()["intervalSeconds"], 3600)
        self.assertEqual(capture.requested()["cutoffExclusiveEpoch"], 1767225600)

    def test_prereg_sha_argument_and_bytes_are_checked(self):
        with self.assertRaisesRegex(ValueError, "PREREG_HASH_ARGUMENT"):
            capture.verify_prereg("0" * 64)
        file = Path(self.temp.name) / "prereg.md"
        body = b"synthetic frozen contract"
        file.write_bytes(body)
        digest = hashlib.sha256(body).hexdigest()
        with patch.object(capture, "PREREG", file), patch.object(capture, "PREREG_SHA", digest):
            self.assertEqual(capture.verify_prereg(digest)["sha256"], digest)
            file.write_bytes(body + b" changed")
            with self.assertRaisesRegex(ValueError, "PREREG_CONTENT_CHANGED"):
                capture.verify_prereg(digest)

    def test_recovery_has_separate_identity_path_and_unchanged_predecessor(self):
        self.assertEqual(capture.IDENTITY, "US30_MONTHLY_CALENDAR_H1_RECOVERY_20261020_V1")
        self.assertTrue(str(capture.ROOT).endswith("us30-monthly-calendar-h1-20261020-recovery"))
        self.assertEqual(capture.PREDECESSOR_IDENTITY, "US30_MONTHLY_CALENDAR_H1_CAPTURE_20261020_V1")
        self.assertEqual(hashlib.sha256(capture.PREDECESSOR_SCRIPT.read_bytes()).hexdigest(), capture.PREDECESSOR_SCRIPT_SHA)
        self.assertEqual(capture.PREDECESSOR_SCRIPT_SHA, "e4900f3062bd9efbc1a4b950ce51decaf132a6906208663346bad35065f53ca8")
        self.assertEqual(capture.WORKER_DEADLINE_SECONDS, 120)
        self.assertEqual(capture.INITIALIZE_TIMEOUT_MS, 60_000)
        self.assertEqual(self.intent["acquisitionRecovery"]["candidateRulesChanged"], False)

    def test_append_only_stage_log_has_only_fixed_stage_and_time_no_market_or_account(self):
        _, result, writer = self.run_worker()
        self.assertTrue(result["accepted"])
        stage_path = self.root / "stage.jsonl"
        before = stage_path.read_bytes()
        rows = [json.loads(line) for line in before.splitlines()]
        names = [row["stage"] for row in rows]
        for name in ["initialize_start", "initialize_return", "copy_rates_start", "copy_rates_return",
                     "raw_write_start", "raw_write_return", "row_inspection_start", "row_inspection_return",
                     "buy_valuation_start", "buy_valuation_return", "sell_valuation_start", "sell_valuation_return",
                     "shutdown_start", "shutdown_return"]:
            self.assertIn(name, names)
        for first, second in [("initialize_start", "initialize_return"), ("copy_rates_start", "copy_rates_return"),
                              ("row_inspection_start", "row_inspection_return"), ("shutdown_start", "shutdown_return")]:
            self.assertLess(names.index(first), names.index(second))
        self.assertTrue(all(set(row) == {"timeUtc", "stage"} for row in rows))
        self.assertNotIn(b"40000", before)
        self.assertNotIn(b"PRIVATE", before)
        writer.stage("supervisor_receipt_ready", clock=lambda: ACQUIRED)
        self.assertTrue(stage_path.read_bytes().startswith(before))
        self.assertGreater(stage_path.stat().st_size, len(before))
        with self.assertRaisesRegex(ValueError, "STAGE_NAME_SCOPE"):
            writer.stage("PRIVATE_ACCOUNT_OR_PRICE")

    def test_worker_pristine_state_allows_only_intent_and_stage_before_raw(self):
        writer = self.writer()
        writer.stage("supervisor_ready", clock=lambda: ACQUIRED)
        capture.ExclusiveCaptureWriter(self.root, existing_authorized=True)
        writer.write_json("rates.raw.json", {"synthetic": True})
        with self.assertRaisesRegex(ValueError, "WORKER_OUTPUT_NOT_PRISTINE"):
            capture.ExclusiveCaptureWriter(self.root, existing_authorized=True)

    def test_stage_bytes_share_the_same_total_cap(self):
        writer = self.writer()
        writer.refresh_used()
        with patch.object(capture, "MAX_BYTES", writer.used + 1):
            with self.assertRaisesRegex(ValueError, "TOTAL_OUTPUT_BYTE_CAP"):
                writer.stage("supervisor_ready", clock=lambda: ACQUIRED)


if __name__ == "__main__":
    unittest.main()
