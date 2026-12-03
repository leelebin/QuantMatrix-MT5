"""Eight frozen metals hours: write-once source-format probe, never a backtest."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import threading
import urllib.error
import urllib.request

PILOT_PATH = Path(__file__).with_name("capture-index-metals-tick-pilot.py")
PILOT_SHA = "e3a6dbedc7cfcd71bd32cde31d5c362bea66f365b17dce0e9940085dd5ca6456"
if hashlib.sha256(PILOT_PATH.read_bytes()).hexdigest() != PILOT_SHA:
    raise RuntimeError("FROZEN_PILOT_CHANGED")
spec = importlib.util.spec_from_file_location("frozen_format_helpers", PILOT_PATH)
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)
require = pilot.require
IDENTITY = "METALS_HISTORY_FORMAT_20261006_V1"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\market_data\ticks\metals-history-format-20261006-v1")
DATES = ("2020-02-04", "2021-02-02", "2022-02-01", "2023-02-07")
CODES = {"XAUUSD": "XAU-USD", "XAGUSD": "XAG-USD"}
SLOTS = {f"{symbol}-{date}": (symbol, date) for date in DATES for symbol in CODES}
LIMIT = 2 * 1024 * 1024
PREVIOUS_RESERVED = 314_572_950
RESERVATION = len(SLOTS) * (LIMIT + 1)
TOTAL_CAP = 2_000_000_000


def now():
    return datetime.now(timezone.utc).isoformat()


def slot_info(slot):
    require(slot in SLOTS, "SLOT_SCOPE")
    symbol, date = SLOTS[slot]
    start = datetime.fromisoformat(date).replace(hour=15, tzinfo=timezone.utc)
    address = f"https://jetta.dukascopy.com/v1/ticks/{CODES[symbol]}/{start.year}/{start.month}/{start.day}/15"
    return symbol, int(start.timestamp() * 1000), address


def decode_summary(slot, raw):
    _, start, _ = slot_info(slot)
    # Each network slot is isolated in its own process; offline verification is serial.
    pilot.common.START, pilot.common.END = start, start + 3_600_000
    rows = pilot.common.decode_json(raw)
    result = pilot.common.summary(rows)
    require(result["minuteBuckets"] == 60, "SAMPLE_MINUTE_GAPS")
    return result


def save_json(name, value):
    allowed = {"authorization.json", "manifest.json"} | {
        f"{slot}.{suffix}" for slot in SLOTS for suffix in ("request.json", "receipt.json")}
    require(name in allowed, "OUTPUT_NAME_SCOPE")
    pilot.validate_directories(ROOT)
    with (ROOT / name).open("xb") as handle:
        handle.write((json.dumps(value, ensure_ascii=True, indent=2) + "\n").encode())
        handle.flush()
        os.fsync(handle.fileno())


def read_local(name, limit):
    require(name in {"authorization.json", "manifest.json"} | {
        f"{slot}.{suffix}" for slot in SLOTS for suffix in ("response.raw", "request.json", "receipt.json")},
        "INPUT_NAME_SCOPE")
    pilot.validate_directories(ROOT)
    target = ROOT / name
    info = target.lstat()
    require(stat.S_ISREG(info.st_mode) and 0 <= info.st_size <= limit
            and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            "INPUT_FILE_BOUNDARY")
    return target.read_bytes()


def worker(slot):
    symbol, start, address = slot_info(slot)
    authorization = json.loads(read_local("authorization.json", LIMIT))
    require(authorization["identity"] == IDENTITY and authorization["supervisorPid"] == os.getppid()
            and authorization["scriptSha256"] == hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "SUPERVISOR_REQUIRED")
    result = {"identity": IDENTITY, "slot": slot, "symbol": symbol, "url": address,
              "startMs": start, "endExclusiveMs": start + 3_600_000, "accepted": False,
              "captureComplete": False, "requestAttempts": 0, "startedUtc": now()}
    save_json(f"{slot}.request.json", result)
    raw_path = ROOT / f"{slot}.response.raw"
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), pilot.common.NoRedirect())
        request = urllib.request.Request(address, headers={
            "User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        pilot.validate_directories(ROOT)
        with raw_path.open("xb") as sink:
            result["requestAttempts"] = 1
            try:
                response = opener.open(request, timeout=20)
            except urllib.error.HTTPError as error:
                response = error  # Preserve bounded failure bodies, never accept them as quotes.
            with response:
                result["httpStatus"] = response.status
                result["contentType"] = response.headers.get("Content-Type")
                result["captureComplete"] = pilot.copy_bounded(response, sink)
                require(response.status == 200 and response.geturl() == address, "HTTP_OR_REDIRECT")
                require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            os.fsync(sink.fileno())
        raw = read_local(f"{slot}.response.raw", LIMIT + 1)
        require(result["captureComplete"] and 0 < len(raw) <= LIMIT, "BODY_SIZE")
        result.update(**decode_summary(slot, raw), accepted=True, status="PASS_FIXED_HOUR_FORMAT_ONLY")
    except (ValueError, KeyError, TypeError, ArithmeticError, OSError, urllib.error.URLError,
            http.client.HTTPException) as error:
        result.update(status="STOP_FORMAT_NETWORK_OR_STORAGE", errorType=type(error).__name__)
        reason = str(error)
        if 0 < len(reason) <= 48 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    if raw_path.exists():
        preserved = read_local(f"{slot}.response.raw", LIMIT + 1)
        result.update(bodyBytes=len(preserved), bodySha256=hashlib.sha256(preserved).hexdigest())
    result["finishedUtc"] = now()
    save_json(f"{slot}.receipt.json", result)
    return result


def bounded(slot):
    try:
        child = subprocess.run([sys.executable, "-B", __file__, "--worker", slot],
                               capture_output=True, text=True, encoding="utf-8", timeout=20)
        require(child.returncode == 0, "WORKER_EXIT")
        receipt = json.loads(child.stdout)
        require(receipt["slot"] == slot and receipt["identity"] == IDENTITY, "WORKER_IDENTITY")
        return receipt
    except subprocess.TimeoutExpired:
        status = "STOP_DEADLINE"
    except (ValueError, KeyError, TypeError, OSError):
        status = "STOP_WORKER"
    return {"identity": IDENTITY, "slot": slot, "accepted": False, "status": status,
            "requestCountUpperBound": 1, "note": "All partial child files retained; no retry"}


def self_test():
    count = pilot.self_test()  # Pure synthetic decoder, stream-limit and truncation checks.
    require(len(SLOTS) == 8 and len(set(SLOTS)) == 8 and set(CODES) == {"XAUUSD", "XAGUSD"}, "SELF_SCOPE")
    require(RESERVATION == 16_777_224 and TOTAL_CAP - PREVIOUS_RESERVED - RESERVATION == 1_668_649_826,
            "SELF_BUDGET")
    count += 2
    for slot in SLOTS:
        symbol, start, address = slot_info(slot)
        sample = {"timestamp": start, "multiplier": 0.001, "ask": 25.002, "bid": 25.001,
                  "times": [0] + [60_000] * 59, "asks": [0] * 60, "bids": [0] * 60,
                  "askVolumes": [1] * 60, "bidVolumes": [1] * 60}
        result = decode_summary(slot, json.dumps(sample).encode())
        require(result["records"] == 60 and result["firstTime"] == start
                and result["minuteBuckets"] == 60 and CODES[symbol] in address
                and address.endswith("/15"), "SELF_SLOT_FORMAT")
        sample["timestamp"] += 3_600_000
        try:
            decode_summary(slot, json.dumps(sample).encode())
        except ValueError:
            count += 2
        else:
            raise AssertionError("SELF_WRONG_HOUR_ACCEPTED")
    for bad_slot in ("US30-2020-02-04", "XAUUSD-2026-02-03", "../authorization"):
        try:
            slot_info(bad_slot)
        except ValueError:
            count += 1
        else:
            raise AssertionError("SELF_SCOPE_ACCEPTED")
    _, start, _ = slot_info(next(iter(SLOTS)))
    sample.update(timestamp=start, times=[0] * 60)
    try:
        decode_summary(next(iter(SLOTS)), json.dumps(sample).encode())
    except ValueError as error:
        require(str(error) == "SAMPLE_MINUTE_GAPS", "SELF_WRONG_GAP_FAILURE")
        count += 1
    else:
        raise AssertionError("SELF_GAPS_ACCEPTED")
    return count


def verify_capture():
    manifest = json.loads(read_local("manifest.json", LIMIT))
    authorization = json.loads(read_local("authorization.json", LIMIT))
    require(manifest["identity"] == IDENTITY and manifest["scriptSha256"]
            == hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), "FROZEN_IDENTITY_CHANGED")
    require(all(manifest.get(k) == v for k, v in authorization.items()), "AUTHORIZATION_CHANGED")
    require(len(manifest["sources"]) == 8 and {s["slot"] for s in manifest["sources"]} == set(SLOTS), "SLOT_SET")
    verified = []
    for receipt in manifest["sources"]:
        slot = receipt["slot"]
        if not receipt.get("accepted"):
            continue
        require(receipt == json.loads(read_local(f"{slot}.receipt.json", LIMIT)), "RECEIPT_CHANGED")
        raw = read_local(f"{slot}.response.raw", LIMIT)
        require(len(raw) == receipt["bodyBytes"] and hashlib.sha256(raw).hexdigest()
                == receipt["bodySha256"], "RAW_IDENTITY_CHANGED")
        result = decode_summary(slot, raw)
        require(all(receipt[k] == v for k, v in result.items()), "DECODE_CHANGED")
        verified.append(slot)
    return {"identity": IDENTITY, "verifiedSlots": verified, "allEightAcceptedAndVerified": len(verified) == 8,
            "networkRequests": 0, "filesWritten": 0}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--capture-frozen-samples", action="store_true")
    group.add_argument("--verify-capture", action="store_true")
    group.add_argument("--worker", choices=tuple(SLOTS), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        timer = threading.Timer(20, lambda: os._exit(124))
        timer.daemon = True
        timer.start()
        try:
            print(json.dumps(worker(args.worker)), flush=True)
        finally:
            timer.cancel()
        return 0
    if args.verify_capture:
        result = verify_capture()
        print(json.dumps(result))
        return 0 if result["allEightAcceptedAndVerified"] else 1
    count = self_test()
    if args.self_test:
        print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0, "filesWritten": 0}))
        return 0
    pilot.validate_directories(ROOT, must_exist=False)
    ROOT.mkdir(exist_ok=False)
    authorization = {"identity": IDENTITY, "slots": list(SLOTS), "createdUtc": now(),
                     "supervisorPid": os.getpid(), "scriptSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                     "pilotHelperSha256": PILOT_SHA, "sharedByteCap": TOTAL_CAP,
                     "priorConservativeReservedBytes": PREVIOUS_RESERVED, "newReservedBytes": RESERVATION,
                     "remainingConservativeBytes": TOTAL_CAP - PREVIOUS_RESERVED - RESERVATION,
                     "scope": "Approved free source investigation, fixed eight-hour sample, no bulk/account/trading"}
    save_json("authorization.json", authorization)  # Reserve full cap before the first request.
    with ThreadPoolExecutor(max_workers=2) as pool:
        sources = list(pool.map(bounded, SLOTS))
    captured = sum((ROOT / f"{s}.response.raw").stat().st_size for s in SLOTS if (ROOT / f"{s}.response.raw").exists())
    passed = all(s["accepted"] for s in sources)
    manifest = {**authorization, "sources": sources, "capturedBytes": captured, "syntheticCasesPassed": count,
                "status": "PASS_EIGHT_HOUR_FORMAT_ONLY" if passed else "STOP_SAMPLE_INCOMPLETE",
                "bulkHistoryAccepted": False, "brokerContractAccepted": False, "signalsComputed": False,
                "pnlComputed": False, "requestCountUpperBound": 8, "finishedUtc": now()}
    save_json("manifest.json", manifest)
    print(json.dumps({"directory": str(ROOT), **manifest}))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
