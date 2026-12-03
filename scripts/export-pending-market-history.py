"""Capture the frozen recovery plan from an already-open broker terminal."""

import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from datetime import datetime, timezone


ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "data/trading/backtest_snapshots/recovery-receipts/pending-market-history-20261110.json"
PLAN_SHA256 = "f6764f28db0065c597361c1ef1deb0f224231259b89bf26bf504b3d106b8216a"
TERMINAL = Path(r"C:\Program Files\MetaTrader 5\terminal64.exe")
SERVER = "PepperstoneBS-MT5-Live01"
SECONDS = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def now_utc():
    return datetime.now(timezone.utc).isoformat()


def load_plan():
    payload = PLAN.read_bytes()
    require(hashlib.sha256(payload).hexdigest() == PLAN_SHA256, "Recovery plan hash changed.")
    requests = json.loads(payload)["requests"]
    require(len(requests) == 26, "Recovery plan must have 26 requests.")
    priority = {("US30", "1m"): 0, ("US30", "5m"): 1, ("US30", "15m"): 2}
    return sorted(requests, key=lambda request: priority.get((request["symbol"], request["timeframe"]), 3))


def running_terminal_pid():
    command = (
        "Get-Process -Name terminal64 -ErrorAction SilentlyContinue | "
        "Select-Object Id,Path | ConvertTo-Json -Compress"
    )
    process = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
        check=True, capture_output=True, text=True, timeout=10,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    rows = json.loads(process.stdout) if process.stdout.strip() else []
    if isinstance(rows, dict):
        rows = [rows]
    expected = os.path.normcase(str(TERMINAL))
    matches = [row for row in rows if os.path.normcase(row.get("Path") or "") == expected]
    require(len(matches) == 1, "Open the standard MetaTrader 5 terminal before exporting.")
    return matches[0]["Id"]


def session_identity(mt5):
    terminal = mt5.terminal_info()
    require(terminal is not None and terminal.connected, "MT5 is open but its broker session is disconnected.")
    require(terminal.trade_allowed is False, "Turn off Algo Trading in the MT5 toolbar before exporting.")
    require(
        os.path.normcase(os.path.normpath(terminal.path)) == os.path.normcase(str(TERMINAL.parent)),
        "The Python bridge attached to a different terminal.",
    )
    account = mt5.account_info()
    require(
        account is not None and account.login and account.server.casefold() == SERVER.casefold(),
        f"Log into the existing account on {SERVER} in the terminal.",
    )
    account_ref = hashlib.sha256(f"{account.server.casefold()}|{account.login}".encode()).hexdigest()[:16]
    return account_ref, terminal.maxbars


def checked_rows(rows, start, end, interval):
    selected = []
    previous = None
    captured_at = datetime.now(timezone.utc).timestamp()
    for row in rows:
        epoch = row["sourceEpoch"]
        require(type(epoch) is int and row["sourceEpochUnit"] == "seconds", "Invalid source epoch.")
        if not start <= epoch < end:
            continue
        require(previous is None or previous < epoch, "Broker returned unordered or duplicate bars.")
        require(epoch + interval <= captured_at, "Broker returned a bar whose interval is still open.")
        require(datetime.fromisoformat(row["time"]).timestamp() == epoch, "Bar timestamp does not match its source epoch.")
        prices = [row[field] for field in ("open", "high", "low", "close")]
        require(all(math.isfinite(price) for price in prices), "Broker returned non-finite OHLC.")
        opening, high, low, close = prices
        require(low <= min(opening, close) <= max(opening, close) <= high, "Broker returned invalid OHLC.")
        selected.append(row)
        previous = epoch
    return selected


