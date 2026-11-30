"""Bounded Paper contract and hypothetical native valuation; never submit orders."""
import argparse
from datetime import datetime, timezone
import importlib
import json
import math
import ntpath
import os
from pathlib import Path
import subprocess

TERMINAL = r"C:\Program Files\MetaTrader 5 Paper\terminal64.exe"
PROJECT = Path(__file__).resolve().parents[1]
FIELDS = (
    "name", "point", "digits", "trade_calc_mode", "trade_tick_size", "trade_tick_value",
    "trade_tick_value_profit", "trade_tick_value_loss", "trade_contract_size", "volume_min",
    "volume_max", "volume_step", "volume_limit", "currency_profit", "currency_margin",
    "trade_stops_level", "trade_freeze_level", "swap_mode", "swap_long", "swap_short",
    "swap_rollover3days", "swap_sunday", "swap_monday", "swap_tuesday", "swap_wednesday",
    "swap_thursday", "swap_friday", "swap_saturday", "margin_initial", "margin_maintenance",
)
ENTRY = 3000.0  # A frozen hypothetical example, never a fetched market quote.
DISTANCES = (2.5, 10.0, 20.0, 50.0)


class ReadOnlyBlocked(ValueError):
    """Only locally defined error codes may be copied into a public receipt."""


def require(condition, code):
    if not condition:
        raise ReadOnlyBlocked(code)


def normal(value):
    return ntpath.normcase(ntpath.normpath(str(value)))


def processes():
    command = ("[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); "
               "@(Get-Process -ErrorAction Stop | Where-Object {$_.ProcessName -eq 'terminal64'} "
               "| Select-Object Id,Path) | ConvertTo-Json -Compress")
    run = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
                         capture_output=True, encoding="utf-8", timeout=10,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    require(run.returncode == 0 and len(run.stdout) < 65536, "PROCESS_QUERY_FAILED")
    data = json.loads(run.stdout) if run.stdout.strip() else []
    return data if isinstance(data, list) else [data]


def paper_pid(reader):
    data = reader()
    require(isinstance(data, list), "PROCESS_QUERY_SHAPE")
    matched = [p for p in data if isinstance(p, dict) and normal(p.get("Path", "")) == normal(TERMINAL)]
    require(len(matched) == 1, "EXACTLY_ONE_PAPER_REQUIRED")
    pid = matched[0].get("Id")
    require(type(pid) is int and pid > 0, "INVALID_PAPER_PID")
    return pid


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def execution_user():
    # USERNAME can be inherited from the desktop user while the process uses a
    # sandbox identity. Query the actual Windows execution identity instead.
    require(os.name == "nt", "WINDOWS_HOST_REQUIRED")
    import ctypes
    from ctypes import wintypes
    buffer = ctypes.create_unicode_buffer(257)
    size = wintypes.DWORD(len(buffer))
    require(bool(ctypes.windll.advapi32.GetUserNameW(buffer, ctypes.byref(size))), "EXECUTION_IDENTITY_UNAVAILABLE")
    return buffer.value


def require_host_session():
    user = execution_user()
    require(type(user) is str and bool(user), "EXECUTION_IDENTITY_UNAVAILABLE")
    require(not user.lower().startswith("codexsandbox"), "HOST_SESSION_ACCESS_REQUIRED")


def account_identity(account):
    require(account is not None, "ACCOUNT_UNAVAILABLE")
    require(type(account.login) is int and account.login > 0
            and type(account.server) is str and bool(account.server), "ACCOUNT_IDENTITY_UNAVAILABLE")
    require(type(account.trade_mode) is int and account.trade_mode == 0, "DEMO_ACCOUNT_REQUIRED")
    require(account.currency == "USD", "USD_ACCOUNT_REQUIRED")
    return (account.login, account.server, account.trade_mode, account.currency)


