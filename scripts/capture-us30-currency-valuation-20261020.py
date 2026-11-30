"""Read-only US30 current currency and native valuation attestation from an already running Paper terminal.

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


IDENTITY = "US30_CURRENT_CURRENCY_VALUATION_20261020_V1"
PROJECT = Path(__file__).resolve().parents[1]
PREREG = PROJECT / "reports" / "us30-currency-valuation-20261020-prereg.md"
PREREG_SHA = "32a4a43629780f858ee8e232548954485c5af42f1025cfb3c228aa7640ed054d"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\us30-currency-valuation-20261020")
TERMINAL_PATH = r"C:\Program Files\MetaTrader 5 Paper\terminal64.exe"
SYMBOL = "US30"
MAX_BYTES = 65_536
METADATA_RESERVE = 49_152
PREVIOUS_REMAINING = 1_593_152_354
REMAINING_AFTER_RESERVATION = PREVIOUS_REMAINING - MAX_BYTES
SYMBOL_FIELDS = (
    "name", "point", "digits", "trade_calc_mode", "trade_tick_value",
    "trade_tick_value_profit", "trade_tick_value_loss", "trade_tick_size",
    "trade_contract_size", "volume_min", "volume_max", "volume_step",
    "trade_stops_level", "currency_profit",
)
ALLOWED_OUTPUTS = {"intent.json", "receipt.json"}
VALUATION_REQUEST = {"symbol": "US30", "entry": 40000, "buyStop": 39900,
                     "sellStop": 40100, "stopDistance": 100,
                     "volumeSource": "current_symbol_info.volume_min"}


class CurrencyContractError(ValueError):
    """Only fixed local contract codes, never an external API error value."""


def require(condition, code):
    if not condition:
        raise CurrencyContractError(code)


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


class ExclusiveCaptureWriter:
    def __init__(self, root, existing_authorized=False):
        regular_directory_chain(root.parent)
        if existing_authorized:
            regular_directory_chain(root)
            require({p.name for p in root.iterdir()} == {"intent.json"}, "WORKER_OUTPUT_NOT_PRISTINE")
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


TEST_PATH = PROJECT / "tests" / "test_capture_us30_currency_valuation_20261020.py"
WORKER_DEADLINE_SECONDS = 90
INITIALIZE_TIMEOUT_MS = 60_000
RELATIVE_TOLERANCE = 1e-8


def source_hashes():
    result = {}
    for label, path in (("captureScript", Path(__file__)), ("syntheticTests", TEST_PATH)):
        info = path.lstat()
        require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                and 0 < info.st_size <= 1_048_576, "SOURCE_FILE_BOUNDARY")
        result[label] = {"path": str(path), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    return result


def read_json_file(path, limit):
    regular_directory_chain(path.parent)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and not path.is_symlink()
            and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            and 0 < info.st_size <= limit, "INPUT_FILE_BOUNDARY")
    return json.loads(path.read_text(encoding="utf-8"))


def make_intent(process_id, preregistration, sources, clock=now):
    return {"identity": IDENTITY, "symbol": SYMBOL, "terminalPath": TERMINAL_PATH,
            "processId": process_id, "supervisorPid": os.getpid(),
            "preregistration": preregistration, "sourceFiles": sources,
            "requested": dict(VALUATION_REQUEST), "startedAtUtc": iso(clock()),
            "deadlineSeconds": WORKER_DEADLINE_SECONDS, "initializeTimeoutMs": INITIALIZE_TIMEOUT_MS,
            "budget": {"maximumNewOutputBytes": MAX_BYTES, "reservedBytes": MAX_BYTES,
                       "priorConservativeRemainingBytes": PREVIOUS_REMAINING,
                       "remainingConservativeBytes": REMAINING_AFTER_RESERVATION,
                       "refundOnFailure": False},
            "tradingOrPermissionActions": False}


def initial_receipt(intent):
    return {"identity": IDENTITY, "status": "STOP_CURRENCY_VALUATION_INCOMPLETE", "accepted": False,
            "preregistration": intent["preregistration"], "sourceFiles": intent["sourceFiles"],
            "symbol": SYMBOL, "terminalPath": TERMINAL_PATH, "requested": dict(VALUATION_REQUEST),
            "accountCurrency": None,
            "connection": {"processId": intent["processId"], "initializeCalls": 0,
                           "accountInfoCalls": 0, "symbolInfoCalls": 0, "orderCalcProfitCalls": 0,
                           "shutdownCalled": False, "shutdownSucceeded": False,
                           "attachOnlyGuaranteed": False, "terminalProcessStopRequested": False},
            "deadline": {"workerSeconds": WORKER_DEADLINE_SECONDS,
                         "initializeTimeoutMs": INITIALIZE_TIMEOUT_MS, "exceeded": False},
            "budget": intent["budget"], "historicalContractApplicability": "UNATTESTED",
            "nativeValuation": {"status": "NOT_OBTAINED", "historicalApplicability": "UNATTESTED"},
            "modelValidation": {"valid": False, "relativeTolerance": RELATIVE_TOLERANCE},
            "tradingOrPermissionActions": False}


def finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def close_relative(left, right):
    return (finite_number(left) and finite_number(right)
            and abs(left - right) <= RELATIVE_TOLERANCE * max(abs(left), abs(right)))


def positive_grid_multiple(value, step):
    if not finite_number(value) or not finite_number(step) or value <= 0 or step <= 0:
        return False
    ratio = value / step
    return finite_number(ratio) and close_relative(ratio, round(ratio))


def read_currency_only(mt5, connection):
    connection["accountInfoCalls"] += 1
    account = mt5.account_info()
    try:
        require(account is not None, "ACCOUNT_CURRENCY_UNAVAILABLE")
        # The sole permitted account-object attribute access. No repr/asdict/vars,
        # type/field introspection, formatting or serialization of this object.
        currency = account.currency
    finally:
        del account
    require(type(currency) is str and re.fullmatch(r"[A-Z]{3,8}", currency) is not None,
            "ACCOUNT_CURRENCY_INVALID")
    return currency


def native_valuation(mt5, contract, currency, connection):
    volume = contract.get("volume_min")
    result = {"status": "NOT_OBTAINED", "historicalApplicability": "UNATTESTED",
              **VALUATION_REQUEST, "volume": volume, "buyProfit": None, "sellProfit": None,
              "pnlCurrency": currency, "nonCurrencyAccountFieldsRead": False,
              "tradeAction": False}
    require(finite_number(volume) and volume > 0, "CURRENT_MIN_VOLUME_INVALID")
    for field, order_type, stop in (("buyProfit", mt5.ORDER_TYPE_BUY, 39900),
                                     ("sellProfit", mt5.ORDER_TYPE_SELL, 40100)):
        connection["orderCalcProfitCalls"] += 1
        try:
            value = mt5.order_calc_profit(order_type, SYMBOL, volume, 40000, stop)
            if hasattr(value, "item"):
                value = value.item()
            if finite_number(value):
                result[field] = value
        except Exception:
            pass  # Retain unavailable evidence; no last-error/account/retry call.
    if all(finite_number(result[field]) and result[field] < 0 for field in ("buyProfit", "sellProfit")):
        result["status"] = "CURRENT_NATIVE_NEGATIVE_LOSSES_OBSERVED"
        result["buyRiskPerPriceUnitAtMinVolume"] = abs(result["buyProfit"]) / 100
        result["sellRiskPerPriceUnitAtMinVolume"] = abs(result["sellProfit"]) / 100
    return result


def validate_model(currency, contract, native):
    errors = []
    if currency != "USD" or contract.get("currency_profit") != "USD":
        errors.append("ACCOUNT_AND_PROFIT_CURRENCY_MUST_BE_USD")
    if type(contract.get("trade_calc_mode")) is not int or contract["trade_calc_mode"] != 2:
        errors.append("LINEAR_CFD_CALC_MODE_2_REQUIRED")
    digits, point, tick_size = contract.get("digits"), contract.get("point"), contract.get("trade_tick_size")
    contract_size = contract.get("trade_contract_size")
    if type(digits) is not int or not 0 <= digits <= 12:
        errors.append("DIGITS_INVALID")
    elif not finite_number(point) or point <= 0 or not close_relative(point, 10.0 ** -digits):
        errors.append("POINT_DIGITS_INCONSISTENT")
    if not positive_grid_multiple(tick_size, point):
        errors.append("TICK_SIZE_POINT_GRID_INVALID")
    if not finite_number(contract_size) or contract_size <= 0:
        errors.append("CONTRACT_SIZE_INVALID")
    expected_tick = (tick_size * contract_size
                     if finite_number(tick_size) and finite_number(contract_size) else None)
    for field in ("trade_tick_value", "trade_tick_value_profit", "trade_tick_value_loss"):
        value = contract.get(field)
        if not finite_number(value) or value <= 0 or not close_relative(value, expected_tick):
            errors.append(field.upper() + "_INCONSISTENT")
    minimum, maximum, step = (contract.get(field) for field in ("volume_min", "volume_max", "volume_step"))
    if (not positive_grid_multiple(minimum, step) or not positive_grid_multiple(maximum, step)
            or not finite_number(maximum) or not finite_number(minimum) or maximum < minimum):
        errors.append("VOLUME_MIN_MAX_STEP_GRID_INVALID")
    if type(contract.get("trade_stops_level")) is not int or contract["trade_stops_level"] < 0:
        errors.append("STOPS_LEVEL_INVALID")
    if native.get("pnlCurrency") != currency or native.get("volume") != minimum:
        errors.append("NATIVE_INPUT_OR_CURRENCY_MISMATCH")
    expected_loss = (100 * minimum * contract_size
                     if finite_number(minimum) and finite_number(contract_size) else None)
    for field in ("buyProfit", "sellProfit"):
        value = native.get(field)
        if not finite_number(value) or value >= 0 or not close_relative(-value, expected_loss):
            errors.append(field.upper() + "_LINEAR_MODEL_MISMATCH")
    return {"valid": not errors, "errors": errors, "relativeTolerance": RELATIVE_TOLERANCE,
            "expectedLossAtMinVolumeFor100PriceUnits": expected_loss,
            "expectedTickValueInSameCurrency": expected_tick,
            "scope": "CURRENT_SPEC_SAME_SESSION_ONLY", "historicalApplicability": "UNATTESTED"}


def capture_worker(mt5, intent, *, process_reader=existing_processes, clock=now,
                   source_reader=source_hashes):
    receipt = initial_receipt(intent)
    initialize_attempted = False
    try:
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_BEFORE_CAPTURE")
        require(require_running_paper(process_reader) == intent["processId"], "PAPER_PROCESS_CHANGED")
        initialize_attempted = True
        receipt["connection"]["initializeCalls"] = 1
        require(mt5.initialize(TERMINAL_PATH, timeout=INITIALIZE_TIMEOUT_MS) is True, "INITIALIZE_FAILED")
        terminal = mt5.terminal_info()
        require(terminal is not None, "TERMINAL_INFO_UNAVAILABLE")
        receipt["terminal"] = {key: safe_scalar(getattr(terminal, key, None)) for key in ("connected", "build", "path")}
        require(receipt["terminal"]["connected"] is True, "TERMINAL_NOT_CONNECTED")
        require(normalize_windows_path(receipt["terminal"]["path"])
                == normalize_windows_path(ntpath.dirname(TERMINAL_PATH)), "ATTACHED_TERMINAL_PATH_MISMATCH")
        receipt["accountCurrency"] = read_currency_only(mt5, receipt["connection"])
        receipt["connection"]["symbolInfoCalls"] = 1
        symbol = mt5.symbol_info(SYMBOL)
        require(symbol is not None, "SYMBOL_INFO_UNAVAILABLE")
        receipt["symbolContract"] = {key: safe_scalar(getattr(symbol, key, None)) for key in SYMBOL_FIELDS}
        require(receipt["symbolContract"]["name"] == SYMBOL, "SYMBOL_INFO_NAME_MISMATCH")
        receipt["nativeValuation"] = native_valuation(mt5, receipt["symbolContract"], receipt["accountCurrency"],
                                                     receipt["connection"])
        receipt["acquiredAtUtc"] = iso(clock())
        receipt["modelValidation"] = validate_model(receipt["accountCurrency"], receipt["symbolContract"],
                                                      receipt["nativeValuation"])
        require(source_reader() == intent["sourceFiles"], "SOURCE_DRIFT_DURING_CAPTURE")
        require(receipt["modelValidation"]["valid"], "CURRENCY_OR_NATIVE_LINEAR_MODEL_FAILED")
        receipt.update(accepted=True, status="PASS_CURRENT_USD_LINEAR_CFD_MODEL")
    except Exception as error:
        # API exceptions are not formatted; only this module's fixed require()
        # codes can reach the receipt. No account-object value is logged.
        allowed_code = str(error) if type(error) is CurrencyContractError else ""
        receipt["error"] = (allowed_code if re.fullmatch(r"[A-Z0-9_]{1,80}", allowed_code)
                            else "CURRENCY_WORKER_EXCEPTION")
        receipt["errorType"] = type(error).__name__
    finally:
        if initialize_attempted:
            receipt["connection"]["shutdownCalled"] = True
            try:
                mt5.shutdown()
                receipt["connection"]["shutdownSucceeded"] = True
            except Exception:
                receipt.update(accepted=False, status="STOP_SHUTDOWN_FAILED", error="SHUTDOWN_FAILED")
        receipt["finishedAtUtc"] = iso(clock())
    return receipt


def failure_receipt(intent, code, timed_out=False):
    receipt = initial_receipt(intent)
    receipt.update(status=code, error=code, finishedAtUtc=iso(now()))
    receipt["deadline"]["exceeded"] = timed_out
    for field in ("initializeCalls", "accountInfoCalls", "symbolInfoCalls", "orderCalcProfitCalls",
                  "shutdownCalled", "shutdownSucceeded"):
        receipt["connection"][field] = None
    receipt["connection"]["shutdownConfirmed"] = False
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
        require(receipt["identity"] == IDENTITY and receipt["requested"] == VALUATION_REQUEST
                and receipt["preregistration"] == intent["preregistration"]
                and receipt["sourceFiles"] == intent["sourceFiles"], "WORKER_RECEIPT_IDENTITY")
        require(source_hashes() == intent["sourceFiles"], "SOURCE_DRIFT_AFTER_CAPTURE")
    except subprocess.TimeoutExpired:
        receipt = failure_receipt(intent, "STOP_WORKER_TIMEOUT", timed_out=True)
    except Exception:
        receipt = failure_receipt(intent, "STOP_WORKER_RESULT_INVALID")
    writer.refresh_used()
    receipt["outputsBeforeReceiptBytes"] = writer.used
    require(writer.write_json("receipt.json", receipt)["complete"], "RECEIPT_OUTPUT_BYTE_CAP")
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
                    and intent["requested"] == VALUATION_REQUEST and intent["terminalPath"] == TERMINAL_PATH
                    and intent["sourceFiles"] == source_hashes()
                    and intent["budget"]["maximumNewOutputBytes"] == MAX_BYTES, "SUPERVISOR_REQUIRED")
            ExclusiveCaptureWriter(ROOT, existing_authorized=True)
            require(require_running_paper(existing_processes) == intent["processId"], "PAPER_PROCESS_CHANGED")
            mt5 = importlib.import_module("MetaTrader5")
            receipt = capture_worker(mt5, intent)
            print(json.dumps(receipt, allow_nan=False, separators=(",", ":")))
            return 0
        process_id = require_running_paper(existing_processes)
        writer = ExclusiveCaptureWriter(ROOT)
        intent = make_intent(process_id, preregistration, source_hashes())
        require(writer.write_json("intent.json", intent)["complete"], "INTENT_OUTPUT_BYTE_CAP")
        receipt = supervise_capture(intent, writer)
        print(json.dumps({"identity": IDENTITY, "status": receipt["status"], "accepted": receipt["accepted"],
                          "root": str(ROOT), "accountCurrency": receipt.get("accountCurrency"),
                          "error": receipt.get("error")}))
        return 0 if receipt["accepted"] else 1
    except Exception:
        print(json.dumps({"identity": IDENTITY, "status": "STOP_PREFLIGHT"}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

