"""One fixed read-only M30 capture from an already running Paper terminal.

Importing this module never imports MetaTrader5 or connects a service. The live
entry requires the exact preregistration hash. Tests supply an entirely fake API.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib
import json
import math
import ntpath
import os
from pathlib import Path
import re
import stat
import subprocess


IDENTITY = "XAUUSD_EMA50_PAPER_HISTORY_20261017_V1"
PROJECT = Path(__file__).resolve().parents[1]
PREREG = PROJECT / "reports" / "xauusd-ema50-paper-history-20261017-prereg.md"
PREREG_SHA = "21245d0e27fcc50ed8906ac691567890bfef2516c1c7c72a6f19f53a943b701e"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\xauusd-ema50-paper-history-20261017")
TERMINAL_PATH = r"C:\Program Files\MetaTrader 5 Paper\terminal64.exe"
SYMBOL = "XAUUSD"
START = datetime(2024, 12, 1, tzinfo=timezone.utc)
END_INCLUSIVE = datetime(2025, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
CUTOFF = datetime(2026, 1, 1, tzinfo=timezone.utc)
INTERVAL = 1800
MAX_BYTES = 8_388_608
METADATA_RESERVE = 262_144
RAW_LIMIT = MAX_BYTES - METADATA_RESERVE
PREVIOUS_REMAINING = 1_668_649_826
REMAINING_AFTER_RESERVATION = PREVIOUS_REMAINING - MAX_BYTES
RATE_FIELDS = ("time", "open", "high", "low", "close", "tick_volume", "spread", "real_volume")
SYMBOL_FIELDS = (
    "name", "point", "digits", "trade_tick_value", "trade_tick_value_profit",
    "trade_tick_value_loss", "trade_tick_size", "trade_contract_size", "volume_min",
    "volume_max", "volume_step", "volume_limit", "currency_base", "currency_profit",
    "currency_margin", "trade_stops_level", "trade_freeze_level", "swap_mode",
    "swap_long", "swap_short", "swap_rollover3days", "swap_sunday", "swap_monday",
    "swap_tuesday", "swap_wednesday", "swap_thursday", "swap_friday", "swap_saturday",
)
ALLOWED_OUTPUTS = {"intent.json", "rates.raw.json", "receipt.json"}


def require(condition, code):
    if not condition:
        raise ValueError(code)


def now():
    return datetime.now(timezone.utc)


def iso(value):
    require(value.tzinfo is not None, "UTC_CLOCK_REQUIRED")
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def normalize_windows_path(value):
    return ntpath.normcase(ntpath.normpath(str(value)))


def safe_scalar(value):
    # Numpy scalar extraction preserves original numeric values, without rounding.
    if hasattr(value, "item"):
        value = value.item()
    require(value is None or isinstance(value, (str, int, float, bool)), "SCALAR_TYPE")
    if isinstance(value, float):
        require(math.isfinite(value), "NONFINITE_SCALAR")
    return value


def regular_directory_chain(directory):
    require(directory.is_absolute(), "ABSOLUTE_OUTPUT_REQUIRED")
    for ancestor in (directory, *directory.parents):
        info = ancestor.lstat()
        require(stat.S_ISDIR(info.st_mode), "OUTPUT_ANCESTOR_NOT_DIRECTORY")
        require(not ancestor.is_symlink() and not getattr(info, "st_file_attributes", 0)
                & stat.FILE_ATTRIBUTE_REPARSE_POINT, "OUTPUT_REPARSE_POINT")


def verify_prereg(expected_sha):
    require(expected_sha == PREREG_SHA and re.fullmatch(r"[0-9a-f]{64}", expected_sha) is not None,
            "PREREG_HASH_ARGUMENT")
    regular_directory_chain(PREREG.parent)
    info = PREREG.lstat()
    require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= 65_536
            and not PREREG.is_symlink() and not getattr(info, "st_file_attributes", 0)
            & stat.FILE_ATTRIBUTE_REPARSE_POINT, "PREREG_FILE_BOUNDARY")
    require(hashlib.sha256(PREREG.read_bytes()).hexdigest() == expected_sha, "PREREG_CONTENT_CHANGED")
    return {"path": str(PREREG), "sha256": expected_sha}


def existing_processes():
    # Fixed query, no command lines/accounts/environment or process mutations.
    command = ("Get-CimInstance Win32_Process -Filter \"Name = 'terminal64.exe'\" | "
               "Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress")
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
        capture_output=True, text=True, timeout=10, check=False,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    require(result.returncode == 0 and len(result.stdout) <= 65_536, "PROCESS_QUERY_FAILED")
    data = json.loads(result.stdout) if result.stdout.strip() else []
    return data if isinstance(data, list) else [data]


def require_running_paper(process_reader):
    processes = process_reader()
    require(isinstance(processes, list), "PROCESS_QUERY_SHAPE")
    matches = [item for item in processes if isinstance(item, dict)
               and normalize_windows_path(item.get("ExecutablePath", ""))
               == normalize_windows_path(TERMINAL_PATH)]
    require(len(matches) == 1, "EXACT_PAPER_PROCESS_REQUIRED")
    process_id = matches[0].get("ProcessId")
    require(type(process_id) is int and process_id > 0, "PROCESS_ID_INVALID")
    return process_id


def requested():
    return {"startEpoch": int(START.timestamp()), "endInclusiveEpoch": int(END_INCLUSIVE.timestamp()),
            "cutoffExclusiveEpoch": int(CUTOFF.timestamp()), "intervalSeconds": INTERVAL}


def make_raw_payload(rates, acquired_at):
    rows = []
    if rates is not None:
        for row in rates:
            fields = tuple(row.keys()) if isinstance(row, dict) else tuple(row.dtype.names or ())
            require(set(fields) == set(RATE_FIELDS) and len(fields) == len(RATE_FIELDS), "RATE_FIELD_CONTRACT")
            # Preserve all returned rate fields and their original order.
            converted = {}
            for name in fields:
                value = row[name].item() if hasattr(row[name], "item") else row[name]
                # Invalid source values remain explicitly tagged in the raw JSON;
                # the quality gate rejects them, never silently replacing a price.
                converted[name] = ({"sourceNonFiniteFloat": repr(value)}
                                   if isinstance(value, float) and not math.isfinite(value)
                                   else safe_scalar(value))
            rows.append({"sourceEpoch": converted["time"], **converted})
    return {"identity": IDENTITY, "symbol": SYMBOL, "timeframe": "M30", "acquiredAtUtc": iso(acquired_at),
            "requested": requested(), "rows": rows}


def inspect_rows(rows, acquired_at):
    require(isinstance(rows, list), "ROWS_TYPE")
    errors = []
    validated = 0
    finality_validated = 0
    epochs = []
    previous = None
    acquired_epoch = acquired_at.timestamp()
    finality_limit = min(CUTOFF.timestamp(), acquired_epoch)
    for index, row in enumerate(rows):
        codes = []
        epoch = row.get("sourceEpoch")
        integer_epoch = type(epoch) is int and type(row.get("time")) is int and row["time"] == epoch
        if not integer_epoch:
            codes.append("SOURCE_EPOCH_INTEGER")
        else:
            epochs.append(epoch)
            if not START.timestamp() <= epoch < CUTOFF.timestamp():
                codes.append("SOURCE_EPOCH_RANGE")
            if epoch % INTERVAL:
                codes.append("M30_ALIGNMENT")
            if previous is not None and epoch <= previous:
                codes.append("SOURCE_EPOCH_ORDER_OR_DUPLICATE")
            previous = epoch
        if integer_epoch and START.timestamp() <= epoch and epoch + INTERVAL <= finality_limit:
            finality_validated += 1
        else:
            codes.append("BAR_NOT_CLOSED_WITHIN_CUTOFF")
        prices = [row.get(name) for name in ("open", "high", "low", "close")]
        prices_finite = all(type(value) in (int, float) and math.isfinite(value) and value > 0 for value in prices)
        if not prices_finite:
            codes.append("OHLC_FINITE_POSITIVE")
        else:
            opening, high, low, close = prices
            if not low <= min(opening, close) <= max(opening, close) <= high:
                codes.append("OHLC_GEOMETRY")
        for field in ("tick_volume", "spread", "real_volume"):
            if type(row.get(field)) is not int or row[field] < 0:
                codes.append("INTEGER_NONNEGATIVE_" + field.upper())
        if codes:
            errors.extend({"index": index, "code": code} for code in codes)
        else:
            validated += 1
    if not rows:
        errors.append({"index": None, "code": "EMPTY_RATES"})
    # Only bounded error summaries enter the receipt; the unchanged full raw body remains.
    error_count = len(errors)
    bounds = {"requestStartEpoch": int(START.timestamp()), "requestEndInclusiveEpoch": int(END_INCLUSIVE.timestamp()),
              "cutoffExclusiveEpoch": int(CUTOFF.timestamp()), "intervalSeconds": INTERVAL,
              "firstSourceEpoch": rows[0].get("sourceEpoch") if rows else None,
              "lastSourceEpoch": rows[-1].get("sourceEpoch") if rows else None,
              "minSourceEpoch": min(epochs) if epochs else None, "maxSourceEpoch": max(epochs) if epochs else None,
              "maxRowCloseEpoch": max(epochs) + INTERVAL if epochs else None}
    return {"rowCount": len(rows), "validatedRows": validated, "bounds": bounds,
            "quality": {"valid": bool(rows) and not errors, "errors": errors[:100], "errorCount": error_count,
                        "errorSummaryTruncated": error_count > 100, "inputOrderPreserved": True,
                        "sorted": False, "filled": False, "repaired": False},
            "finality": {"closedOnly": bool(rows) and finality_validated == len(rows),
                         "validatedRows": finality_validated, "cutoffExclusiveEpoch": int(CUTOFF.timestamp()),
                         "acquiredAtEpoch": acquired_epoch, "intervalSeconds": INTERVAL,
                         "rule": "sourceEpoch + 1800 <= min(cutoffExclusiveEpoch, acquiredAtEpoch)"},
            "coverage": {"calendarChecked": False, "completeRangeCertified": False,
                         "strictSnapshotValidationRequired": True}}


class ExclusiveCaptureWriter:
    def __init__(self, root):
        regular_directory_chain(root.parent)
        root.mkdir(exist_ok=False)
        regular_directory_chain(root)
        self.root = root
        self.used = 0

    def write_json(self, name, value, limit=None):
        require(name in ALLOWED_OUTPUTS, "OUTPUT_NAME_SCOPE")
        regular_directory_chain(self.root)
        remaining = MAX_BYTES - self.used
        cap = min(remaining, remaining if limit is None else limit)
        digest = hashlib.sha256()
        size = 0
        complete = True
        encoder = json.JSONEncoder(ensure_ascii=True, allow_nan=False, separators=(",", ":"))
        with (self.root / name).open("xb") as handle:
            for part in encoder.iterencode(value):
                chunk = part.encode("utf-8")
                if size + len(chunk) > cap:
                    chunk = chunk[:cap - size]
                    complete = False
                if chunk:
                    handle.write(chunk)
                    digest.update(chunk)
                    size += len(chunk)
                if not complete:
                    break
            handle.flush()
            os.fsync(handle.fileno())
        self.used += size
        return {"path": str(self.root / name), "sha256": digest.hexdigest(), "bytes": size, "complete": complete}


def capture_history(mt5, preregistration, *, process_reader=existing_processes, clock=now, root=None):
    root = ROOT if root is None else root
    process_id = require_running_paper(process_reader)
    writer = ExclusiveCaptureWriter(root)
    script_sha = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    receipt = {"identity": IDENTITY, "status": "STOP_CAPTURE_INCOMPLETE", "accepted": False,
               "preregistration": preregistration, "scriptSha256": script_sha,
               "symbol": SYMBOL, "timeframe": "M30", "terminalPath": TERMINAL_PATH,
               "requested": requested(), "rowCount": 0, "validatedRows": 0,
               "raw": None, "finality": {"closedOnly": False, "validatedRows": 0},
               "coverage": {"calendarChecked": False, "completeRangeCertified": False},
               "connection": {"processId": process_id, "initializeCalls": 0, "copyRatesCalls": 0,
                              "shutdownCalled": False, "shutdownSucceeded": False,
                              "attachOnlyGuaranteed": False, "terminalProcessStopRequested": False},
               "budget": {"maximumNewOutputBytes": MAX_BYTES, "reservedBytes": MAX_BYTES,
                          "priorConservativeRemainingBytes": PREVIOUS_REMAINING,
                          "remainingConservativeBytes": REMAINING_AFTER_RESERVATION,
                          "refundOnFailure": False},
               "historicalContractApplicability": "UNATTESTED", "tradingOrAccountActions": False}
    writer.write_json("intent.json", {**receipt, "captureStartedAtUtc": iso(clock())})
    initialize_attempted = False
    try:
        require(require_running_paper(process_reader) == process_id, "PAPER_PROCESS_CHANGED")
        initialize_attempted = True
        receipt["connection"]["initializeCalls"] = 1
        require(mt5.initialize(TERMINAL_PATH, timeout=60_000) is True, "INITIALIZE_FAILED")
        terminal = mt5.terminal_info()
        require(terminal is not None, "TERMINAL_INFO_UNAVAILABLE")
        receipt["terminal"] = {key: safe_scalar(getattr(terminal, key, None)) for key in ("connected", "build", "path")}
        require(receipt["terminal"]["connected"] is True, "TERMINAL_NOT_CONNECTED")
        require(normalize_windows_path(receipt["terminal"]["path"])
                == normalize_windows_path(ntpath.dirname(TERMINAL_PATH)), "ATTACHED_TERMINAL_PATH_MISMATCH")
        symbol = mt5.symbol_info(SYMBOL)
        require(symbol is not None, "SYMBOL_INFO_UNAVAILABLE")
        receipt["symbolContract"] = {key: safe_scalar(getattr(symbol, key, None)) for key in SYMBOL_FIELDS}
        require(receipt["symbolContract"]["name"] == SYMBOL, "SYMBOL_INFO_NAME_MISMATCH")
        receipt["connection"]["copyRatesCalls"] = 1
        rates = mt5.copy_rates_range(SYMBOL, mt5.TIMEFRAME_M30, START, END_INCLUSIVE)
        acquired_at = clock()
        receipt["acquiredAtUtc"] = iso(acquired_at)
        raw_payload = make_raw_payload(rates, acquired_at)
        receipt["raw"] = writer.write_json("rates.raw.json", raw_payload, RAW_LIMIT)
        require(receipt["raw"]["complete"], "RAW_OUTPUT_BYTE_CAP")
        receipt.update(inspect_rows(raw_payload["rows"], acquired_at))
        require(receipt["quality"]["valid"], "RATE_QUALITY_FAILED")
        require(receipt["finality"]["closedOnly"], "FINALITY_FAILED")
        receipt.update(accepted=True, status="PASS_CAPTURE_SHAPE_AND_CLOSED_BAR_ONLY")
    except Exception as error:
        # Do not print last_error(), exception messages or full MT5 objects.
        reason = str(error)
        receipt["error"] = reason if re.fullmatch(r"[A-Z0-9_]{1,80}", reason) else "CAPTURE_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    finally:
        if initialize_attempted:
            receipt["connection"]["shutdownCalled"] = True
            try:
                mt5.shutdown()  # Disconnect this Python IPC session; never close a terminal.
                receipt["connection"]["shutdownSucceeded"] = True
            except Exception:
                receipt.update(accepted=False, status="STOP_SHUTDOWN_FAILED", error="SHUTDOWN_FAILED")
        receipt["captureFinishedAtUtc"] = iso(clock())
        receipt["outputsBeforeReceiptBytes"] = writer.used
        written = writer.write_json("receipt.json", receipt)
        require(written["complete"], "RECEIPT_OUTPUT_BYTE_CAP")
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", action="store_true", required=True)
    parser.add_argument("--prereg-sha256", required=True)
    args = parser.parse_args()
    try:
        preregistration = verify_prereg(args.prereg_sha256)
        require_running_paper(existing_processes)  # No package initialization when absent.
        require(not ROOT.exists(), "OUTPUT_ALREADY_EXISTS")
        mt5 = importlib.import_module("MetaTrader5")
        receipt = capture_history(mt5, preregistration)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "root": str(ROOT), "rowCount": receipt["rowCount"], "validatedRows": receipt["validatedRows"],
                          "closedOnly": receipt["finality"]["closedOnly"], "error": receipt.get("error")}))
        return 0 if receipt["accepted"] else 1
    except Exception as error:
        reason = str(error)
        safe_reason = reason if re.fullmatch(r"[A-Z0-9_]{1,80}", reason) else "PREFLIGHT_EXCEPTION"
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT", "error": safe_reason,
                          "errorType": type(error).__name__}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
