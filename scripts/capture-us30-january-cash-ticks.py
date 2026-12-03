"""Write-once US30 January 2024 cash-window data diagnostic, never a strategy."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

PILOT = Path(__file__).with_name("capture-index-metals-tick-pilot.py")
PILOT_SHA = "e3a6dbedc7cfcd71bd32cde31d5c362bea66f365b17dce0e9940085dd5ca6456"
if hashlib.sha256(PILOT.read_bytes()).hexdigest() != PILOT_SHA:
    raise RuntimeError("FROZEN_HELPER_CHANGED")
spec = importlib.util.spec_from_file_location("frozen_capture_helpers", PILOT)
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)
common, require = pilot.common, pilot.require
IDENTITY = "US30_JANUARY_CASH_TICK_COVERAGE_20260928"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\market_data\ticks\us30-january-cash-20260928-v1")
PRIOR = pilot.ROOT / "manifest.json"
PRIOR_SHA = "33f3a6dab375692b58255f5ead944275a95c8328ca597b1ec0be7f83f424578b"
LIMIT = pilot.LIMIT
PRIOR_RESERVED = 6_291_459
SHARED_CAP = 2_000_000_000
# Fixed January only: UTC-5, excluding NYSE Jan 1 and Jan 15 holidays.
DAYS = tuple(d for d in range(1, 32) if datetime(2024, 1, d).weekday() < 5 and d not in (1, 15))
SLOTS = {f"202401{d:02d}-{h:02d}": (d, h) for d in DAYS for h in range(14, 21)}
NAMES = {"authorization.json", "manifest.json"} | {
    f"{slot}.{suffix}" for slot in SLOTS for suffix in ("request.json", "response.raw", "receipt.json")}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def bounds(slot):
    require(slot in SLOTS, "SLOT_SCOPE")
    day, hour = SLOTS[slot]
    start = int(datetime(2024, 1, day, hour, tzinfo=timezone.utc).timestamp() * 1000)
    return start, start + 3_600_000, start + (1_800_000 if hour == 14 else 0)


def url(slot):
    require(slot in SLOTS, "SLOT_SCOPE")
    day, hour = SLOTS[slot]
    return f"https://jetta.dukascopy.com/v1/ticks/USA30.IDX-USD/2024/1/{day}/{hour}"


def save(name, value):
    require(name in NAMES and not name.endswith(".raw"), "OUTPUT_NAME")
    pilot.validate_directories(ROOT)
    with (ROOT / name).open("xb") as handle:
        handle.write((json.dumps(value, ensure_ascii=True, indent=2) + "\n").encode())
        handle.flush()
        os.fsync(handle.fileno())


def read_regular(path, limit):
    pilot.validate_directories(path.parent)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and not getattr(info, "st_file_attributes", 0)
            & stat.FILE_ATTRIBUTE_REPARSE_POINT and 0 < info.st_size <= limit, "FILE_BOUNDARY")
    return path.read_bytes()


def coverage(rows, slot):
    start, end, core_start = bounds(slot)
    expected = set(range((core_start - start) // 60000, 60))
    core = [r for r in rows if core_start <= r[0] < end]
    minutes = {(r[0] - start) // 60000 for r in core}
    missing = sorted(expected - minutes)
    return {"coreRecords": len(core), "coreMinuteBuckets": len(minutes),
            "expectedCoreMinuteBuckets": len(expected), "missingCoreMinutes": missing,
            "minimumMinuteCoveragePassed": not missing}


def decode(raw, slot):
    common.START, common.END, _ = bounds(slot)
    rows = common.decode_json(raw)
    return {**common.summary(rows), **coverage(rows, slot)}


def worker(slot):
    authorization = json.loads(read_regular(ROOT / "authorization.json", 65536))
    require(authorization["identity"] == IDENTITY and authorization["supervisorPid"] == os.getppid()
            and authorization["scriptSha256"] == sha(Path(__file__))
            and authorization["slots"] == list(SLOTS), "SUPERVISOR_REQUIRED")
    result = {"identity": IDENTITY, "slot": slot, "symbol": "US30", "providerCode": "USA30.IDX-USD",
              "url": url(slot), "accepted": False, "captureComplete": False, "requestCount": 1,
              "retrievalStartedUtc": pilot.now()}
    save(f"{slot}.request.json", result)
    raw_path = ROOT / f"{slot}.response.raw"
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect())
        request = urllib.request.Request(url(slot), headers={
            "User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        pilot.validate_directories(ROOT)
        with raw_path.open("xb") as sink:
            try:
                response = opener.open(request, timeout=20)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                result["httpStatus"] = response.status
                result["captureComplete"] = pilot.copy_bounded(response, sink)
                require(response.status == 200 and response.geturl() == url(slot), "HTTP_OR_REDIRECT")
                require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            os.fsync(sink.fileno())
        raw = read_regular(raw_path, LIMIT)
        require(result["captureComplete"], "INCOMPLETE_BODY")
        result.update(decode(raw, slot))
        require(result["minimumMinuteCoveragePassed"], "CORE_MINUTE_GAP")
        result.update(accepted=True, status="PASS_HOUR_FORMAT_MINIMUM_COVERAGE_ONLY")
    except Exception as error:
        result.update(status="STOP_REQUEST_OR_DATA_GATE", errorType=type(error).__name__)
        reason = str(error)
        if 0 < len(reason) <= 40 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    if raw_path.exists():
        # Preserve zero-byte and bounded incomplete response evidence as well.
        result.update(bodyBytes=raw_path.stat().st_size, bodySha256=sha(raw_path))
    result["retrievalFinishedUtc"] = pilot.now()
    save(f"{slot}.receipt.json", result)
    return result


def bounded(slot):
    try:
        child = subprocess.run([sys.executable, "-B", __file__, "--worker", slot],
                               capture_output=True, text=True, encoding="utf-8", timeout=20)
        require(child.returncode == 0, "WORKER_EXIT")
        result = json.loads(child.stdout)
        require(result["slot"] == slot and type(result["accepted"]) is bool, "WORKER_CONTRACT")
        return result
    except subprocess.TimeoutExpired:
        status = "STOP_DEADLINE"
    except (ValueError, KeyError, TypeError, OSError):
        status = "STOP_WORKER"
    return {"slot": slot, "accepted": False, "captureComplete": False, "requestCount": 1,
            "status": status, "note": "Partial files retained and never automatically accepted"}


def complete(sources):
    return (len(sources) == len(SLOTS) and [r["slot"] for r in sources] == list(SLOTS)
            and all(r.get("accepted") is True for r in sources))


def self_test():
    count = pilot.self_test()
    require(len(DAYS) == 21 and len(SLOTS) == 147 and DAYS[0] == 2 and DAYS[-1] == 31, "SELF_CALENDAR")
    count += 1
    require(PRIOR_RESERVED + len(SLOTS) * (LIMIT + 1) < SHARED_CAP, "SELF_SHARED_BUDGET")
    count += 1
    for slot in ("20240101-14", "20240115-15", "20240106-14", "20240102-21", "20260102-14"):
        try:
            url(slot)
        except ValueError:
            count += 1
        else:
            raise AssertionError("SELF_EXCLUDED_SLOT")
    slot = next(iter(SLOTS))
    start, end, core_start = bounds(slot)
    require(core_start == start + 1800000 and end - core_start == 1800000, "SELF_OPEN_HALF_HOUR")
    count += 1
    rows = [(start + m * 60000,) for m in range(60)]
    require(coverage(rows, slot)["coreMinuteBuckets"] == 30, "SELF_CORE_TRIM")
    count += 1
    require(coverage(rows[:-1], slot)["missingCoreMinutes"] == [59], "SELF_CORE_GAP")
    count += 1
    require(coverage(rows[30:] + [(end,)], slot)["coreRecords"] == 30, "SELF_END_EXCLUSIVE")
    count += 1
    for slot in ("20240102-14", "20240131-20"):
        start, end, _ = bounds(slot)
        sample = {"timestamp": start, "multiplier": 0.1, "ask": 38000.1, "bid": 38000.0,
                  "times": [m * 0 + (0 if m == 0 else 60000) for m in range(60)],
                  "asks": [0] * 60, "bids": [0] * 60, "askVolumes": [1] * 60, "bidVolumes": [1] * 60}
        require(decode(json.dumps(sample).encode(), slot)["minimumMinuteCoveragePassed"], "SELF_DECODE_SLOT")
        count += 1
    accepted = [{"slot": slot, "accepted": True} for slot in SLOTS]
    for rows, expected in (([], False), (accepted[:-1], False), (accepted[::-1], False),
                           (accepted[:-1] + accepted[:1], False), (accepted, True)):
        require(complete(rows) == expected, "SELF_MANIFEST_EXACT_SET")
        count += 1
    return count


def verify():
    manifest = json.loads(read_regular(ROOT / "manifest.json", 2_000_000))
    require(manifest["identity"] == IDENTITY and manifest["scriptSha256"] == sha(Path(__file__))
            and manifest["slots"] == list(SLOTS), "MANIFEST_IDENTITY")
    verified = []
    for receipt in manifest["sources"]:
        slot = receipt["slot"]
        require(slot in SLOTS and slot not in verified, "MANIFEST_SLOT_SET")
        if not receipt.get("accepted"):
            continue
        raw = read_regular(ROOT / f"{slot}.response.raw", LIMIT)
        require(hashlib.sha256(raw).hexdigest() == receipt["bodySha256"]
                and len(raw) == receipt["bodyBytes"], "RAW_IDENTITY")
        derived = decode(raw, slot)
        require(all(receipt.get(k) == v for k, v in derived.items()), "DECODE_CHANGED")
        require(derived["minimumMinuteCoveragePassed"], "CORE_MINUTE_GAP")
        verified.append(slot)
    return {"identity": IDENTITY, "networkRequests": 0, "redecodedVerifiedHours": len(verified),
            "allFrozenHoursVerified": complete(manifest["sources"]) and len(verified) == len(SLOTS)}


def capture(count):
    require(hashlib.sha256(read_regular(PRIOR, 65536)).hexdigest() == PRIOR_SHA, "PRIOR_BUDGET_IDENTITY")
    require(PRIOR_RESERVED + len(SLOTS) * (LIMIT + 1) < SHARED_CAP, "SHARED_BUDGET")
    pilot.validate_directories(ROOT, must_exist=False)
    ROOT.mkdir(exist_ok=False)
    authorization = {"identity": IDENTITY, "symbol": "US30", "year": 2024, "month": 1,
                     "scope": "Cash-window data diagnostic only; no trading/accounts/outcomes",
                     "createdUtc": pilot.now(), "supervisorPid": os.getpid(),
                     "scriptSha256": sha(Path(__file__)), "helperSha256": PILOT_SHA,
                     "priorManifestSha256": PRIOR_SHA, "priorReservedBytes": PRIOR_RESERVED,
                     "aggregateAuthorizedByteCap": SHARED_CAP, "thisCaptureReservedBytes": len(SLOTS) * (LIMIT + 1),
                     "slots": list(SLOTS), "coreWindowUtc": "[14:30,21:00)", "days": DAYS}
    save("authorization.json", authorization)
    sources = []
    slots = list(SLOTS)
    with ThreadPoolExecutor(max_workers=2) as pool:
        for offset in range(0, len(slots), 2):
            batch_start = time.monotonic()
            batch = list(pool.map(bounded, slots[offset:offset + 2]))
            sources.extend(batch)
            print(json.dumps({"attemptedHours": len(sources), "plannedHours": len(SLOTS),
                              "lastBatch": [{k: r.get(k) for k in ("slot", "status", "reason")} for r in batch]}), flush=True)
            if not all(r.get("accepted") is True for r in batch):
                break
            time.sleep(max(0, 2 - (time.monotonic() - batch_start)))
    manifest = {**authorization, "sources": sources, "syntheticCasesPassed": count,
                "capturedBytes": sum(p.stat().st_size for slot in SLOTS for p in (ROOT / f"{slot}.response.raw",) if p.exists()),
                "status": "PASS_FROZEN_CASH_WINDOW_MINIMUM_COVERAGE_ONLY" if complete(sources) else "STOP_INCOMPLETE_CASH_WINDOW",
                "completeOriginalTapeCertified": False, "wholeCfdMonthAccepted": False,
                "brokerContractAccepted": False, "signalsComputed": False, "pnlComputed": False}
    save("manifest.json", manifest)
    print(json.dumps({k: manifest[k] for k in ("identity", "status", "capturedBytes", "scriptSha256")}))
    return 0 if complete(sources) else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--capture-approved-month", action="store_true")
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
        result = verify()
        print(json.dumps(result))
        return 0 if result["allFrozenHoursVerified"] else 1
    count = self_test()
    if args.self_test:
        print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0, "filesWritten": 0}))
        return 0
    return capture(count)


if __name__ == "__main__":
    raise SystemExit(main())
