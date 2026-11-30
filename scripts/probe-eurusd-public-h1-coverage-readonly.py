"""Frozen 2024 H1 source/calendar diagnostic; no strategies, trades or file writes."""
import argparse
import copy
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

HELPER = Path(__file__).with_name("probe-eurusd-public-tick-parity-readonly.py")
if hashlib.sha256(HELPER.read_bytes()).hexdigest() != "5cac014e5492c6915af674e131e63180ec969a30bebcc241a7eb157d4f259f94":
    raise RuntimeError("FROZEN_HELPER_CHANGED")
spec = importlib.util.spec_from_file_location("fixed_tick_helpers", HELPER)
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)  # Decimal rounding traps; pure helpers, no network.
require, integer, number = common.require, common.integer, common.number
IDENTITY = "EURUSD_PUBLIC_H1_COVERAGE_20260927"
HOUR = 3600000
LIMIT = 2 * 1024 * 1024
SIDES = ("BID", "ASK")


def epoch(month):
    return int(datetime(2024 if month <= 12 else 2025, month if month <= 12 else 1,
                        1, tzinfo=timezone.utc).timestamp() * 1000)


def url(month, side):
    require(type(month) is int and 1 <= month <= 12 and side in SIDES, "FROZEN_SCOPE")
    return f"https://jetta.dukascopy.com/v1/candles/hour/EUR-USD/{side}/2024/{month}"