def export_windows(bridge, requests, destination, identity, max_bars, symbol_candidates):
    mt5 = bridge.mt5
    receipt = {
        "schemaVersion": 1, "startedAtUtc": now_utc(), "planSha256": PLAN_SHA256,
        "brokerServer": SERVER, "accountRef": identity, "terminalMaxBars": max_bars,
        "source": "existing_terminal_read_only", "coverageVerified": False,
        "bridgeSha256": hashlib.sha256(Path(bridge.__file__).read_bytes()).hexdigest(), "windows": [],
    }
    receipt_path = destination / "receipt.json"
    print(f"Export directory: {destination}", flush=True)
    try:
        for index, request in enumerate(requests, 1):
            require(session_identity(mt5)[0] == identity, "MT5 account changed during export.")
            symbol, timeframe = request["symbol"], request["timeframe"]
            candidates = symbol_candidates.get(symbol, [symbol])
            native = next((name for name in candidates if mt5.symbol_info(name) is not None), None)
            entry = {**request, "brokerSymbol": native, "status": "symbol_unavailable"}
            if native:
                start = datetime.fromisoformat(request["from"]).timestamp()
                end = datetime.fromisoformat(request["toExclusive"]).timestamp()
                interval = SECONDS[timeframe]
                response = bridge.handle_get_candles({
                    "symbol": native, "timeframe": timeframe,
                    "startTime": request["from"], "endTime": request["toExclusive"],
                    "limit": math.ceil((end - start) / interval) + 2,
                    "closedOnly": True,
                })
                require(session_identity(mt5)[0] == identity, "MT5 account changed during the request.")
                if response["success"]:
                    try:
                        rows = checked_rows(response["result"], start, end, interval)
                    except (KeyError, TypeError, ValueError):
                        rows = None
                        entry.update(status="invalid_broker_rows", count=0)
                    if rows is not None:
                        entry.update(count=len(rows), status="empty" if not rows else "captured_pending_coverage_check")
                    if rows:
                        target = destination / f"{index:02d}-{symbol}-{timeframe}.json.gz"
                        with gzip.open(target, "xt", encoding="utf-8") as output:
                            json.dump(rows, output, separators=(",", ":"), allow_nan=False)
                        with target.open("rb") as payload:
                            digest = hashlib.file_digest(payload, "sha256").hexdigest()
                        entry.update(
                            file=target.name, sha256=digest, closedOnly=True, sourceEpochUnit="seconds",
                            firstTime=rows[0]["time"], lastTime=rows[-1]["time"],
                        )
                else:
                    entry.update(status="read_failed", reason="native_get_candles_failed")
            entry["capturedAtUtc"] = now_utc()
            receipt["windows"].append(entry)
            print(f"{index}/{len(requests)} {symbol}/{timeframe}: {entry['status']} ({entry.get('count', 0)} bars)", flush=True)
    finally:
        receipt["finishedAtUtc"] = now_utc()
        with receipt_path.open("x", encoding="utf-8") as output:
            json.dump(receipt, output, indent=2, allow_nan=False)
    return receipt


def main():
    requests = load_plan()
    pid = running_terminal_pid()
    candidates_json = subprocess.check_output(
        ["node", "-e",
         "const {SymbolResolver}=require('./src/services/symbolResolver');"
         "const resolver=new SymbolResolver();"
         "const {getAllSymbols}=require('./src/config/instruments');"
         "console.log(JSON.stringify(Object.fromEntries(getAllSymbols().map(s=>[s,resolver.getCandidates(s)]))));"],
        cwd=ROOT, timeout=10, text=True,
    )
    sys.path.insert(0, str(ROOT))
    import mt5_bridge

    mt5 = mt5_bridge.mt5
    initialized = mt5.initialize(str(TERMINAL), timeout=20000)
    try:
        if not initialized:
            raise ValueError(f"MT5 attachment failed with code {mt5.last_error()[0]}.")
        require(running_terminal_pid() == pid, "MT5 terminal restarted during attachment.")
        identity, max_bars = session_identity(mt5)
        base = (ROOT / "data/trading/historical_exports").resolve()
        require(base.is_relative_to(ROOT), "Export directory must stay inside the project.")
        base.mkdir(parents=True, exist_ok=True)
        destination = Path(tempfile.mkdtemp(prefix="pepperstone-recovery-", dir=base))
        receipt = export_windows(mt5_bridge, requests, destination, identity, max_bars, json.loads(candidates_json))
        captured = sum(row.get("count", 0) > 0 for row in receipt["windows"])
        print(f"{captured}/{len(requests)} windows returned bars. Coverage verification is pending.", flush=True)
        return 0 if all(row.get("count") for row in receipt["windows"]) else 2
    finally:
        if initialized:
            mt5.shutdown()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ValueError as error:
        print(f"Export stopped: {error}", file=sys.stderr)
        sys.exit(1)
    except (OSError, subprocess.SubprocessError) as error:
        print(f"Export stopped: {type(error).__name__}", file=sys.stderr)
        sys.exit(1)
