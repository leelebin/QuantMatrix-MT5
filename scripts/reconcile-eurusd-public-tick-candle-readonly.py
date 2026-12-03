"""Two preregistered 2024 hours: source representation parity, never P/L."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import urllib.error
import urllib.request

PARENT = Path(__file__).with_name("audit-eurusd-public-h1-october-readonly.py")
if hashlib.sha256(PARENT.read_bytes()).hexdigest() != "90ea90ab600fc87a67681c1ec0a7f9891dacc234feff45a4ddf5fdfd28fec899":
    raise RuntimeError("FROZEN_PARENT_CHANGED")
spec = importlib.util.spec_from_file_location("frozen_october_audit", PARENT)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
base, common = audit.base, audit.base.common
require, integer, number = common.require, common.integer, common.number
IDENTITY = "EURUSD_TICK_CANDLE_RECONCILIATION_20260927"
HOURS = (20, 21)
FIELDS = ("open", "high", "low", "close")
ANCHORS = {h: int(datetime(2024, 10, 10, h, tzinfo=timezone.utc).timestamp() * 1000) for h in HOURS}
URLS = {**{s: base.url(10, s) for s in ("BID", "ASK")},
        **{str(h): f"https://jetta.dukascopy.com/v1/ticks/EUR-USD/2024/10/10/{h}" for h in HOURS}}


def candle_targets(raw):
    checked = audit.inspect(raw)  # Full fixed-month encoding checks, keep its OHLC failures.
    d = json.loads(raw, parse_float=Decimal)
    multiplier = number(d["multiplier"])
    units = [integer(number(d[k]) / multiplier) for k in FIELDS]
    timestamp, result = integer(d["timestamp"]), {}
    for i, dt in enumerate(d["times"]):
        timestamp += integer(dt) * base.HOUR
        units = [integer(v + integer(d[k + "s"][i])) for v, k in zip(units, FIELDS)]
        for hour in HOURS:
            if timestamp == ANCHORS[hour]:
                require(str(hour) not in result, "DUPLICATE_TARGET")
                result[str(hour)] = {k: str(v * multiplier) for k, v in zip(FIELDS, units)}
    require(set(result) == {str(h) for h in HOURS}, "MISSING_TARGET")
    return {"targetBars": result, "multiplier": str(multiplier), "monthRecords": checked["records"],
            "monthAnomalies": checked["anomalyCount"]}


def tick_bar(rows):
    require(bool(rows), "EMPTY_TICKS")
    output = {}
    for side, index in (("ASK", 1), ("BID", 2)):
        quotes = [r[index] for r in rows]
        output[side] = dict(zip(FIELDS, map(str, (quotes[0], max(quotes), min(quotes), quotes[-1]))))
    return output


def worker(kind):
    require(kind in URLS, "FROZEN_SCOPE")
    result = {"source": kind, "url": URLS[kind], "requestCount": 1}
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect())
        req = urllib.request.Request(URLS[kind], headers={"User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        with opener.open(req, timeout=20) as response:
            require(response.status == 200 and response.geturl() == URLS[kind], "HTTP_OR_REDIRECT")
            require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            raw = response.read(base.LIMIT + 1)
        require(0 < len(raw) <= base.LIMIT, "BODY_SIZE")
        sha = hashlib.sha256(raw).hexdigest()
        result.update(httpStatus=200, bodyBytes=len(raw), bodySha256=sha)
        if kind in audit.HASHES:
            require(sha == audit.HASHES[kind], "SOURCE_CHANGED")
            payload = candle_targets(raw)
        else:
            # Only this isolated worker's in-memory fixture anchor changes.
            common.START, common.END = ANCHORS[int(kind)], ANCHORS[int(kind)] + base.HOUR
            rows = common.decode_json(raw)
            result.update(common.summary(rows))
            result["zeroVolumeTicks"] = sum(r[3] == 0 or r[4] == 0 for r in rows)
            payload = {"tickBars": tick_bar(rows)}
        result["status"] = "PASS_FORMAT_FIXED_SCOPE"
        return {"result": result, "payload": payload}
    except urllib.error.HTTPError as error:
        result.update(status="STOP_HTTP", httpStatus=error.code)
    except (TimeoutError, urllib.error.URLError):
        result["status"] = "STOP_NETWORK"
    except (ValueError, KeyError, TypeError, ArithmeticError) as error:
        result.update(status="STOP_FORMAT_OR_IDENTITY", errorType=type(error).__name__)
        reason = str(error)
        if 0 < len(reason) <= 40 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    return {"result": result, "payload": None}


def bounded(kind):
    try:
        child = subprocess.run([sys.executable, "-B", __file__, "--worker", kind],
                               capture_output=True, text=True, encoding="utf-8", timeout=20)
        require(child.returncode == 0, "WORKER_EXIT")
        return json.loads(child.stdout)
    except subprocess.TimeoutExpired:
        status = "STOP_DEADLINE"
    except (ValueError, KeyError, TypeError):
        status = "STOP_WORKER"
    return {"result": {"source": kind, "url": URLS[kind], "requestCount": 1, "status": status}, "payload": None}


def compare(candle, ticks, multiplier):
    delta = {k: (Decimal(candle[k]) - Decimal(ticks[k])) / Decimal(multiplier) for k in FIELDS}
    o, h, l, c = (Decimal(candle[k]) for k in FIELDS)
    return {"allFieldsEqual": all(v == 0 for v in delta.values()),
            "candleGeometryValid": 0 < l <= min(o, c) <= max(o, c) <= h,
            "candleMinusTickInCandleUnits": {k: str(v.normalize()) for k, v in delta.items()}}


def self_test():
    t = ANCHORS[20]
    rows = [(t + 1, Decimal("1.10002"), Decimal("1.10000"), 1, 1),
            (t + 1, Decimal("1.10005"), Decimal("1.10003"), 0, 1),
            (t + 2, Decimal("1.10001"), Decimal("1.09999"), 1, 1)]
    bars = tick_bar(rows)
    require(bars["BID"] == dict(zip(FIELDS, ("1.10000", "1.10003", "1.09999", "1.09999"))), "SELF_AGGREGATION")
    require(bars["ASK"]["high"] == "1.10005", "SELF_KEEP_EQUAL_TIME_ZERO_VOLUME")
    require(compare(bars["BID"], bars["BID"], "0.00001")["allFieldsEqual"], "SELF_EQUAL")
    bad = dict(bars["BID"], low="1.10000")
    comparison = compare(bad, bars["BID"], "0.00001")
    require(not comparison["allFieldsEqual"] and not comparison["candleGeometryValid"]
            and comparison["candleMinusTickInCandleUnits"]["low"] == "1", "SELF_MISMATCH")
    sample = {"timestamp": base.epoch(10), "shift": base.HOUR, "multiplier": 0.00001,
              "open": 1.1, "high": 1.1001, "low": 1.0999, "close": 1.1,
              "times": [236, 1], "opens": [0, 1], "highs": [0, 1], "lows": [0, 1],
              "closes": [0, 1], "volumes": [1, 1]}
    targets = candle_targets(json.dumps(sample).encode())
    require(targets["targetBars"]["20"]["open"] == "1.10000"
            and targets["targetBars"]["21"]["open"] == "1.10001", "SELF_TARGETS")
    sample["times"] = [235, 1]
    try:
        candle_targets(json.dumps(sample).encode())
    except ValueError:
        pass
    else:
        raise AssertionError("SELF_MISSING_TARGET")
    for hour in HOURS:
        start = ANCHORS[hour]
        common.START, common.END = start, start + base.HOUR
        sample_tick = {"timestamp": start, "multiplier": 0.00001, "ask": 1.10002, "bid": 1.1,
                       "times": [0, base.HOUR - 1], "asks": [0, 1], "bids": [0, 1],
                       "askVolumes": [1, 1], "bidVolumes": [1, 1]}
        decoded = common.decode_json(json.dumps(sample_tick).encode())
        require(decoded[0][0] == start and decoded[-1][0] == start + base.HOUR - 1, "SELF_HOUR_BOUNDARY")
        sample_tick["times"] = [0, base.HOUR]
        try:
            common.decode_json(json.dumps(sample_tick).encode())
        except ValueError:
            pass
        else:
            raise AssertionError("SELF_HOUR_END_REJECT")
    return 10


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--fetch-fixed-hours", action="store_true")
    group.add_argument("--worker", choices=tuple(URLS), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        print(json.dumps(worker(args.worker)))  # Prices only in the parent-owned pipe.
        return 0
    count = self_test()
    if args.self_test:
        print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0}))
        return 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        candles = dict(zip(("BID", "ASK"), pool.map(bounded, ("BID", "ASK"))))
    responses = list(candles.values())
    comparisons = []
    if all(v["payload"] is not None for v in candles.values()):
        with ThreadPoolExecutor(max_workers=2) as pool:
            ticks = dict(zip(map(str, HOURS), pool.map(bounded, map(str, HOURS))))
        responses.extend(ticks.values())
        if all(v["payload"] is not None for v in ticks.values()):
            for hour in HOURS:
                for side in ("BID", "ASK"):
                    c = candles[side]["payload"]
                    comparisons.append({"hour": hour, "side": side,
                        **compare(c["targetBars"][str(hour)], ticks[str(hour)]["payload"]["tickBars"][side], c["multiplier"])})
    status = ("STOP_COMPARISON_UNAVAILABLE" if len(comparisons) != 4 else
              "PASS_TWO_HOUR_PARITY_ONLY" if all(c["allFieldsEqual"] for c in comparisons) else "STOP_TICK_CANDLE_MISMATCH")
    print(json.dumps({"identity": IDENTITY, "status": status, "sources": [v["result"] for v in responses],
                      "comparisons": comparisons, "syntheticCasesPassed": count, "pnlComputed": False,
                      "signalsComputed": False, "rawFilesWritten": 0, "sourceRowsRepaired": 0}))
    return 0 if status == "PASS_TWO_HOUR_PARITY_ONLY" else 1


if __name__ == "__main__":
    raise SystemExit(main())
