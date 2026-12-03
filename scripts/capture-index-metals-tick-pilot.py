"""Approved, write-once three-symbol 2024 pilot. No trading or strategy code."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import threading
import urllib.error
import urllib.request

HELPER = Path(__file__).with_name("probe-eurusd-public-tick-parity-readonly.py")
if hashlib.sha256(HELPER.read_bytes()).hexdigest() != "5cac014e5492c6915af674e131e63180ec969a30bebcc241a7eb157d4f259f94":
    raise RuntimeError("FROZEN_DECODER_CHANGED")
spec = importlib.util.spec_from_file_location("fixed_tick_decoder", HELPER)
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
IDENTITY = "INDEX_METALS_RAW_TICK_PILOT_20260927"
ROOT = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\market_data\ticks\index-metals-pilot-20260927-v1")
CODES = {"US30": "USA30.IDX-USD", "XAUUSD": "XAU-USD", "XAGUSD": "XAG-USD"}
START = int(datetime(2024, 2, 6, 15, tzinfo=timezone.utc).timestamp() * 1000)
LIMIT = 2 * 1024 * 1024
AUTHORIZED_CAP = 2_000_000_000
require = common.require


def now():
    return datetime.now(timezone.utc).isoformat()


def url(symbol):
    require(symbol in CODES, "SYMBOL_SCOPE")
    return f"https://jetta.dukascopy.com/v1/ticks/{CODES[symbol]}/2024/2/6/15"


def validate_directories(root, must_exist=True):
    require(root.is_absolute(), "ABSOLUTE_PATH_REQUIRED")
    chain = [root, *root.parents] if must_exist else list(root.parents)
    for directory in chain:
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode), "PARENT_NOT_DIRECTORY")
        require(not directory.is_symlink() and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "REPARSE_POINT_FORBIDDEN")


def write_once(name, content):
    require(name in {"manifest.json", "authorization.json"} | {f"{s}.{suffix}" for s in CODES
                  for suffix in ("response.raw", "receipt.json", "request.json")}, "OUTPUT_NAME_SCOPE")
    validate_directories(ROOT)
    target = ROOT / name
    require(target.parent == ROOT and target.resolve().parent == ROOT.resolve(), "OUTPUT_BOUNDARY")
    with target.open("xb") as handle:
        handle.write(content)
        handle.flush()
        os.fsync(handle.fileno())


def save_json(name, value):
    write_once(name, (json.dumps(value, ensure_ascii=True, indent=2) + "\n").encode())


def decode(raw):
    common.START, common.END = START, START + 3600000
    return common.decode_json(raw)


def copy_bounded(response, sink):
    total = 0
    while total <= LIMIT:
        read = getattr(response, "read1", response.read)
        try:
            chunk = read(min(65536, LIMIT + 1 - total))
        except http.client.IncompleteRead as error:
            chunk = error.partial[:LIMIT + 1 - total]
            sink.write(chunk)
            sink.flush()
            raise
        if not chunk:
            require(getattr(response, "length", None) in (None, 0), "TRUNCATED_HTTP_BODY")
            return True
        sink.write(chunk)
        sink.flush()
        total += len(chunk)
    return False


def worker(symbol):
    validate_directories(ROOT)
    authorization = json.loads((ROOT / "authorization.json").read_bytes())
    require(authorization["identity"] == IDENTITY and authorization["supervisorPid"] == os.getppid()
            and authorization["scriptSha256"] == hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), "SUPERVISOR_REQUIRED")
    address = url(symbol)
    result = {"identity": IDENTITY, "symbol": symbol, "providerCode": CODES[symbol],
              "role": "RESEARCH_PROXY_NOT_BROKER_CONTRACT", "url": address, "requestCount": 1,
              "retrievalStartedUtc": now(), "accepted": False, "captureComplete": False}
    # An exclusive intent prevents even direct/internal-worker reruns from
    # issuing another request for the same symbol in this frozen capture.
    save_json(f"{symbol}.request.json", {"identity": IDENTITY, "symbol": symbol,
              "url": address, "retrievalStartedUtc": result["retrievalStartedUtc"]})
    raw_path = ROOT / f"{symbol}.response.raw"
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect())
        req = urllib.request.Request(address, headers={"User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        validate_directories(ROOT)
        with raw_path.open("xb") as sink:
            try:
                response = opener.open(req, timeout=20)
            except urllib.error.HTTPError as error:
                response = error  # Preserve bounded error bodies too; never accept them as quotes.
            with response:
                result["httpStatus"] = response.status
                result["captureComplete"] = copy_bounded(response, sink)
                require(response.status == 200 and response.geturl() == address, "HTTP_OR_REDIRECT")
                require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            os.fsync(sink.fileno())
        raw = raw_path.read_bytes()
        require(result["captureComplete"] and 0 < len(raw) <= LIMIT, "BODY_SIZE")
        rows = decode(raw)
        result.update(status="PASS_FIXED_HOUR_FORMAT_ONLY", accepted=True, **common.summary(rows),
                      zeroVolumeTicks=sum(r[3] == 0 or r[4] == 0 for r in rows))
    except urllib.error.HTTPError as error:
        result.update(status="STOP_HTTP", httpStatus=error.code)
    except (TimeoutError, urllib.error.URLError):
        result.update(status="STOP_NETWORK")
    except (ValueError, KeyError, TypeError, ArithmeticError, OSError, http.client.IncompleteRead) as error:
        result.update(status="STOP_FORMAT_OR_STORAGE", errorType=type(error).__name__)
        reason = str(error)
        if 0 < len(reason) <= 40 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    if raw_path.exists():
        preserved = raw_path.read_bytes()
        result.update(bodyBytes=len(preserved), bodySha256=hashlib.sha256(preserved).hexdigest(), rawFile=str(raw_path))
    result["retrievalFinishedUtc"] = now()
    save_json(f"{symbol}.receipt.json", result)
    return result


def bounded(symbol):
    try:
        child = subprocess.run([sys.executable, "-B", __file__, "--worker", symbol],
                               capture_output=True, text=True, encoding="utf-8", timeout=20)
        require(child.returncode == 0, "WORKER_EXIT")
        return json.loads(child.stdout)
    except subprocess.TimeoutExpired:
        status = "STOP_DEADLINE"
    except (ValueError, KeyError, TypeError):
        status = "STOP_WORKER"
    return {"symbol": symbol, "status": status, "requestCount": 1, "accepted": False,
            "captureComplete": False, "note": "Any child files retained, not automatically accepted"}


def self_test():
    count = common.self_test()
    for symbol, price, multiplier in (("US30", 38000.1, 0.1), ("XAUUSD", 2024.07, 0.001), ("XAGUSD", 22.345, 0.001)):
        sample = {"timestamp": START, "multiplier": multiplier, "ask": price, "bid": price,
                  "times": [0, 3599999], "asks": [0, 1], "bids": [0, 1],
                  "askVolumes": [1, 1], "bidVolumes": [1, 1]}
        rows = decode(json.dumps(sample).encode())
        require(len(rows) == 2 and rows[0][0] == START and rows[-1][0] == START + 3599999, "SELF_SCALE_TIME")
        require(CODES[symbol] in url(symbol) and "/2024/2/6/15" in url(symbol), "SELF_URL")
        count += 1
    try:
        url("EURUSD")
    except ValueError:
        count += 1
    else:
        raise AssertionError("SELF_EXCLUDED_SYMBOL")
    require(len(CODES) * (LIMIT + 1) < AUTHORIZED_CAP, "SELF_BUDGET")
    require(copy_bounded(io.BytesIO(b"complete"), io.BytesIO()), "SELF_STREAM_COMPLETE")
    sink = io.BytesIO()
    require(not copy_bounded(io.BytesIO(b"x" * (LIMIT + 10)), sink) and len(sink.getvalue()) == LIMIT + 1, "SELF_STREAM_CAP")
    class Interrupted:
        def read(self, _):
            raise http.client.IncompleteRead(b"partial")
    sink = io.BytesIO()
    try:
        copy_bounded(Interrupted(), sink)
    except http.client.IncompleteRead:
        require(sink.getvalue() == b"partial", "SELF_STREAM_PARTIAL")
    else:
        raise AssertionError("SELF_INCOMPLETE_NOT_RAISED")
    class ShortResponse:
        length = 1
        def read(self, _):
            return b""
    try:
        copy_bounded(ShortResponse(), io.BytesIO())
    except ValueError:
        pass
    else:
        raise AssertionError("SELF_SHORT_BODY_ACCEPTED")
    return count + 5


def verify_capture():
    validate_directories(ROOT)
    manifest = json.loads((ROOT / "manifest.json").read_bytes())
    require(manifest["identity"] == IDENTITY, "MANIFEST_IDENTITY")
    require(len(manifest["sources"]) == len(CODES)
            and {s["symbol"] for s in manifest["sources"]} == set(CODES), "MANIFEST_SYMBOL_SET")
    verified = []
    for receipt in manifest["sources"]:
        symbol = receipt["symbol"]
        require(symbol in CODES, "SYMBOL_SCOPE")
        if not receipt.get("accepted"):
            continue
        target = ROOT / f"{symbol}.response.raw"
        info = target.lstat()
        require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= LIMIT
                and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "RAW_FILE_BOUNDARY")
        raw = target.read_bytes()
        require(hashlib.sha256(raw).hexdigest() == receipt["bodySha256"] and len(raw) == receipt["bodyBytes"], "RAW_IDENTITY_CHANGED")
        rows = decode(raw)
        require(common.summary(rows)["timeQuoteSequenceSha256"] == receipt["timeQuoteSequenceSha256"], "DECODE_CHANGED")
        verified.append(symbol)
    return {"identity": IDENTITY, "redecodedVerifiedSymbols": verified, "networkRequests": 0,
            "allThreeAcceptedAndVerified": len(verified) == len(CODES)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--capture-approved-pilot", action="store_true")
    group.add_argument("--verify-capture", action="store_true")
    group.add_argument("--worker", choices=tuple(CODES), help=argparse.SUPPRESS)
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
        verification = verify_capture()
        print(json.dumps(verification))
        return 0 if verification["allThreeAcceptedAndVerified"] else 1
    count = self_test()
    if args.self_test:
        print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0, "filesWritten": 0}))
        return 0
    validate_directories(ROOT, must_exist=False)
    ROOT.mkdir(exist_ok=False)
    authorization = {"identity": IDENTITY, "approvedSymbols": list(CODES), "year": 2024,
                     "aggregateAuthorizedByteCap": AUTHORIZED_CAP, "pilotMaxBytes": len(CODES) * (LIMIT + 1),
                     "createdUtc": now(), "supervisorPid": os.getpid(), "scriptSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                     "scope": "User approved free new-folder capture, excluding EURUSD; no account/trading"}
    save_json("authorization.json", authorization)
    with ThreadPoolExecutor(max_workers=2) as pool:
        sources = list(pool.map(bounded, CODES))
    captured_bytes = sum(p.stat().st_size for s in CODES for p in (ROOT / f"{s}.response.raw",) if p.exists())
    manifest = {**authorization, "sources": sources, "capturedBytes": captured_bytes,
                "downloadBudgetUpperBoundUsed": len(CODES) * (LIMIT + 1), "syntheticCasesPassed": count,
                "status": "PASS_PILOT_FORMAT_ONLY" if all(s["accepted"] for s in sources) else "STOP_PILOT_INCOMPLETE",
                "wholeYearAccepted": False, "brokerContractAccepted": False, "signalsComputed": False, "pnlComputed": False}
    save_json("manifest.json", manifest)
    print(json.dumps({"directory": str(ROOT), **manifest}))
    return 0 if all(s["accepted"] for s in sources) else 1


if __name__ == "__main__":
    raise SystemExit(main())
