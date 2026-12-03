"""Synthetic-only capture boundary tests; no real MetaTrader5 import or IPC."""
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


MODULE = Path(__file__).resolve().parents[1] / "scripts" / "capture-xauusd-ema50-paper-history-20261017.py"
SPEC = importlib.util.spec_from_file_location("xau_paper_capture_under_test", MODULE)
capture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(capture)
ACQUIRED = datetime(2026, 10, 17, 5, tzinfo=timezone.utc)
PROCESSES = [{"ProcessId": 1234, "ExecutablePath": capture.TERMINAL_PATH},
             {"ProcessId": 5678, "ExecutablePath": r"C:\Program Files\MetaTrader 5\terminal64.exe"}]
PREREG = {"path": str(capture.PREREG), "sha256": capture.PREREG_SHA}


def rate(epoch=None, **changes):
    epoch = int(capture.START.timestamp()) if epoch is None else epoch
    return {"time": epoch, "open": 100.125, "high": 101.25, "low": 99.25, "close": 100.75,
            "tick_volume": 150, "spread": 25, "real_volume": 0, **changes}


class FakeMt5:
    TIMEFRAME_M30 = 30

    def __init__(self, rows=None, initialize_ok=True, terminal_path=None, connected=True,
                 copy_error=False, shutdown_error=False):
        self.rows = [rate(), rate(int(capture.CUTOFF.timestamp()) - 1800)] if rows is None else rows
        self.initialize_ok = initialize_ok
        self.terminal_path = terminal_path or r"C:\Program Files\MetaTrader 5 Paper"
        self.connected = connected
        self.copy_error = copy_error
        self.shutdown_error = shutdown_error
        self.calls = []

    def initialize(self, *args, **kwargs):
        self.calls.append(("initialize", args, kwargs))
        return self.initialize_ok

    def terminal_info(self):
        self.calls.append(("terminal_info",))
        # The fake deliberately contains private/unrequested fields. Only the
        # three explicit public fields may reach disk/stdout.
        return SimpleNamespace(connected=self.connected, build=1234, path=self.terminal_path,
                               login="PRIVATE_LOGIN_SENTINEL", data_path="PRIVATE_DATA_SENTINEL")

    def symbol_info(self, symbol):
        self.calls.append(("symbol_info", symbol))
        return SimpleNamespace(name=symbol, point=0.01, digits=2, trade_contract_size=100,
                               volume_min=0.01, volume_step=0.01, swap_long=-20,
                               bid="CURRENT_BID_SENTINEL", ask="CURRENT_ASK_SENTINEL",
                               last="CURRENT_LAST_SENTINEL", time="CURRENT_TIME_SENTINEL")

    def copy_rates_range(self, *args):
        self.calls.append(("copy_rates_range", *args))
        if self.copy_error:
            raise RuntimeError("server error PRIVATE_LOGIN_SENTINEL")
        return self.rows

    def shutdown(self):
        self.calls.append(("shutdown",))
        if self.shutdown_error:
            raise RuntimeError("private shutdown details")


class CaptureBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "new-capture"
        self.addCleanup(self.temp.cleanup)

    def run_capture(self, api=None, process_reader=None, clock=None):
        api = FakeMt5() if api is None else api
        result = capture.capture_history(api, PREREG, root=self.root,
                                         process_reader=process_reader or (lambda: PROCESSES),
                                         clock=clock or (lambda: ACQUIRED))
        stored = json.loads((self.root / "receipt.json").read_text())
        self.assertEqual(stored, result)
        self.assertLessEqual(sum(p.stat().st_size for p in self.root.iterdir()), capture.MAX_BYTES)
        return api, result

    def test_exact_range_one_connection_and_only_allowed_api_calls(self):
        api, result = self.run_capture()
        self.assertTrue(result["accepted"])
        self.assertEqual([entry[0] for entry in api.calls],
                         ["initialize", "terminal_info", "symbol_info", "copy_rates_range", "shutdown"])
        self.assertEqual(api.calls[0], ("initialize", (capture.TERMINAL_PATH,), {"timeout": 60_000}))
        self.assertEqual(api.calls[3], ("copy_rates_range", "XAUUSD", 30, capture.START, capture.END_INCLUSIVE))
        self.assertEqual(capture.END_INCLUSIVE.year, 2025)
        self.assertEqual(capture.END_INCLUSIVE.isoformat(), "2025-12-31T23:59:59+00:00")

    def test_raw_preserves_original_order_fields_spread_and_source_seconds(self):
        rows = [rate(), rate(int(capture.START.timestamp()) + 1800, spread=31)]
        _, result = self.run_capture(FakeMt5(rows))
        raw_bytes = (self.root / "rates.raw.json").read_bytes()
        raw = json.loads(raw_bytes)
        self.assertEqual(raw["rows"], [{"sourceEpoch": row["time"], **row} for row in rows])
        self.assertEqual(result["raw"]["sha256"], hashlib.sha256(raw_bytes).hexdigest())
        self.assertEqual(result["raw"]["bytes"], len(raw_bytes))
        self.assertEqual(result["validatedRows"], 2)

    def test_current_quotes_and_private_terminal_fields_never_saved(self):
        _, result = self.run_capture()
        contents = "".join(path.read_text() for path in self.root.iterdir())
        for forbidden in ("PRIVATE_LOGIN_SENTINEL", "PRIVATE_DATA_SENTINEL", "CURRENT_BID_SENTINEL",
                          "CURRENT_ASK_SENTINEL", "CURRENT_LAST_SENTINEL", "CURRENT_TIME_SENTINEL"):
            self.assertNotIn(forbidden, contents)
        self.assertEqual(set(result["terminal"]), {"connected", "build", "path"})
        self.assertEqual(set(result["symbolContract"]), set(capture.SYMBOL_FIELDS))

    def test_full_calendar_coverage_is_never_inferred_from_two_rows(self):
        _, result = self.run_capture()
        self.assertFalse(result["coverage"]["calendarChecked"])
        self.assertFalse(result["coverage"]["completeRangeCertified"])
        self.assertTrue(result["coverage"]["strictSnapshotValidationRequired"])

    def test_live_only_or_missing_terminal_rejects_before_initialize_or_writes(self):
        for processes in ([], PROCESSES[1:]):
            api = FakeMt5()
            with self.subTest(processes=processes), self.assertRaisesRegex(ValueError, "EXACT_PAPER_PROCESS_REQUIRED"):
                capture.capture_history(api, PREREG, root=self.root, process_reader=lambda: processes)
            self.assertFalse(self.root.exists())
            self.assertEqual(api.calls, [])

    def test_duplicate_exact_path_processes_reject(self):
        with self.assertRaisesRegex(ValueError, "EXACT_PAPER_PROCESS_REQUIRED"):
            capture.require_running_paper(lambda: [PROCESSES[0], PROCESSES[0]])

    def test_process_change_does_not_initialize_and_keeps_failed_receipt(self):
        iterator = iter([PROCESSES, [{"ProcessId": 999, "ExecutablePath": capture.TERMINAL_PATH}]])
        api, result = self.run_capture(process_reader=lambda: next(iterator))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "PAPER_PROCESS_CHANGED")
        self.assertEqual(api.calls, [])
        self.assertFalse(result["connection"]["shutdownCalled"])

    def test_initialize_failure_calls_shutdown_once_and_keeps_failure(self):
        api, result = self.run_capture(FakeMt5(initialize_ok=False))
        self.assertEqual([row[0] for row in api.calls], ["initialize", "shutdown"])
        self.assertEqual(result["error"], "INITIALIZE_FAILED")
        self.assertTrue(result["connection"]["shutdownSucceeded"])
        self.assertIsNone(result["raw"])

    def test_wrong_attached_path_prevents_symbol_and_history_queries(self):
        api, result = self.run_capture(FakeMt5(terminal_path=r"C:\Program Files\MetaTrader 5"))
        self.assertEqual(result["error"], "ATTACHED_TERMINAL_PATH_MISMATCH")
        self.assertEqual([entry[0] for entry in api.calls], ["initialize", "terminal_info", "shutdown"])

    def test_disconnected_terminal_prevents_history_queries(self):
        api, result = self.run_capture(FakeMt5(connected=False))
        self.assertEqual(result["error"], "TERMINAL_NOT_CONNECTED")
        self.assertNotIn("copy_rates_range", [entry[0] for entry in api.calls])

    def test_history_failure_does_not_retry_and_sanitizes_exception_details(self):
        api, result = self.run_capture(FakeMt5(copy_error=True))
        self.assertEqual(sum(call[0] == "copy_rates_range" for call in api.calls), 1)
        self.assertEqual(result["error"], "CAPTURE_EXCEPTION")
        self.assertTrue(result["connection"]["shutdownSucceeded"])
        self.assertNotIn("PRIVATE_LOGIN_SENTINEL", (self.root / "receipt.json").read_text())

    def test_shutdown_failure_disallows_accepted_data(self):
        _, result = self.run_capture(FakeMt5(shutdown_error=True))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "SHUTDOWN_FAILED")
        self.assertTrue(result["connection"]["shutdownCalled"])
        self.assertFalse(result["connection"]["shutdownSucceeded"])

    def test_empty_or_none_rates_leave_raw_and_failed_receipt(self):
        _, result = self.run_capture(FakeMt5([]))
        self.assertFalse(result["accepted"])
        self.assertFalse(result["finality"]["closedOnly"])
        self.assertEqual(json.loads((self.root / "rates.raw.json").read_text())["rows"], [])

    def test_2026_bar_is_retained_but_never_accepted(self):
        bad_row = rate(int(capture.CUTOFF.timestamp()))
        _, result = self.run_capture(FakeMt5([bad_row]))
        self.assertFalse(result["accepted"])
        self.assertFalse(result["finality"]["closedOnly"])
        self.assertEqual(result["validatedRows"], 0)
        self.assertEqual(json.loads((self.root / "rates.raw.json").read_text())["rows"][0]["time"], bad_row["time"])

    def test_unclosed_at_acquisition_fails_even_when_before_2026(self):
        acquisition = datetime(2024, 12, 1, 0, 29, 59, tzinfo=timezone.utc)
        _, result = self.run_capture(FakeMt5([rate()]), clock=lambda: acquisition)
        self.assertFalse(result["finality"]["closedOnly"])
        self.assertFalse(result["accepted"])

    def test_nonfinite_prices_preserved_as_source_tags_and_rejected(self):
        _, result = self.run_capture(FakeMt5([rate(close=float("nan"))]))
        self.assertFalse(result["accepted"])
        raw = json.loads((self.root / "rates.raw.json").read_text())
        self.assertEqual(raw["rows"][0]["close"], {"sourceNonFiniteFloat": "nan"})

    def test_bad_ohlc_and_unsorted_input_are_not_repaired(self):
        rows = [rate(int(capture.START.timestamp()) + 1800), rate(high=99)]
        _, result = self.run_capture(FakeMt5(rows))
        self.assertFalse(result["accepted"])
        raw = json.loads((self.root / "rates.raw.json").read_text())
        self.assertEqual([row["time"] for row in raw["rows"]], [row["time"] for row in rows])
        codes = {error["code"] for error in result["quality"]["errors"]}
        self.assertIn("OHLC_GEOMETRY", codes)
        self.assertIn("SOURCE_EPOCH_ORDER_OR_DUPLICATE", codes)

    def test_raw_cap_retains_partial_bytes_and_receipt_without_retry(self):
        with patch.object(capture, "RAW_LIMIT", 50):
            api, result = self.run_capture()
        self.assertEqual(result["error"], "RAW_OUTPUT_BYTE_CAP")
        self.assertFalse(result["raw"]["complete"])
        self.assertEqual((self.root / "rates.raw.json").stat().st_size, 50)
        self.assertEqual(sum(call[0] == "copy_rates_range" for call in api.calls), 1)
        self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_existing_output_root_never_overwritten(self):
        self.root.mkdir()
        sentinel = self.root / "sentinel"
        sentinel.write_text("keep")
        api = FakeMt5()
        with self.assertRaises(FileExistsError):
            capture.capture_history(api, PREREG, root=self.root, process_reader=lambda: PROCESSES)
        self.assertEqual(sentinel.read_text(), "keep")
        self.assertEqual(api.calls, [])

    def test_windows_reparse_ancestor_is_rejected_without_os_link_privilege(self):
        fake_stat = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755,
                                    st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake_stat):
            with self.assertRaisesRegex(ValueError, "OUTPUT_REPARSE_POINT"):
                capture.ExclusiveCaptureWriter(self.root)

    def test_path_traversal_output_name_is_rejected(self):
        writer = capture.ExclusiveCaptureWriter(self.root)
        with self.assertRaisesRegex(ValueError, "OUTPUT_NAME_SCOPE"):
            writer.write_json("../outside.json", {})


