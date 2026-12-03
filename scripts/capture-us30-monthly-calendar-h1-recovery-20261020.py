"""One isolated acquisition-tool recovery, with unchanged US30 H1 research inputs.

Importing this module never imports MetaTrader5 or connects a service. The live
entry requires the exact preregistration hash. Tests supply an entirely fake API.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib
import sys
import json
import math
import ntpath
import os
from pathlib import Path
import re
import stat
import subprocess


IDENTITY = "US30_MONTHLY_CALENDAR_H1_RECOVERY_20261020_V1"
PROJECT = Path(__file__).resolve().parents[1]
PREREG = PROJECT / "reports" / "us30-monthly-calendar-20261020-acquisition-recovery.md"
PREREG_SHA = "d5a46df5b404d0405fd16429a5f61b910574aa1b402a969aa4164c761758036e"
PREDECESSOR_SCRIPT = PROJECT / "scripts" / "capture-us30-monthly-calendar-h1-20261020.py"
PREDECESSOR_SCRIPT_SHA = "e4900f3062bd9efbc1a4b950ce51decaf132a6906208663346bad35065f53ca8"
PREDECESSOR_IDENTITY = "US30_MONTHLY_CALENDAR_H1_CAPTURE_20261020_V1"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\us30-monthly-calendar-h1-20261020-recovery")
TERMINAL_PATH = r"C:\Program Files\MetaTrader 5 Paper\terminal64.exe"
SYMBOL = "US30"
START = datetime(2018, 1, 1, tzinfo=timezone.utc)
END_INCLUSIVE = datetime(2025, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
CUTOFF = datetime(2026, 1, 1, tzinfo=timezone.utc)
INTERVAL = 3600
MAX_BYTES = 33_554_432
METADATA_RESERVE = 262_144
RAW_LIMIT = MAX_BYTES - METADATA_RESERVE
PREVIOUS_REMAINING = 1_626_706_786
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
ALLOWED_OUTPUTS = {"intent.json", "rates.raw.json", "receipt.json", "stage.jsonl"}
STAGES = {
    "supervisor_ready", "worker_start", "source_verified", "process_verified",
    "initialize_start", "initialize_return", "terminal_info_start", "terminal_info_return",
    "symbol_info_start", "symbol_info_return", "copy_rates_start", "copy_rates_return",
    "raw_serialization_start", "raw_serialization_return", "raw_write_start", "raw_write_return",
    "row_inspection_start", "row_inspection_return", "buy_valuation_start", "buy_valuation_return",
    "buy_valuation_error", "sell_valuation_start", "sell_valuation_return", "sell_valuation_error",
    "source_reverified", "shutdown_start", "shutdown_return", "shutdown_error", "worker_complete",
    "worker_timeout", "worker_result_invalid", "supervisor_receipt_ready",
    "worker_process_preflight_start", "worker_process_preflight_return", "mt5_import_start", "mt5_import_return",
}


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
    require(hashlib.sha256(PREDECESSOR_SCRIPT.read_bytes()).hexdigest() == PREDECESSOR_SCRIPT_SHA,
            "PREDECESSOR_SOURCE_DRIFT")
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
    return {"identity": IDENTITY, "symbol": SYMBOL, "timeframe": "H1", "acquiredAtUtc": iso(acquired_at),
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
                codes.append("H1_ALIGNMENT")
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
                         "rule": "sourceEpoch + 3600 <= min(cutoffExclusiveEpoch, acquiredAtEpoch)"},
            "coverage": {"calendarChecked": False, "completeRangeCertified": False,
                         "strictSnapshotValidationRequired": True}}


class ExclusiveCaptureWriter:
    def __init__(self, root, existing_authorized=False):
        regular_directory_chain(root.parent)
        if existing_authorized:
            regular_directory_chain(root)
            require({p.name for p in root.iterdir()} == {"intent.json", "stage.jsonl"}, "WORKER_OUTPUT_NOT_PRISTINE")
        else:
            root.mkdir(exist_ok=False)
        regular_directory_chain(root)
        self.root = root
        self.refresh_used()

    def refresh_used(self):
        regular_directory_chain(self.root)
        used = 0
        for path in self.root.iterdir():
            require(path.name in ALLOWED_OUTPUTS, "OUTPUT_FILE_SCOPE")
            info = path.lstat()
            require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
                    and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                    "OUTPUT_FILE_BOUNDARY")
            used += info.st_size
        require(used <= MAX_BYTES, "TOTAL_OUTPUT_BYTE_CAP")
        self.used = used

    def stage(self, name, clock=now):
        """Append only a fixed stage name and UTC timestamp; never API return data."""
        require(name in STAGES, "STAGE_NAME_SCOPE")
        self.refresh_used()
        payload = (json.dumps({"timeUtc": iso(clock()), "stage": name}, separators=(",", ":")) + "\n").encode("utf-8")
        require(self.used + len(payload) <= MAX_BYTES, "TOTAL_OUTPUT_BYTE_CAP")
        with (self.root / "stage.jsonl").open("ab") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        self.used += len(payload)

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


TEST_PATH = PROJECT / "tests" / "test_capture_us30_monthly_calendar_h1_recovery_20261020.py"
WORKER_DEADLINE_SECONDS = 120
INITIALIZE_TIMEOUT_MS = 60_000


def source_hashes():
    result = {}
    for label, path in (("captureScript", Path(__file__)), ("syntheticTests", TEST_PATH),
                        ("predecessorCaptureScript", PREDECESSOR_SCRIPT)):
        info = path.lstat()
        require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                and 0 < info.st_size <= 1_048_576, "SOURCE_FILE_BOUNDARY")
        result[label] = {"path": str(path), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    require(result["predecessorCaptureScript"]["sha256"] == PREDECESSOR_SCRIPT_SHA, "PREDECESSOR_SOURCE_DRIFT")
    return result


def read_json_file(path, limit):
    regular_directory_chain(path.parent)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
            and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 < info.st_size <= limit, "INPUT_FILE_BOUNDARY")
    return json.loads(path.read_text(encoding="utf-8"))


def make_intent(process_id, preregistration, sources, clock=now):
    return {"identity": IDENTITY, "symbol": SYMBOL, "timeframe": "H1",
            "acquisitionRecovery": {"predecessorIdentity": PREDECESSOR_IDENTITY,
                                    "predecessorSourceSha256": PREDECESSOR_SCRIPT_SHA,
                                    "originalFailurePreserved": True, "candidateRulesChanged": False},
            "terminalPath": TERMINAL_PATH, "processId": process_id,
            "supervisorPid": os.getpid(), "preregistration": preregistration,
            "sourceFiles": sources, "requested": requested(), "captureStartedAtUtc": iso(clock()),
            "deadlineSeconds": WORKER_DEADLINE_SECONDS, "initializeTimeoutMs": INITIALIZE_TIMEOUT_MS,
            "budget": {"maximumNewOutputBytes": MAX_BYTES, "reservedBytes": MAX_BYTES,
                       "priorConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING_AFTER_RESERVATION, "refundOnFailure": False},
            "nativeValuationRequest": {"symbol": SYMBOL, "entry": 40000,
                                      "buyStop": 39900, "sellStop": 40100,
                                      "volumeSource": "current_symbol_info.volume_min",
                                      "historicalApplicability": "UNATTESTED"},
            "tradingOrAccountActions": False}


def initial_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_CAPTURE_INCOMPLETE", "accepted": False,
            "acquisitionRecovery": intent["acquisitionRecovery"],
            "preregistration": intent["preregistration"], "sourceFiles": intent["sourceFiles"],
            "symbol": SYMBOL, "timeframe": "H1", "terminalPath": TERMINAL_PATH,
            "requested": requested(), "rowCount": 0, "validatedRows": 0,
            "raw": None, "finality": {"closedOnly": False, "validatedRows": 0},
            "coverage": {"calendarChecked": False, "completeRangeCertified": False,
                         "strictSnapshotValidationRequired": True},
            "connection": {"processId": intent["processId"], "initializeCalls": 0,
                           "copyRatesCalls": 0, "orderCalcProfitCalls": 0,
                           "shutdownCalled": False, "shutdownSucceeded": False,
                           "attachOnlyGuaranteed": False, "terminalProcessStopRequested": False},
            "deadline": {"workerSeconds": WORKER_DEADLINE_SECONDS,
                         "initializeTimeoutMs": INITIALIZE_TIMEOUT_MS, "exceeded": False},
            "budget": intent["budget"], "historicalContractApplicability": "UNATTESTED",
            "nativeValuation": {"status": "NOT_OBTAINED", "historicalApplicability": "UNATTESTED"},
            "tradingOrAccountActions": False}


def native_valuation(mt5, contract, connection, stage=lambda _name: None):
    volume = contract.get("volume_min")
    result = {"status": "NOT_OBTAINED", "historicalApplicability": "UNATTESTED",
              "symbol": SYMBOL, "entry": 40000, "buyStop": 39900, "sellStop": 40100,
              "volume": volume, "buyProfit": None, "sellProfit": None,
              "stopDistance": 100, "pnlCurrency": "ACCOUNT_CURRENCY_UNQUERIED",
              "accountInfoRead": False, "tradeAction": False}
    if type(volume) not in (int, float) or not math.isfinite(volume) or volume <= 0:
        result["reason"] = "CURRENT_MIN_VOLUME_INVALID"
        return result
    for field, order_type, stop in (("buyProfit", mt5.ORDER_TYPE_BUY, 39900),
                                     ("sellProfit", mt5.ORDER_TYPE_SELL, 40100)):
        connection["orderCalcProfitCalls"] += 1
        label = "buy" if field == "buyProfit" else "sell"
        stage(label + "_valuation_start")
        try:
            value = safe_scalar(mt5.order_calc_profit(order_type, SYMBOL, volume, 40000, stop))
            stage(label + "_valuation_return")
            if type(value) in (int, float) and math.isfinite(value) and value < 0:
                result[field] = value
        except Exception:
            stage(label + "_valuation_error")  # No API error text/account data.
    if result["buyProfit"] is not None and result["sellProfit"] is not None:
        result["status"] = "PASS_CURRENT_NATIVE_FIXED_STOP_CALC_ONLY"
        result["buyRiskPerPriceUnitAtMinVolume"] = abs(result["buyProfit"]) / 100
        result["sellRiskPerPriceUnitAtMinVolume"] = abs(result["sellProfit"]) / 100
    else:
        result["reason"] = "NATIVE_CALCULATION_UNAVAILABLE_OR_INVALID"
    return result


def capture_worker(mt5, intent, writer, *, process_reader=existing_processes, clock=now,
                   source_reader=source_hashes):
    receipt = initial_receipt(intent)
    initialize_attempted = False
    try:
        writer.stage("worker_start", clock)
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_CAPTURE")
        writer.stage("source_verified", clock)
        require(require_running_paper(process_reader) == intent["processId"], "PAPER_PROCESS_CHANGED")
        writer.stage("process_verified", clock)
        initialize_attempted = True
        receipt["connection"]["initializeCalls"] = 1
        writer.stage("initialize_start", clock)
        initialized = mt5.initialize(TERMINAL_PATH, timeout=INITIALIZE_TIMEOUT_MS)
        writer.stage("initialize_return", clock)
        require(initialized is True, "INITIALIZE_FAILED")
        writer.stage("terminal_info_start", clock)
        terminal = mt5.terminal_info()
        writer.stage("terminal_info_return", clock)
        require(terminal is not None, "TERMINAL_INFO_UNAVAILABLE")
        receipt["terminal"] = {key: safe_scalar(getattr(terminal, key, None)) for key in ("connected", "build", "path")}
        require(receipt["terminal"]["connected"] is True, "TERMINAL_NOT_CONNECTED")
        require(normalize_windows_path(receipt["terminal"]["path"])
                == normalize_windows_path(ntpath.dirname(TERMINAL_PATH)), "ATTACHED_TERMINAL_PATH_MISMATCH")
        writer.stage("symbol_info_start", clock)
        symbol = mt5.symbol_info(SYMBOL)
        writer.stage("symbol_info_return", clock)
        require(symbol is not None, "SYMBOL_INFO_UNAVAILABLE")
        receipt["symbolContract"] = {key: safe_scalar(getattr(symbol, key, None)) for key in SYMBOL_FIELDS}
        require(receipt["symbolContract"]["name"] == SYMBOL, "SYMBOL_INFO_NAME_MISMATCH")
        receipt["connection"]["copyRatesCalls"] = 1
        writer.stage("copy_rates_start", clock)
        rates = mt5.copy_rates_range(SYMBOL, mt5.TIMEFRAME_H1, START, END_INCLUSIVE)
        writer.stage("copy_rates_return", clock)
        acquired_at = clock()
        receipt["acquiredAtUtc"] = iso(acquired_at)
        writer.stage("raw_serialization_start", clock)
        raw_payload = make_raw_payload(rates, acquired_at)
        writer.stage("raw_serialization_return", clock)
        writer.stage("raw_write_start", clock)
        receipt["raw"] = writer.write_json("rates.raw.json", raw_payload, RAW_LIMIT)
        writer.stage("raw_write_return", clock)
        require(receipt["raw"]["complete"], "RAW_OUTPUT_BYTE_CAP")
        writer.stage("row_inspection_start", clock)
        receipt.update(inspect_rows(raw_payload["rows"], acquired_at))
        writer.stage("row_inspection_return", clock)
        require(receipt["quality"]["valid"], "RATE_QUALITY_FAILED")
        require(receipt["finality"]["closedOnly"], "FINALITY_FAILED")
        receipt["nativeValuation"] = native_valuation(mt5, receipt["symbolContract"], receipt["connection"],
                                                     lambda name: writer.stage(name, clock))
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_CAPTURE")
        writer.stage("source_reverified", clock)
        receipt.update(accepted=True, status="PASS_CAPTURE_SHAPE_AND_CLOSED_BAR_ONLY")
    except Exception as error:
        reason = str(error)
        receipt["error"] = reason if re.fullmatch(r"[A-Z0-9_]{1,80}", reason) else "CAPTURE_EXCEPTION"
        receipt["errorType"] = type(error).__name__
    finally:
        if initialize_attempted:
            receipt["connection"]["shutdownCalled"] = True
            writer.stage("shutdown_start", clock)
            try:
                mt5.shutdown()  # Only this Python IPC; never close terminal processes.
                receipt["connection"]["shutdownSucceeded"] = True
                writer.stage("shutdown_return", clock)
            except Exception:
                writer.stage("shutdown_error", clock)
                receipt.update(accepted=False, status="STOP_SHUTDOWN_FAILED", error="SHUTDOWN_FAILED")
        receipt["captureFinishedAtUtc"] = iso(clock())
        writer.stage("worker_complete", clock)
    return receipt


def failure_receipt(intent, code, writer, *, timed_out=False):
    receipt = initial_receipt(intent)
    receipt.update(status=code, error=code, captureFinishedAtUtc=iso(now()))
    receipt["deadline"]["exceeded"] = timed_out
    # A forced Python-worker stop cannot prove its finally block ran. Never
    # claim zero API calls or successful IPC shutdown after an unknown stage.
    for field in ("initializeCalls", "copyRatesCalls", "orderCalcProfitCalls",
                  "shutdownCalled", "shutdownSucceeded"):
        receipt["connection"][field] = None
    receipt["connection"]["shutdownConfirmed"] = False
    writer.refresh_used()
    raw_path = writer.root / "rates.raw.json"
    if raw_path.exists():
        digest = hashlib.sha256()
        with raw_path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1_048_576), b""):
                digest.update(chunk)
        receipt["raw"] = {"path": str(raw_path), "sha256": digest.hexdigest(),
                          "bytes": raw_path.stat().st_size, "complete": False,
                          "reason": "WORKER_COMPLETION_NOT_CONFIRMED"}
    return receipt


def supervise_capture(intent, writer, *, runner=subprocess.run):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--worker",
               "--prereg-sha256", intent["preregistration"]["sha256"]]
    try:
        completed = runner(command, capture_output=True, text=True,
                           timeout=WORKER_DEADLINE_SECONDS, check=False,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        require(completed.returncode == 0 and len(completed.stdout) <= METADATA_RESERVE,
                "WORKER_RESULT_UNAVAILABLE")
        receipt = json.loads(completed.stdout)
        require(receipt["identity"] == IDENTITY and receipt["requested"] == requested()
                and receipt["preregistration"] == intent["preregistration"]
                and receipt["sourceFiles"] == intent["sourceFiles"], "WORKER_RECEIPT_IDENTITY")
        require(source_hashes() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_CAPTURE")
    except subprocess.TimeoutExpired:
        # subprocess.run kills/waits for its Python child, not the MT5 process.
        writer.stage("worker_timeout")
        receipt = failure_receipt(intent, "STOP_WORKER_TIMEOUT", writer, timed_out=True)
    except Exception:
        writer.stage("worker_result_invalid")
        receipt = failure_receipt(intent, "STOP_WORKER_RESULT_INVALID", writer)
    writer.stage("supervisor_receipt_ready")
    writer.refresh_used()
    receipt["outputsBeforeReceiptBytes"] = writer.used
    written = writer.write_json("receipt.json", receipt)
    require(written["complete"], "RECEIPT_OUTPUT_BYTE_CAP")
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--capture", action="store_true")
    group.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--prereg-sha256", required=True)
    args = parser.parse_args()
    try:
        preregistration = verify_prereg(args.prereg_sha256)
        if args.worker:
            intent = read_json_file(ROOT / "intent.json", METADATA_RESERVE)
            require(intent["identity"] == IDENTITY and intent["supervisorPid"] == os.getppid()
                    and intent["preregistration"] == preregistration
                    and intent["requested"] == requested() and intent["terminalPath"] == TERMINAL_PATH
                    and intent["sourceFiles"] == source_hashes()
                    and intent["budget"]["maximumNewOutputBytes"] == MAX_BYTES, "SUPERVISOR_REQUIRED")
            writer = ExclusiveCaptureWriter(ROOT, existing_authorized=True)
            writer.stage("worker_process_preflight_start")
            require(require_running_paper(existing_processes) == intent["processId"], "PAPER_PROCESS_CHANGED")
            writer.stage("worker_process_preflight_return")
            writer.stage("mt5_import_start")
            mt5 = importlib.import_module("MetaTrader5")
            writer.stage("mt5_import_return")
            receipt = capture_worker(mt5, intent, writer)
            print(json.dumps(receipt, allow_nan=False, separators=(",", ":")))
            return 0
        process_id = require_running_paper(existing_processes)
        sources = source_hashes()
        writer = ExclusiveCaptureWriter(ROOT)
        intent = make_intent(process_id, preregistration, sources)
        require(writer.write_json("intent.json", intent)["complete"], "INTENT_OUTPUT_BYTE_CAP")
        writer.stage("supervisor_ready")
        receipt = supervise_capture(intent, writer)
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
