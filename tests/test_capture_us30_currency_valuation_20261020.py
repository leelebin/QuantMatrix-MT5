"""Synthetic currency-only account guard; no real MT5 import, IPC or quotes."""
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

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "capture-us30-currency-valuation-20261020.py"
SPEC = importlib.util.spec_from_file_location("currency_capture_test_target", MODULE)
capture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(capture)
STAMP = datetime(2026, 10, 21, 1, tzinfo=timezone.utc)
PROCESSES = [{"ProcessId": 1234, "ExecutablePath": capture.TERMINAL_PATH}]
PREREG = {"path": str(capture.PREREG), "sha256": capture.PREREG_SHA}
SOURCES = {"captureScript": {"path": "synthetic_script", "sha256": "a" * 64},
           "syntheticTests": {"path": "synthetic_test", "sha256": "b" * 64}}


class CurrencyOnlyAccount:
    __slots__ = ("_currency", "_accesses")

    def __init__(self, currency, accesses):
        object.__setattr__(self, "_currency", currency)
        object.__setattr__(self, "_accesses", accesses)

    def __getattribute__(self, name):
        object.__getattribute__(self, "_accesses").append(name)
        if name != "currency":
            raise AssertionError("NON_CURRENCY_ACCOUNT_ATTRIBUTE_FORBIDDEN")
        return object.__getattribute__(self, "_currency")

    def __str__(self):
        raise AssertionError("ACCOUNT_FORMATTING_FORBIDDEN")

    def __repr__(self):
        raise AssertionError("ACCOUNT_FORMATTING_FORBIDDEN")


class FakeMt5:
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1

    def __init__(self, currency="USD", contract=None, native=(-10.0, -10.0),
                 initialize_ok=True, connected=True, terminal_path=None, shutdown_error=False):
        self.calls = []
        self.account_accesses = []
        self.account = CurrencyOnlyAccount(currency, self.account_accesses)
        self.contract = {"name": "US30", "point": 0.1, "digits": 1, "trade_calc_mode": 2,
                         "trade_tick_value": 0.1, "trade_tick_value_profit": 0.1,
                         "trade_tick_value_loss": 0.1, "trade_tick_size": 0.1,
                         "trade_contract_size": 1.0, "volume_min": 0.1, "volume_max": 100.0,
                         "volume_step": 0.1, "trade_stops_level": 0, "currency_profit": "USD",
                         **(contract or {})}
        self.native = iter(native)
        self.initialize_ok = initialize_ok
        self.connected = connected
        self.terminal_path = terminal_path or r"C:\Program Files\MetaTrader 5 Paper"
        self.shutdown_error = shutdown_error

    def initialize(self, *args, **kwargs):
        self.calls.append(("initialize", args, kwargs))
        return self.initialize_ok

    def terminal_info(self):
        self.calls.append(("terminal_info",))
        return SimpleNamespace(connected=self.connected, build=1234, path=self.terminal_path,
                               login="PRIVATE_LOGIN_SENTINEL", data_path="PRIVATE_DATA_SENTINEL")

    def account_info(self):
        self.calls.append(("account_info",))
        return self.account

    def symbol_info(self, symbol):
        self.calls.append(("symbol_info", symbol))
        return SimpleNamespace(**self.contract, bid="CURRENT_BID_SENTINEL", ask="CURRENT_ASK_SENTINEL",
                               last="CURRENT_LAST_SENTINEL", time="CURRENT_TIME_SENTINEL")

    def order_calc_profit(self, *args):
        self.calls.append(("order_calc_profit", *args))
        value = next(self.native)
        if isinstance(value, Exception):
            raise value
        return value

    def shutdown(self):
        self.calls.append(("shutdown",))
        if self.shutdown_error:
            raise RuntimeError("private shutdown details")


class CurrencyCaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "capture"
        self.addCleanup(self.temp.cleanup)
        self.intent = capture.make_intent(1234, PREREG, SOURCES, clock=lambda: STAMP)

    def run_worker(self, api=None, sources=None, processes=None):
        api = api or FakeMt5()
        result = capture.capture_worker(api, self.intent,
                                         process_reader=lambda: PROCESSES if processes is None else processes,
                                         source_reader=sources or (lambda: SOURCES), clock=lambda: STAMP)
        return api, result

    def writer(self):
        writer = capture.ExclusiveCaptureWriter(self.root)
        writer.write_json("intent.json", self.intent)
        return writer

    def test_usd_linear_model_passes_and_account_object_only_currency_accessed(self):
        api, result = self.run_worker()
        self.assertTrue(result["accepted"])
        self.assertEqual(result["status"], "PASS_CURRENT_USD_LINEAR_CFD_MODEL")
        self.assertEqual(api.account_accesses, ["currency"])
        self.assertEqual(result["accountCurrency"], "USD")
        self.assertEqual(result["nativeValuation"]["pnlCurrency"], "USD")
        self.assertEqual(result["historicalContractApplicability"], "UNATTESTED")
        self.assertEqual(result["modelValidation"]["expectedLossAtMinVolumeFor100PriceUnits"], 10)

    def test_guard_itself_rejects_non_currency_attribute_format_and_serialization(self):
        for operation in (lambda obj: obj.balance, lambda obj: obj.login, lambda obj: obj.__dict__,
                          lambda obj: str(obj), lambda obj: repr(obj), lambda obj: json.dumps(obj)):
            with self.subTest(operation=operation):
                with self.assertRaises((AssertionError, TypeError)):
                    operation(CurrencyOnlyAccount("USD", []))

    def test_external_currency_getter_error_is_never_formatted_or_echoed(self):
        class PrivateApiError(ValueError):
            def __str__(self):
                raise AssertionError("EXTERNAL_ERROR_FORMATTING_FORBIDDEN")
        class BrokenCurrency:
            @property
            def currency(self):
                raise PrivateApiError("PRIVATE_ACCOUNT_12345")
        api = FakeMt5()
        api.account = BrokenCurrency()
        _, result = self.run_worker(api)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "CURRENCY_WORKER_EXCEPTION")
        self.assertNotIn("PRIVATE_ACCOUNT_12345", json.dumps(result))
        self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_plain_external_valueerror_cannot_become_a_local_contract_code(self):
        class BrokenCurrency:
            @property
            def currency(self):
                raise ValueError("PRIVATE_ACCOUNT_12345")
        api = FakeMt5()
        api.account = BrokenCurrency()
        _, result = self.run_worker(api)
        self.assertEqual(result["error"], "CURRENCY_WORKER_EXCEPTION")
        self.assertNotIn("PRIVATE_ACCOUNT_12345", json.dumps(result))

    def test_exact_api_sequence_once_no_credentials_and_two_fixed_native_calls(self):
        api, result = self.run_worker()
        self.assertEqual([call[0] for call in api.calls], ["initialize", "terminal_info", "account_info",
                         "symbol_info", "order_calc_profit", "order_calc_profit", "shutdown"])
        self.assertEqual(api.calls[0], ("initialize", (capture.TERMINAL_PATH,), {"timeout": 60_000}))
        self.assertEqual(api.calls[4:6], [("order_calc_profit", 0, "US30", 0.1, 40000, 39900),
                                         ("order_calc_profit", 1, "US30", 0.1, 40000, 40100)])
        self.assertEqual(result["connection"]["accountInfoCalls"], 1)
        self.assertEqual(result["connection"]["orderCalcProfitCalls"], 2)

    def test_nonusd_is_recorded_without_conversion_or_usd_inference(self):
        api, result = self.run_worker(FakeMt5(currency="EUR"))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["accountCurrency"], "EUR")
        self.assertEqual(result["nativeValuation"]["pnlCurrency"], "EUR")
        self.assertEqual(result["connection"]["orderCalcProfitCalls"], 2)
        self.assertEqual(api.account_accesses, ["currency"])

    def test_wrong_profit_currency_or_calculation_mode_rejects(self):
        for contract in ({"currency_profit": "EUR"}, {"trade_calc_mode": 1}, {"trade_calc_mode": 2.0}):
            with self.subTest(contract=contract):
                _, result = self.run_worker(FakeMt5(contract=contract))
                self.assertFalse(result["accepted"])

    def test_native_missing_nan_positive_zero_or_mismatch_never_passes_or_retries(self):
        for value in (None, float("nan"), float("inf"), 0.0, 10.0, -9.0, RuntimeError("private")):
            with self.subTest(value_type=type(value).__name__):
                api, result = self.run_worker(FakeMt5(native=(value, -10.0)))
                self.assertFalse(result["accepted"])
                self.assertEqual(sum(call[0] == "order_calc_profit" for call in api.calls), 2)
                self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_relative_native_tolerance_is_frozen(self):
        _, okay = self.run_worker(FakeMt5(native=(-10.00000005, -10.0)))
        _, failed = self.run_worker(FakeMt5(native=(-10.000001, -10.0)))
        self.assertTrue(okay["accepted"])
        self.assertFalse(failed["accepted"])

    def test_invalid_point_digits_tick_contract_or_volume_grid_rejects(self):
        contracts = ({"point": 0.01}, {"digits": True}, {"trade_tick_size": 0.15},
                     {"trade_tick_value": 0.2}, {"trade_tick_value_loss": 0},
                     {"trade_contract_size": 2}, {"volume_min": 0.15},
                     {"volume_max": 0.05}, {"volume_step": 0}, {"trade_stops_level": -1})
        for contract in contracts:
            with self.subTest(contract=contract):
                _, result = self.run_worker(FakeMt5(contract=contract))
                self.assertFalse(result["accepted"])

    def test_no_current_quotes_private_terminal_fields_or_account_reference_saved(self):
        api, result = self.run_worker()
        text = json.dumps(result)
        for forbidden in ("PRIVATE_LOGIN_SENTINEL", "PRIVATE_DATA_SENTINEL", "CURRENT_BID_SENTINEL",
                          "CURRENT_ASK_SENTINEL", "CURRENT_LAST_SENTINEL", "CURRENT_TIME_SENTINEL"):
            self.assertNotIn(forbidden, text)
        self.assertEqual(set(result["terminal"]), {"connected", "build", "path"})
        self.assertEqual(set(result["symbolContract"]), set(capture.SYMBOL_FIELDS))
        self.assertEqual(api.account_accesses, ["currency"])

    def test_missing_or_invalid_currency_does_not_probe_other_account_attributes(self):
        for currency in (None, 123, "", "usd", "USD ACCOUNT DETAILS"):
            with self.subTest(currency=currency):
                api, result = self.run_worker(FakeMt5(currency=currency))
                self.assertFalse(result["accepted"])
                self.assertEqual(api.account_accesses, ["currency"])
                self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_wrong_process_primary_or_updater_prevents_initialization(self):
        for processes in ([], [{"ProcessId": 2, "ExecutablePath": r"C:\Program Files\MetaTrader 5\terminal64.exe"}],
                          [{"ProcessId": 3, "ExecutablePath": r"C:\Program Files\MetaTrader 5 Paper\liveupdate\terminal64.exe"}],
                          PROCESSES * 2, [{"ProcessId": 99, "ExecutablePath": capture.TERMINAL_PATH}]):
            with self.subTest(processes=processes):
                api, result = self.run_worker(processes=processes)
                self.assertFalse(result["accepted"])
                self.assertEqual(api.calls, [])

    def test_wrong_attached_path_disconnection_or_initialize_failure_never_reads_currency(self):
        for api in (FakeMt5(initialize_ok=False), FakeMt5(connected=False),
                    FakeMt5(terminal_path=r"C:\Program Files\MetaTrader 5")):
            with self.subTest(api=type(api).__name__):
                _, result = self.run_worker(api)
                self.assertFalse(result["accepted"])
                self.assertEqual(api.account_accesses, [])
                self.assertTrue(result["connection"]["shutdownSucceeded"])

    def test_shutdown_failure_disallows_success(self):
        _, result = self.run_worker(FakeMt5(shutdown_error=True))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "SHUTDOWN_FAILED")

    def test_source_drift_before_or_after_metadata_rejects(self):
        api, result = self.run_worker(sources=lambda: {})
        self.assertEqual(api.calls, [])
        self.assertEqual(result["error"], "SOURCE_DRIFT_BEFORE_CAPTURE")
        versions = iter([SOURCES, {}])
        _, result = self.run_worker(sources=lambda: next(versions))
        self.assertFalse(result["accepted"])
        self.assertEqual(result["error"], "SOURCE_DRIFT_DURING_CAPTURE")

    def test_supervisor90_timeout_preserves_intent_marks_calls_and_ipc_unknown(self):
        writer = self.writer()
        def timeout(command, **kwargs):
            self.assertEqual(kwargs["timeout"], 90)
            self.assertEqual(command[0], capture.sys.executable)
            self.assertIn("--worker", command)
            raise subprocess.TimeoutExpired(command, 90)
        result = capture.supervise_capture(self.intent, writer, runner=timeout)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["status"], "STOP_WORKER_TIMEOUT")
        self.assertIsNone(result["connection"]["accountInfoCalls"])
        self.assertFalse(result["connection"]["shutdownConfirmed"])
        self.assertEqual({path.name for path in self.root.iterdir()}, {"intent.json", "receipt.json"})

    def test_supervisor_receipt_identity_and_source_integrity_are_locked(self):
        writer = self.writer()
        _, receipt = self.run_worker()
        completed = SimpleNamespace(returncode=0, stdout=json.dumps(receipt))
        with patch.object(capture, "source_hashes", return_value=SOURCES):
            result = capture.supervise_capture(self.intent, writer, runner=lambda *args, **kwargs: completed)
        self.assertTrue(result["accepted"])
        self.assertEqual(json.loads((self.root / "receipt.json").read_text()), result)

    def test_bad_worker_result_fails_without_echoing_untrusted_stdout(self):
        writer = self.writer()
        completed = SimpleNamespace(returncode=1, stdout="PRIVATE_LOGIN_SENTINEL")
        result = capture.supervise_capture(self.intent, writer, runner=lambda *args, **kwargs: completed)
        self.assertEqual(result["status"], "STOP_WORKER_RESULT_INVALID")
        self.assertNotIn("PRIVATE_LOGIN_SENTINEL", json.dumps(result))

    def test_exclusive_bounded_two_output_files_and_no_path_escape(self):
        writer = self.writer()
        with self.assertRaises(FileExistsError):
            capture.ExclusiveCaptureWriter(self.root)
        with self.assertRaises(FileExistsError):
            writer.write_json("intent.json", {})
        with self.assertRaisesRegex(ValueError, "OUTPUT_NAME_SCOPE"):
            writer.write_json("../account.json", {})
        result = writer.write_json("receipt.json", {"synthetic": "x" * 100_000}, limit=100)
        self.assertFalse(result["complete"])
        writer.refresh_used()
        self.assertLessEqual(writer.used, 65_536)

    def test_reparse_output_ancestor_is_rejected(self):
        fake = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        with patch.object(Path, "lstat", return_value=fake):
            with self.assertRaisesRegex(ValueError, "OUTPUT_REPARSE_POINT"):
                capture.ExclusiveCaptureWriter(self.root)

    def test_prereg_hash_and_budget_deadline_contracts(self):
        self.assertEqual(capture.MAX_BYTES, 65_536)
        self.assertEqual(capture.REMAINING_AFTER_RESERVATION, 1_593_086_818)
        self.assertEqual(capture.WORKER_DEADLINE_SECONDS, 90)
        self.assertEqual(capture.INITIALIZE_TIMEOUT_MS, 60_000)
        with self.assertRaisesRegex(ValueError, "PREREG_HASH_ARGUMENT"):
            capture.verify_prereg("0" * 64)
        file = Path(self.temp.name) / "prereg.md"
        body = b"synthetic prereg"
        file.write_bytes(body)
        digest = hashlib.sha256(body).hexdigest()
        with patch.object(capture, "PREREG", file), patch.object(capture, "PREREG_SHA", digest):
            self.assertEqual(capture.verify_prereg(digest)["sha256"], digest)
            file.write_bytes(body + b" drift")
            with self.assertRaisesRegex(ValueError, "PREREG_CONTENT_CHANGED"):
                capture.verify_prereg(digest)

    def test_source_has_no_rates_quote_history_or_trade_api(self):
        source = MODULE.read_text(encoding="utf-8")
        for forbidden in ("copy_rates", "copy_ticks", "symbol_info_tick", "symbol_select", "positions_get",
                          "orders_get", "history_deals", "order_check", "order_send", "._asdict("):
            self.assertNotIn(forbidden, source)


if __name__ == "__main__":
    unittest.main()