def collect(api, process_reader=processes):
    result = {
        "identity": "XAUUSD_PAPER_CURRENT_CONTRACT_READONLY_20261102_V1",
        "observedAtUtc": datetime.now(timezone.utc).isoformat(),
        "status": "BLOCKED", "fullCostFeasibilityPassed": False,
        "hypotheticalEntryPrice": ENTRY, "fixedCapitalUsd": 500, "stopOnlyBudgetUsd": 2.5,
        "orderSubmissions": 0, "marketHistoryRequests": 0, "quoteRequests": 0,
        "nativeValuations": [], "nativeMargins": [],
        "unverified": ["commission", "broker_rollover_and_financing", "real_slippage",
                       "current_quote_margin", "historical_contract_applicability"],
    }
    initialized = False
    try:
        pid = paper_pid(process_reader)
        require(paper_pid(process_reader) == pid, "PAPER_PROCESS_CHANGED")
        initialized = True
        require(api.initialize(TERMINAL, timeout=15000) is True, "INITIALIZE_FAILED")
        terminal = api.terminal_info()
        require(terminal is not None and terminal.connected is True, "TERMINAL_NOT_CONNECTED")
        require(normal(terminal.path) == normal(ntpath.dirname(TERMINAL)), "WRONG_TERMINAL")
        require(terminal.trade_allowed is False, "AUTOMATED_TRADING_MUST_BE_DISABLED")
        result["automatedTradingDisabled"] = True
        require(paper_pid(process_reader) == pid, "PAPER_PROCESS_CHANGED")
        account = api.account_info()
        identity = account_identity(account)
        result["accountCurrency"] = account.currency
        result["accountMode"] = "DEMO"
        company, leverage = getattr(account, "company", ""), getattr(account, "leverage", None)
        require(type(company) is str and type(leverage) is int and leverage > 0, "ACCOUNT_CONTEXT_UNAVAILABLE")
        result["brokerCompany"] = company
        result["accountLeverage"] = leverage
        symbol = api.symbol_info("XAUUSD")
        require(symbol is not None and symbol.name == "XAUUSD", "SYMBOL_UNAVAILABLE")
        spec = {key: getattr(symbol, key, None) for key in FIELDS}
        require(all(value is None or type(value) in (str, int, float, bool) for value in spec.values()), "SYMBOL_FIELD_TYPE")
        require(all(type(value) is not float or math.isfinite(value) for value in spec.values()), "SYMBOL_NONFINITE")
        result["symbolContract"] = spec
        require(all(positive(spec[k]) for k in ("volume_min", "volume_step", "trade_tick_size", "trade_contract_size")), "INVALID_SYMBOL_SPEC")
        require(spec["currency_profit"] == "USD", "USD_SYMBOL_REQUIRED")
        minimum = spec["volume_min"]
        for action, side, sign in ((api.ORDER_TYPE_BUY, "BUY", -1), (api.ORDER_TYPE_SELL, "SELL", 1)):
            margin = api.order_calc_margin(action, "XAUUSD", minimum, ENTRY)
            require(positive(margin), "NATIVE_MARGIN_UNAVAILABLE")
            result["nativeMargins"].append({"side": side, "volume": minimum, "entry": ENTRY,
                                            "marginUsdAtHypotheticalPrice": margin})
            for distance in DISTANCES:
                stop = ENTRY + sign * distance
                for price in (ENTRY, stop):
                    require(abs(price / spec["trade_tick_size"] - round(price / spec["trade_tick_size"])) < 1e-7,
                            "HYPOTHETICAL_PRICE_OFF_GRID")
                pnl = api.order_calc_profit(action, "XAUUSD", minimum, ENTRY, stop)
                require(type(pnl) in (int, float) and math.isfinite(pnl) and pnl < 0, "NATIVE_LOSS_UNAVAILABLE")
                result["nativeValuations"].append({"side": side, "volume": minimum, "entry": ENTRY,
                    "stop": stop, "distance": distance, "stopLossUsd": -pnl,
                    "fitsStopOnlyBudget": -pnl <= 2.5})
        require(account_identity(api.account_info()) == identity, "ACCOUNT_CHANGED_DURING_QUERY")
        require(paper_pid(process_reader) == pid, "PAPER_PROCESS_CHANGED")
        result["accountIdentityStable"] = True
        result["status"] = "CURRENT_CONTRACT_AND_HYPOTHETICAL_NATIVE_VALUES_COLLECTED"
    except Exception as exc:
        reason = str(exc)
        result["error"] = reason if isinstance(exc, ReadOnlyBlocked) else "READONLY_QUERY_EXCEPTION"
        result["errorType"] = type(exc).__name__
        result["status"] = "BLOCKED"
    finally:
        if initialized:
            try:
                api.shutdown()  # Disconnect only this Python connection.
                result["ipcDisconnected"] = True
            except Exception:
                result["status"] = "BLOCKED"
                result["error"] = "IPC_SHUTDOWN_FAILED"
        result["completedAtUtc"] = datetime.now(timezone.utc).isoformat()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    require_host_session()
    output = args.output.resolve()
    require(output.is_relative_to((PROJECT / "reports/goals/xauusd-m30-profitability-20261102").resolve()), "OUTPUT_SCOPE")
    require(output.parent.is_dir() and not output.exists(), "NEW_OUTPUT_FILE_REQUIRED")
    paper_pid(processes)  # No import/initialize when the intended session is absent.
    api = importlib.import_module("MetaTrader5")
    result = collect(api)
    result["pythonModuleVersion"] = str(getattr(api, "__version__", "unknown"))
    with output.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write("\n")
    print(json.dumps({"status": result["status"], "error": result.get("error"), "output": str(output)}, ensure_ascii=True))
    return 0 if result["status"] != "BLOCKED" else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        message = str(exc)
        print(json.dumps({"status": "BLOCKED", "error": message if isinstance(exc, ReadOnlyBlocked)
                          else "READONLY_PREFLIGHT_FAILED"}))
        raise SystemExit(1)