class PureGateTests(unittest.TestCase):
    def test_bad_row_contracts_fail_closed(self):
        for changes, code in [({"time": True}, "SOURCE_EPOCH_INTEGER"),
                              ({"time": int(capture.START.timestamp()) + 1}, "M30_ALIGNMENT"),
                              ({"spread": -1}, "INTEGER_NONNEGATIVE_SPREAD"),
                              ({"tick_volume": 1.5}, "INTEGER_NONNEGATIVE_TICK_VOLUME"),
                              ({"open": 0}, "OHLC_FINITE_POSITIVE")]:
            with self.subTest(changes=changes):
                payload = capture.make_raw_payload([rate(**changes)], ACQUIRED)
                result = capture.inspect_rows(payload["rows"], ACQUIRED)
                self.assertFalse(result["quality"]["valid"])
                self.assertIn(code, {item["code"] for item in result["quality"]["errors"]})

    def test_duplicate_epochs_are_rejected_without_deduplication(self):
        payload = capture.make_raw_payload([rate(), rate()], ACQUIRED)
        result = capture.inspect_rows(payload["rows"], ACQUIRED)
        self.assertEqual(result["rowCount"], 2)
        self.assertFalse(result["quality"]["valid"])

    def test_last_allowed_m30_is_closed_at_cutoff(self):
        payload = capture.make_raw_payload([rate(int(capture.CUTOFF.timestamp()) - 1800)], ACQUIRED)
        result = capture.inspect_rows(payload["rows"], ACQUIRED)
        self.assertTrue(result["quality"]["valid"])
        self.assertTrue(result["finality"]["closedOnly"])
        self.assertEqual(result["bounds"]["maxRowCloseEpoch"], int(capture.CUTOFF.timestamp()))

    def test_wrong_prereg_hash_rejected_before_read(self):
        with patch.object(Path, "read_bytes", side_effect=AssertionError("must not read")):
            with self.assertRaisesRegex(ValueError, "PREREG_HASH_ARGUMENT"):
                capture.verify_prereg("0" * 64)

    def test_prereg_hash_rechecks_actual_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "prereg.md"
            body = b"synthetic frozen preregistration"
            file.write_bytes(body)
            digest = hashlib.sha256(body).hexdigest()
            with patch.object(capture, "PREREG", file), patch.object(capture, "PREREG_SHA", digest):
                self.assertEqual(capture.verify_prereg(digest)["sha256"], digest)
                file.write_bytes(body + b" drift")
                with self.assertRaisesRegex(ValueError, "PREREG_CONTENT_CHANGED"):
                    capture.verify_prereg(digest)


if __name__ == "__main__":
    unittest.main()
