"""Fixed 2024 source-format diagnostic. No trades, strategy, cache or file writes."""
import argparse
import copy
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal, Inexact, Rounded, getcontext
import hashlib
import json
import lzma
import math
import struct
import subprocess
import sys
import urllib.error
import urllib.request

# This isolated diagnostic rejects any Decimal rounding, including during the
# grid division, rather than silently rounding two unequal quotes into parity.
getcontext().traps[Inexact] = True
getcontext().traps[Rounded] = True

IDENTITY = "EURUSD_PUBLIC_TICK_REPRESENTATION_PARITY_20260927"
START = int(datetime(2024, 1, 15, 12, tzinfo=timezone.utc).timestamp() * 1000)
END = START + 3600000
LIMIT = 2 * 1024 * 1024
DECODE_LIMIT = 16 * 1024 * 1024
LEGACY_SHA = "5a25514433c36b778ab087b4fa070d277b76ca4f41057889e588c0d4397b4d2c"
URLS = {
    "legacy": "https://datafeed.dukascopy.com/datafeed/EURUSD/2024/00/15/12h_ticks.bi5",
    "json": "https://jetta.dukascopy.com/v1/ticks/EUR-USD/2024/1/15/12",
}


def require(ok, code):
    if not ok:
        raise ValueError(code)


def number(value):
    require(type(value) in (int, Decimal), "NUMERIC_TYPE")
    value = Decimal(value)
    require(value.is_finite(), "NONFINITE")
    return value


def integer(value):
    value = number(value)
    require(value == value.to_integral_value(), "NONINTEGER")
    require(abs(value) <= 2**53 - 1, "UNSAFE_INTEGER")
    return int(value)


def validate(rows):
    require(bool(rows), "EMPTY_ROWS")
    previous = START
    for timestamp, ask, bid, ask_volume, bid_volume in rows:
        require(type(timestamp) is int and START <= timestamp < END, "TIME_WINDOW")
        require(timestamp >= previous, "TIME_REVERSAL")
        require(ask.is_finite() and bid.is_finite() and ask >= bid > 0, "QUOTE_GEOMETRY")
        require(all(math.isfinite(v) and v >= 0 for v in (ask_volume, bid_volume)), "VOLUME")
        previous = timestamp
    return rows


def decode_legacy(raw, expected_sha=LEGACY_SHA):
    require(0 < len(raw) <= LIMIT, "BODY_SIZE")
    require(hashlib.sha256(raw).hexdigest() == expected_sha, "LEGACY_CONTENT_CHANGED")
    decoder = lzma.LZMADecompressor()
    data = decoder.decompress(raw, max_length=DECODE_LIMIT + 1)
    require(decoder.eof and not decoder.unused_data and len(data) <= DECODE_LIMIT, "LZMA_BOUNDARY")
    require(len(data) > 0 and len(data) % 20 == 0, "RECORD_LAYOUT")
    rows = [(START + t, Decimal(a) / 100000, Decimal(b) / 100000, av, bv)
            for t, a, b, av, bv in struct.iter_unpack(">IIIff", data)]
    return validate(rows)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "DUPLICATE_JSON_KEY")
        result[key] = value
    return result


def decode_json(raw):
    require(0 < len(raw) <= LIMIT, "BODY_SIZE")
    data = json.loads(raw.decode("utf-8"), parse_float=Decimal,
                      parse_constant=lambda _: require(False, "NONFINITE_JSON"),
                      object_pairs_hook=unique_object)
    require(type(data) is dict, "ROOT_TYPE")
    require(all(key in data for key in ("timestamp", "multiplier", "ask", "bid",
                "times", "asks", "bids", "askVolumes", "bidVolumes")), "MISSING_FIELD")
    columns = [data[key] for key in ("times", "asks", "bids", "askVolumes", "bidVolumes")]
    require(all(type(column) is list for column in columns), "COLUMN_TYPE")
    require(all(len(column) == len(columns[0]) for column in columns), "COLUMN_LENGTH")
    timestamp = integer(data["timestamp"])
    require(timestamp == START, "BASE_TIME_CONTRACT")
    multiplier = number(data["multiplier"])
    require(multiplier > 0, "MULTIPLIER")
    ask_units = integer(number(data["ask"]) / multiplier)
    bid_units = integer(number(data["bid"]) / multiplier)
    rows = []
    for dt, da, db, av, bv in zip(*columns):
        dt = integer(dt)
        require(dt >= 0, "NEGATIVE_TIME_DELTA")
        timestamp += dt
        ask_units += integer(da)
        bid_units += integer(db)
        require(max(abs(timestamp), abs(ask_units), abs(bid_units)) <= 2**53 - 1, "CUMULATIVE_OVERFLOW")
        rows.append((timestamp, ask_units * multiplier, bid_units * multiplier,
                     number(av), number(bv)))
    return validate(rows)


def triples(rows):
    return [row[:3] for row in rows]


