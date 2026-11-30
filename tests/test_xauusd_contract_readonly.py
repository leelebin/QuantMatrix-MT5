"""Mock-only contract checks; no MT5 package, processes or account access."""
import importlib.util
import json
import ntpath
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/collect-xauusd-contract-readonly.py"
loader = importlib.util.spec_from_file_location("contract_readonly", SCRIPT)
audit = importlib.util.module_from_spec(loader)
loader.loader.exec_module(audit)


def process():
    return [{"Id": 123, "Path": audit.TERMINAL}]


class FakeApi:
    ORDER_TYPE_BUY, ORDER_TYPE_SELL = 0, 1

    def __init__(self):
        self.calls = []
        self.terminal = SimpleNamespace(connected=True, path=ntpath.dirname(audit.TERMINAL), trade_allowed=False)
        self.account = SimpleNamespace(login=987654321, server="PRIVATE_DEMO_SERVER", trade_mode=0,
                                       currency="USD", company="Example Broker", leverage=100,
                                       name="PRIVATE_ACCOUNT_NAME", balance=1234.56)
        self.symbol = SimpleNamespace(name="XAUUSD", volume_min=0.01, volume_max=500, volume_step=0.01,
                                      trade_tick_size=0.01, trade_contract_size=100, currency_profit="USD")
        self.initialize_result = True
        self.margin = 30.0
        self.pnl_override = "calculate"
        self.account_reads = 0
        self.switch_on_second_read = False
        self.native_error = None
        self.shutdown_error = False

    def initialize(self, path, timeout):
        self.calls.append(("initialize", path, timeout))
        return self.initialize_result

    def terminal_info(self):
        self.calls.append(("terminal_info",))
        return self.terminal

    def account_info(self):
        self.calls.append(("account_info",))
        self.account_reads += 1
        if self.switch_on_second_read and self.account_reads == 2:
            return SimpleNamespace(**{**vars(self.account), "login": self.account.login + 1})
        return self.account

    def symbol_info(self, symbol):
        self.calls.append(("symbol_info", symbol))
        return self.symbol

    def order_calc_margin(self, *args):
        self.calls.append(("order_calc_margin", *args))
        return self.margin

    def order_calc_profit(self, action, symbol, volume, entry, stop):
        self.calls.append(("order_calc_profit", action, symbol, volume, entry, stop))
        if self.native_error is not None:
            raise self.native_error
        if self.pnl_override != "calculate":
            return self.pnl_override
        return -abs(entry - stop) * volume * 100

    def shutdown(self):
        self.calls.append(("shutdown",))
        if self.shutdown_error:
            raise RuntimeError("PRIVATE_SHUTDOWN_DETAIL")