def decode(raw, month):
    require(0 < len(raw) <= LIMIT, "BODY_SIZE")
    data = json.loads(raw.decode("utf-8"), parse_float=Decimal,
                      parse_constant=lambda _: require(False, "NONFINITE_JSON"),
                      object_pairs_hook=common.unique_object)
    require(type(data) is dict, "ROOT_TYPE")
    columns = [data[key] for key in ("times", "opens", "highs", "lows", "closes", "volumes")]
    require(all(type(column) is list for column in columns), "COLUMN_TYPE")
    require(all(len(column) == len(columns[0]) for column in columns), "COLUMN_LENGTH")
    require(0 < len(columns[0]) <= (epoch(month + 1) - epoch(month)) // HOUR, "ROW_COUNT")
    timestamp = integer(data["timestamp"])
    require(timestamp == epoch(month) and integer(data["shift"]) == HOUR, "TIME_CONTRACT")
    multiplier = number(data["multiplier"])
    require(multiplier > 0, "MULTIPLIER")
    units = [integer(number(data[key]) / multiplier) for key in ("open", "high", "low", "close")]
    rows = []
    for dt, do, dh, dl, dc, volume in zip(*columns):
        dt = integer(dt)
        require(dt >= 0 and (not rows or dt > 0), "TIME_ORDER")
        timestamp += dt * HOUR
        require(epoch(month) <= timestamp < epoch(month + 1), "TIME_WINDOW")
        units = [integer(value + integer(delta)) for value, delta in zip(units, (do, dh, dl, dc))]
        o, h, l, c = [value * multiplier for value in units]
        require(0 < l <= min(o, c) <= max(o, c) <= h, "OHLC_GEOMETRY")
        volume = number(volume)
        require(volume >= 0, "VOLUME")
        rows.append((timestamp, o, h, l, c, volume))
    return rows


def nominal_open(timestamp):
    d = datetime.fromtimestamp(timestamp / 1000, timezone.utc)
    # Official 2024 switch dates; this is a nominal schedule, not holiday evidence.
    cutoff = 21 if (3, 10) <= (d.month, d.day) < (11, 3) else 22
    return d.weekday() < 4 or (d.weekday() == 4 and d.hour < cutoff) or (d.weekday() == 6 and d.hour >= cutoff)


def digest(rows):
    canonical = "\n".join("|".join(str(v) if i == 0 else str(v.normalize())
                                   for i, v in enumerate(row)) for row in rows)
    return hashlib.sha256(canonical.encode()).hexdigest()


def iso(timestamp):
    return datetime.fromtimestamp(timestamp / 1000, timezone.utc).isoformat().replace("+00:00", "Z")


def ranges(timestamps):
    result = []
    for t in sorted(timestamps):
        if result and result[-1][1] == t:
            result[-1][1] += HOUR
        else:
            result.append([t, t + HOUR])
    return [{"from": iso(a), "toExclusive": iso(b), "hours": (b - a) // HOUR} for a, b in result]


def coverage(bid, ask, month):
    require([row[0] for row in bid] == [row[0] for row in ask], "SIDE_TIME_ALIGNMENT")
    require(all(all(a >= b for a, b in zip(ar[1:5], br[1:5])) for br, ar in zip(bid, ask)), "SIDE_PRICE_GEOMETRY")
    bm, am = {r[0]: r for r in bid}, {r[0]: r for r in ask}
    observed = set(bm)
    expected = {t for t in range(epoch(month), epoch(month + 1), HOUR) if nominal_open(t)}
    zero = {t for t in observed if bm[t][5] == 0 or am[t][5] == 0}
    bars, partial, incomplete = [], 0, 0
    for t in range(epoch(month), epoch(month + 1), 4 * HOUR):
        hours = [t + k * HOUR for k in range(4)]
        scheduled = sum(h in expected for h in hours)
        if 0 < scheduled < 4:
            partial += 1
        if scheduled != 4:
            continue
        if any(h not in observed or h in zero for h in hours):
            incomplete += 1
            continue
        sides = []
        for mapping in (bm, am):
            group = [mapping[h] for h in hours]
            sides.extend((group[0][1], max(r[2] for r in group), min(r[3] for r in group), group[-1][4]))
        # availability is an explicit construction convention, not historical receipt proof.
        bars.append((t, *sides, Decimal(t + 4 * HOUR)))
    exceptions = expected - observed or observed - expected or zero
    return {"month": month, "status": "REVIEW_CALENDAR_EXCEPTIONS" if exceptions else "PASS_NOMINAL_COVERAGE_ONLY",
            "pairedH1": len(observed), "nominalOpenH1": len(expected),
            "missingNominalH1": len(expected - observed), "outsideNominalH1": len(observed - expected),
            "zeroVolumeH1": len(zero), "missingNominalRanges": ranges(expected - observed),
            "outsideNominalRanges": ranges(observed - expected), "zeroVolumeRanges": ranges(zero),
            "fullH4": len(bars), "incompleteFullSessionH4": incomplete, "partialSessionH4": partial,
            "h4SequenceSha256": digest(bars), "filledBars": 0, "availableAtRule": "UTC_BUCKET_END"}


def fetch_one(month, side):
    address = url(month, side)
    result = {"month": month, "side": side, "url": address, "requestCount": 1}
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), common.NoRedirect())
        req = urllib.request.Request(address, headers={"User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        with opener.open(req, timeout=20) as response:
            require(response.status == 200 and response.geturl() == address, "HTTP_OR_REDIRECT")
            require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            raw = response.read(LIMIT + 1)
        require(0 < len(raw) <= LIMIT, "BODY_SIZE")
        result.update({"httpStatus": 200, "bodyBytes": len(raw), "bodySha256": hashlib.sha256(raw).hexdigest()})
        rows = decode(raw, month)
        result.update({"status": "PASS_RESPONSE_STRUCTURE", "records": len(rows), "sequenceSha256": digest(rows)})
        return result, rows
    except urllib.error.HTTPError as error:
        result.update({"status": "STOP_HTTP", "httpStatus": error.code})
    except (TimeoutError, urllib.error.URLError):
        result["status"] = "STOP_NETWORK"
    except (ValueError, KeyError, TypeError, ArithmeticError) as error:
        result.update({"status": "STOP_FORMAT", "errorType": type(error).__name__})
        reason = str(error)
        if 0 < len(reason) <= 40 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    return result, None


def bounded(month, side):
    try:
        child = subprocess.run([sys.executable, "-B", __file__, "--worker", str(month), side],
                               capture_output=True, text=True, encoding="utf-8", timeout=20)
        payload = json.loads(child.stdout)
        rows = payload["rows"]
        if rows is None:
            return payload["result"], None
        require(child.returncode == 0, "WORKER_EXIT")
        rows = [(int(r[0]), *(Decimal(v) for v in r[1:])) for r in rows]
        return payload["result"], rows
    except subprocess.TimeoutExpired:
        reason = "STOP_DEADLINE"
    except (ValueError, KeyError, TypeError, ArithmeticError):
        reason = "STOP_WORKER"
    return {"month": month, "side": side, "url": url(month, side), "requestCount": 1, "status": reason}, None


def self_test():
    sample = {"timestamp": epoch(1), "shift": HOUR, "multiplier": 0.00001,
              "open": 1.1, "high": 1.1001, "low": 1.0999, "close": 1.1,
              "times": [0, 1, 1, 1], "opens": [0, 0, 0, 0], "highs": [0, 0, 0, 0],
              "lows": [0, 0, 0, 0], "closes": [0, 0, 0, 0], "volumes": [1, 2, 3, 4]}
    enc = lambda v: json.dumps(v).encode()
    rows = decode(enc(sample), 1)
    stats = coverage(rows, rows, 1)
    require(stats["fullH4"] == 1 and stats["filledBars"] == 0 and len(rows) == 4, "SELF_POSITIVE")
    count = 1
    cases = [("timestamp", epoch(1) // 1000), ("shift", 1), ("times", [0, 0, 1, 1]),
             ("times", [0, -1, 1, 1]), ("times", [0, 744, 1, 1]), ("times", [0, 1.5, 1, 1]),
             ("opens", [0]), ("open", None), ("open", True), ("open", 1.100001),
             ("high", 1), ("volumes", [1, -1, 1, 1]), ("multiplier", 0)]
    for key, value in cases:
        bad = copy.deepcopy(sample)
        bad[key] = value
        try:
            decode(enc(bad), 1)
        except (ValueError, KeyError, TypeError, ArithmeticError):
            count += 1
        else:
            raise AssertionError("SELF_NEGATIVE_NOT_REJECTED")
    for raw in (b'{"timestamp":1,"timestamp":2}', b'{"timestamp":NaN}',
                enc(sample).replace(b'"open": 1.1,', b'"open": 1.100000000000000000000000000001,')):
        try:
            decode(raw, 1)
        except (ValueError, KeyError, TypeError, ArithmeticError):
            count += 1
        else:
            raise AssertionError("SELF_MALFORMED_NOT_REJECTED")
    gap = copy.deepcopy(sample)
    gap["times"] = [0, 1, 2, 1]
    gapped = decode(enc(gap), 1)
    require(len(gapped) == 4 and coverage(gapped, gapped, 1)["fullH4"] == 0, "SELF_NO_FILL")
    count += 1
    zero = copy.deepcopy(sample)
    zero["volumes"][0] = 0
    zr = decode(enc(zero), 1)
    require(coverage(zr, zr, 1)["fullH4"] == 0 and coverage(zr, zr, 1)["zeroVolumeH1"] == 1, "SELF_ZERO")
    count += 1
    for bid, ask in ((rows, rows[:-1]), (rows, [(r[0], *(v - Decimal("0.1") for v in r[1:5]), r[5]) for r in rows])):
        try:
            coverage(bid, ask, 1)
        except ValueError:
            count += 1
        else:
            raise AssertionError("SELF_SIDE_NOT_REJECTED")
    for date, expected in (("2024-03-03T21:00", False), ("2024-03-03T22:00", True),
                           ("2024-03-10T20:00", False), ("2024-03-10T21:00", True),
                           ("2024-11-03T21:00", False), ("2024-11-03T22:00", True)):
        t = int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp() * 1000)
        require(nominal_open(t) is expected, "SELF_CALENDAR")
        count += 1
    varied = copy.deepcopy(sample)
    varied.update(opens=[0, 1, 1, 1], highs=[0, 3, 1, -1], lows=[0, 1, -2, 1], closes=[0, 1, 2, -1])
    vr = decode(enc(varied), 1)
    expected_ohlc = tuple(Decimal(v) for v in ("1.1", "1.10014", "1.09989", "1.10002"))
    expected_bar = (epoch(1), *expected_ohlc, *expected_ohlc, Decimal(epoch(1) + 4 * HOUR))
    require(coverage(vr, vr, 1)["h4SequenceSha256"] == digest([expected_bar]), "SELF_AGGREGATE")
    count += 1
    shifted = copy.deepcopy(sample)
    shifted["times"] = [1, 1, 1, 1]
    sr = decode(enc(shifted), 1)
    require(coverage(sr, sr, 1)["fullH4"] == 0, "SELF_UTC_ALIGNMENT")
    count += 1
    sunday = copy.deepcopy(sample)
    sunday["times"] = [6 * 24 + 20, 1, 1, 1]
    su = decode(enc(sunday), 1)
    ss = coverage(su, su, 1)
    require(ss["fullH4"] == 0 and ss["outsideNominalH1"] == 2, "SELF_PARTIAL_SESSION")
    count += 1
    empty = copy.deepcopy(sample)
    for key in ("times", "opens", "highs", "lows", "closes", "volumes"):
        empty[key] = []
    try:
        decode(enc(empty), 1)
    except ValueError:
        count += 1
    else:
        raise AssertionError("SELF_EMPTY_NOT_REJECTED")
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--fetch-fixed-year", action="store_true")
    group.add_argument("--worker", nargs=2, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        month, side = int(args.worker[0]), args.worker[1]
        result, rows = fetch_one(month, side)
        print(json.dumps({"result": result, "rows": [[r[0], *(str(v) for v in r[1:])] for r in rows] if rows is not None else None}))
        return 0 if rows is not None else 1
    count = self_test()
    if args.self_test:
        print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0}))
        return 0
    source_results, months = [], []
    status = "COMPLETE_STRUCTURE_CALENDAR_REVIEW_REQUIRED"
    for month in range(1, 13):
        with ThreadPoolExecutor(max_workers=2) as pool:
            pair = list(pool.map(lambda side: bounded(month, side), SIDES))
        source_results.extend(item[0] for item in pair)
        if any(rows is None for _, rows in pair):
            status = "STOP_SOURCE_INCOMPLETE"
            break
        try:
            months.append(coverage(pair[0][1], pair[1][1], month))
        except ValueError as error:
            status = "STOP_" + str(error)
            break
        print(json.dumps({"event": "month_complete", **months[-1]}), flush=True)
    totals = {key: sum(m[key] for m in months) for key in ("pairedH1", "nominalOpenH1", "missingNominalH1",
              "outsideNominalH1", "zeroVolumeH1", "fullH4", "incompleteFullSessionH4", "partialSessionH4")}
    report = {"identity": IDENTITY, "status": status, "completedMonths": len(months), "totals": totals,
              "sources": source_results, "months": months, "syntheticCasesPassed": count,
              "strictCalendarAccepted": False, "historicalPublicationCertified": False,
              "signalsComputed": False, "pnlComputed": False, "holdoutAccessed": False, "rawFilesWritten": 0}
    print(json.dumps(report), flush=True)
    return 0 if len(months) == 12 else 1


if __name__ == "__main__":
    raise SystemExit(main())