def summary(rows):
    canonical = "\n".join(f"{t}|{a.normalize()}|{b.normalize()}" for t, a, b in triples(rows))
    return {"records": len(rows), "firstTime": rows[0][0], "lastTime": rows[-1][0],
            "minuteBuckets": len({(row[0] - START) // 60000 for row in rows}),
            "timeQuoteSequenceSha256": hashlib.sha256(canonical.encode()).hexdigest()}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_one(kind):
    result = {"source": kind, "url": URLS[kind], "requestCount": 1}
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        request = urllib.request.Request(URLS[kind], headers={
            "User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        with opener.open(request, timeout=20) as response:
            require(response.status == 200 and response.geturl() == URLS[kind], "HTTP_OR_REDIRECT")
            require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            raw = response.read(LIMIT + 1)
        require(0 < len(raw) <= LIMIT, "BODY_SIZE")
        result.update({"httpStatus": 200, "bodyBytes": len(raw),
                       "bodySha256": hashlib.sha256(raw).hexdigest()})
        rows = decode_legacy(raw) if kind == "legacy" else decode_json(raw)
        result.update({"status": "PASS_SOURCE_SAMPLE_ONLY", **summary(rows)})
        return result, rows
    except urllib.error.HTTPError as error:
        result.update({"status": "STOP_HTTP", "httpStatus": error.code})
    except (TimeoutError, urllib.error.URLError):
        result.update({"status": "STOP_NETWORK"})
    except (ValueError, KeyError, TypeError, ArithmeticError, lzma.LZMAError) as error:
        # No response body or prices in error output.
        result.update({"status": "STOP_FORMAT", "errorType": type(error).__name__})
        reason = str(error)
        if 0 < len(reason) <= 40 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    return result, None


def fetch_bounded(kind):
    # A separate, disposable child makes DNS/connect/TLS/body/parsing share one
    # deadline; a socket timeout alone would permit an indefinitely slow stream.
    try:
        child = subprocess.run([sys.executable, "-B", __file__, "--worker", kind],
                               capture_output=True, text=True, encoding="utf-8", timeout=20)
        payload = json.loads(child.stdout)
        result, wire_rows = payload["result"], payload["triples"]
        if wire_rows is None:
            return result, None
        require(child.returncode == 0, "WORKER_EXIT")
        rows = [(integer(t), Decimal(a), Decimal(b), 0, 0) for t, a, b in wire_rows]
        return result, validate(rows)
    except subprocess.TimeoutExpired:
        return {"source": kind, "url": URLS[kind], "requestCount": 1, "status": "STOP_DEADLINE"}, None
    except (ValueError, KeyError, TypeError, ArithmeticError):
        return {"source": kind, "url": URLS[kind], "requestCount": 1, "status": "STOP_WORKER"}, None


def self_test():
    sample = {"timestamp": START, "multiplier": 0.00001, "ask": 1.10002, "bid": 1.10000,
              "times": [96, 0, 60100], "asks": [0, 1, -1], "bids": [0, 1, -1],
              "askVolumes": [1000000, 2000000, 3000000], "bidVolumes": [2000000, 3000000, 4000000]}
    encoded = lambda value: json.dumps(value).encode()
    rows = decode_json(encoded(sample))
    packed = b"".join(struct.pack(">IIIff", t - START, int(a * 100000), int(b * 100000),
                                 float(av) / 1e6, float(bv) / 1e6) for t, a, b, av, bv in rows)
    compressed = lzma.compress(packed)
    legacy = decode_legacy(compressed, hashlib.sha256(compressed).hexdigest())
    require(triples(rows) == triples(legacy) and len(rows) == 3 and rows[0][0] == rows[1][0], "SELF_POSITIVE")
    count = 1
    cases = [("timestamp", START // 1000), ("times", [96, -1, 60100]),
             ("times", [96, 3600000, 0]), ("asks", [0]), ("ask", None),
             ("ask", True), ("ask", 1.09900), ("bidVolumes", [1, -1, 1]),
             ("multiplier", 0), ("ask", 1.100021)]
    for field, value in cases:
        bad = copy.deepcopy(sample)
        bad[field] = value
        try:
            decode_json(encoded(bad))
        except (ValueError, TypeError):
            count += 1
        else:
            raise AssertionError("SELF_NEGATIVE_NOT_REJECTED")
    for raw in (b"{}", b'{"timestamp":1,"timestamp":2}', b'{"timestamp":NaN}',
                encoded(sample).replace(b"1.10002", b"1.100020000000000000000000000001")):
        try:
            decode_json(raw)
        except (ValueError, ArithmeticError):
            count += 1
        else:
            raise AssertionError("SELF_MALFORMED_NOT_REJECTED")
    try:
        decode_legacy(compressed, "0" * 64)
    except ValueError:
        count += 1
    else:
        raise AssertionError("SELF_HASH_NOT_REJECTED")
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--fetch-fixed-sample", action="store_true")
    group.add_argument("--worker", choices=tuple(URLS), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        result, rows = fetch_one(args.worker)
        wire_rows = [[t, str(a), str(b)] for t, a, b in triples(rows)] if rows is not None else None
        # Raw values stay in the parent's private pipe, never in final stdout.
        print(json.dumps({"result": result, "triples": wire_rows}))
        return 0 if rows is not None else 1
    count = self_test()  # Never request market data unless pure checks pass first.
    if args.self_test:
        print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0}))
        return 0
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(fetch_bounded, ("legacy", "json")))
    old, new = results[0][1], results[1][1]
    compared = old is not None and new is not None
    mismatches = (sum(a != b for a, b in zip(triples(old), triples(new))) + abs(len(old) - len(new))) if compared else None
    passed = compared and mismatches == 0
    print(json.dumps({"identity": IDENTITY, "status": "PASS_SAMPLE_PARITY_ONLY" if passed else "STOP_SAMPLE_PARITY_UNVERIFIED",
                      "sources": [item[0] for item in results], "compared": compared,
                      "mismatchedRecords": mismatches, "syntheticCasesPassed": count,
                      "signalsComputed": False, "pnlComputed": False, "rawFilesWritten": 0}))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