class ContractReadOnlyControls(unittest.TestCase):
    def collect(self, api=None, reader=process):
        self.api = api if api is not None else FakeApi()
        return audit.collect(self.api, reader)

    def test_actual_sandbox_identity_blocks_before_import_even_if_username_env_differs(self):
        with patch.dict(audit.os.environ, {"USERNAME": "DesktopUser"}), \
             patch.object(audit, "execution_user", return_value="CodexSandboxOffline"), \
             patch("sys.argv", [str(SCRIPT), "--output", "unused.json"]), \
             patch.object(audit.importlib, "import_module") as imported:
            with self.assertRaisesRegex(audit.ReadOnlyBlocked, "HOST_SESSION_ACCESS_REQUIRED"):
                audit.main()
            imported.assert_not_called()

    def test_missing_execution_identity_fails_closed(self):
        with patch.object(audit, "execution_user", return_value=""):
            with self.assertRaisesRegex(audit.ReadOnlyBlocked, "EXECUTION_IDENTITY_UNAVAILABLE"):
                audit.require_host_session()

    def test_success_is_only_bounded_hypothetical_valuation_not_full_cost_pass(self):
        result = self.collect()
        self.assertEqual(result["status"], "CURRENT_CONTRACT_AND_HYPOTHETICAL_NATIVE_VALUES_COLLECTED")
        self.assertFalse(result["fullCostFeasibilityPassed"])
        self.assertTrue(result["accountIdentityStable"])
        self.assertEqual(len(result["nativeValuations"]), 8)
        self.assertEqual(len(result["nativeMargins"]), 2)
        self.assertEqual([row["stopLossUsd"] for row in result["nativeValuations"]], [2.5, 10, 20, 50] * 2)
        self.assertEqual(sum(row["fitsStopOnlyBudget"] for row in result["nativeValuations"]), 2)
        names = [call[0] for call in self.api.calls]
        self.assertEqual(names, ["initialize", "terminal_info", "account_info", "symbol_info"]
                         + ["order_calc_margin"] + ["order_calc_profit"] * 4
                         + ["order_calc_margin"] + ["order_calc_profit"] * 4 + ["account_info", "shutdown"])
        self.assertEqual(self.api.calls[0], ("initialize", audit.TERMINAL, 15000))
        for name in ("orderSubmissions", "marketHistoryRequests", "quoteRequests"):
            self.assertEqual(result[name], 0)

    def test_absent_wrong_or_multiple_terminal_blocks_before_any_api_access(self):
        cases = [[], [{"Id": 9, "Path": r"C:\Other\terminal64.exe"}], process() * 2]
        for rows in cases:
            with self.subTest(rows=rows):
                result = self.collect(reader=lambda: rows)
                self.assertEqual(result["error"], "EXACTLY_ONE_PAPER_REQUIRED")
                self.assertEqual(self.api.calls, [])

    def test_process_query_failure_is_not_interpreted_as_terminal_absence(self):
        def denied():
            raise PermissionError("PRIVATE_PROCESS_DETAIL")
        result = self.collect(reader=denied)
        self.assertEqual(result["error"], "READONLY_QUERY_EXCEPTION")
        self.assertEqual(self.api.calls, [])

    def test_process_change_before_initialize_blocks(self):
        rows = iter([process(), [{"Id": 124, "Path": audit.TERMINAL}]])
        result = self.collect(reader=lambda: next(rows))
        self.assertEqual(result["error"], "PAPER_PROCESS_CHANGED")
        self.assertEqual(self.api.calls, [])

    def test_process_change_at_end_invalidates_collected_values(self):
        rows = iter([process()] * 3 + [[{"Id": 124, "Path": audit.TERMINAL}]])
        result = self.collect(reader=lambda: next(rows))
        self.assertEqual(result["status"], "BLOCKED")
        self.assertEqual(result["error"], "PAPER_PROCESS_CHANGED")
        self.assertTrue(result["ipcDisconnected"])

    def test_initialize_failure_disconnects_without_further_reads(self):
        api = FakeApi(); api.initialize_result = False
        result = self.collect(api)
        self.assertEqual(result["error"], "INITIALIZE_FAILED")
        self.assertEqual([c[0] for c in api.calls], ["initialize", "shutdown"])

    def test_connection_path_and_disabled_trading_are_required_before_account_read(self):
        for field, value, code in [("connected", False, "TERMINAL_NOT_CONNECTED"),
                                   ("path", r"C:\Wrong", "WRONG_TERMINAL"),
                                   ("trade_allowed", True, "AUTOMATED_TRADING_MUST_BE_DISABLED")]:
            with self.subTest(field=field):
                api = FakeApi(); setattr(api.terminal, field, value)
                result = self.collect(api)
                self.assertEqual(result["error"], code)
                self.assertNotIn("account_info", [c[0] for c in api.calls])

    def test_real_contest_unknown_and_non_usd_accounts_block_before_symbol_read(self):
        for field, value, code in [("trade_mode", 2, "DEMO_ACCOUNT_REQUIRED"),
                                   ("trade_mode", 1, "DEMO_ACCOUNT_REQUIRED"),
                                   ("trade_mode", False, "DEMO_ACCOUNT_REQUIRED"),
                                   ("currency", "EUR", "USD_ACCOUNT_REQUIRED"),
                                   ("server", "", "ACCOUNT_IDENTITY_UNAVAILABLE")]:
            with self.subTest(field=field, value=value):
                api = FakeApi(); setattr(api.account, field, value)
                result = self.collect(api)
                self.assertEqual(result["error"], code)
                self.assertNotIn("symbol_info", [c[0] for c in api.calls])

    def test_account_change_invalidates_values(self):
        api = FakeApi(); api.switch_on_second_read = True
        result = self.collect(api)
        self.assertEqual(result["status"], "BLOCKED")
        self.assertEqual(result["error"], "ACCOUNT_CHANGED_DURING_QUERY")
        self.assertNotIn("accountIdentityStable", result)

    def test_receipt_omits_account_identity_balance_and_personal_name(self):
        rendered = json.dumps(self.collect(), allow_nan=False)
        for secret in ("987654321", "PRIVATE_DEMO_SERVER", "PRIVATE_ACCOUNT_NAME", "1234.56"):
            self.assertNotIn(secret, rendered)

    def test_invalid_symbol_specs_fail_before_native_calculation(self):
        for field, value, code in [("volume_min", 0, "INVALID_SYMBOL_SPEC"),
                                   ("trade_tick_size", float("nan"), "SYMBOL_NONFINITE"),
                                   ("trade_contract_size", True, "INVALID_SYMBOL_SPEC"),
                                   ("currency_profit", "EUR", "USD_SYMBOL_REQUIRED")]:
            with self.subTest(field=field):
                api = FakeApi(); setattr(api.symbol, field, value)
                result = self.collect(api)
                self.assertEqual(result["error"], code)
                self.assertNotIn("order_calc_profit", [c[0] for c in api.calls])

    def test_off_grid_hypothetical_prices_do_not_get_silently_rounded(self):
        api = FakeApi(); api.symbol.trade_tick_size = 3
        result = self.collect(api)
        self.assertEqual(result["error"], "HYPOTHETICAL_PRICE_OFF_GRID")
        self.assertNotIn("order_calc_profit", [c[0] for c in api.calls])

    def test_missing_nonfinite_or_nonpositive_margin_is_blocked(self):
        for value in (None, float("nan"), float("inf"), True, 0, -1):
            with self.subTest(value=value):
                api = FakeApi(); api.margin = value
                result = self.collect(api)
                self.assertEqual(result["error"], "NATIVE_MARGIN_UNAVAILABLE")
                self.assertFalse(result["fullCostFeasibilityPassed"])

    def test_missing_nonfinite_zero_or_profit_at_stop_is_blocked(self):
        for value in (None, float("nan"), float("inf"), True, 0, 1):
            with self.subTest(value=value):
                api = FakeApi(); api.pnl_override = value
                result = self.collect(api)
                self.assertEqual(result["error"], "NATIVE_LOSS_UNAVAILABLE")
                self.assertEqual(result["status"], "BLOCKED")

    def test_native_exception_details_never_become_public_error_codes(self):
        api = FakeApi(); api.native_error = ValueError("PRIVATE_TOKEN")
        result = self.collect(api)
        self.assertEqual(result["error"], "READONLY_QUERY_EXCEPTION")
        self.assertNotIn("PRIVATE_TOKEN", json.dumps(result))
        self.assertTrue(result["ipcDisconnected"])

    def test_shutdown_failure_prevents_success(self):
        api = FakeApi(); api.shutdown_error = True
        result = self.collect(api)
        self.assertEqual(result["status"], "BLOCKED")
        self.assertEqual(result["error"], "IPC_SHUTDOWN_FAILED")
        self.assertNotIn("PRIVATE_SHUTDOWN_DETAIL", json.dumps(result))


if __name__ == "__main__":
    unittest.main()
