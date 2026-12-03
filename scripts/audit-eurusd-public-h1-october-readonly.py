"""Exact frozen October-payload geometry diagnosis, not data repair or strategy."""
from datetime import datetime, timezone
from fractions import Fraction
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import urllib.error
import urllib.request

PARENT = Path(__file__).with_name("probe-eurusd-public-h1-coverage-readonly.py")
if hashlib.sha256(PARENT.read_bytes()).hexdigest() != "cb9f9b2ec42f8f3871bb3f7219dd0c0fc3f52e5231f6dc28765d0b1bbc48c52d":
    raise RuntimeError("FROZEN_PARENT_CHANGED")
spec = importlib.util.spec_from_file_location("frozen_coverage", PARENT)
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
require = base.require
IDENTITY = "EURUSD_PUBLIC_H1_OCTOBER_GEOMETRY_AUDIT_20260927"
HASHES = {"BID": "334edf0fd139d2dcc19f0698a60450adf165c73fb9b1c753bc9b4b2ad58cc307",
          "ASK": "93c8349ee6cab9e8639e3a99354a88703f091646cd2a64e52897b31b61a71c3c"}


def integral(value):
    require(type(value) in (int, Fraction), "NUMERIC_TYPE")
    require(Fraction(value).denominator == 1 and abs(value) <= 2**53 - 1, "INTEGER_GRID")
    return int(value)


def inspect(raw):
    d = json.loads(raw, parse_float=Fraction,
                   parse_constant=lambda _: require(False, "NONFINITE_JSON"), object_pairs_hook=base.common.unique_object)
    timestamp = integral(d["timestamp"])
    require(timestamp == base.epoch(10) and integral(d["shift"]) == base.HOUR, "TIME_CONTRACT")
    columns = [d[k] for k in ("times", "opens", "highs", "lows", "closes", "volumes")]
    require(all(type(c) is list and len(c) == len(columns[0]) for c in columns), "COLUMN_LENGTH")
    require(0 < len(columns[0]) <= 744, "ROW_COUNT")
    m = d["multiplier"]
    require(type(m) in (int, Fraction) and m > 0, "MULTIPLIER")
    units = [integral(Fraction(d[k]) / m) for k in ("open", "high", "low", "close")]
    anomalies = []
    for i, (dt, do, dh, dl, dc, vol) in enumerate(zip(*columns)):
        dt = integral(dt)
        require(dt >= 0 and (i == 0 or dt > 0), "TIME_ORDER")
        timestamp += dt * base.HOUR
        require(base.epoch(10) <= timestamp < base.epoch(11), "TIME_WINDOW")
        require(type(vol) in (int, Fraction) and vol >= 0, "VOLUME")
        units = [integral(v + integral(delta)) for v, delta in zip(units, (do, dh, dl, dc))]
        o, h, l, c = units
        violations = {name: distance for name, distance in
                      (("LOW_ABOVE_OPEN", l - o), ("LOW_ABOVE_CLOSE", l - c),
                       ("OPEN_ABOVE_HIGH", o - h), ("CLOSE_ABOVE_HIGH", c - h),
                       ("LOW_ABOVE_HIGH", l - h), ("NONPOSITIVE_LOW", 1 - l)) if distance > 0}
        if violations:
            anomalies.append({"index": i, "time": base.iso(timestamp), "violationsInPriceUnits": violations,
                              "zeroVolume": vol == 0})
    return {"records": len(columns[0]), "anomalyCount": len(anomalies), "anomalies": anomalies}


def worker(side):
    address = base.url(10, side)
    result = {"side": side, "url": address, "requestCount": 1}
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), base.common.NoRedirect())
        req = urllib.request.Request(address, headers={"User-Agent": "QuantMatrix-research-readonly/1.0", "Accept-Encoding": "identity"})
        with opener.open(req, timeout=20) as response:
            require(response.status == 200 and response.geturl() == address, "HTTP_OR_REDIRECT")
            require(response.headers.get("Content-Encoding", "identity") == "identity", "HTTP_ENCODING")
            raw = response.read(base.LIMIT + 1)
        require(0 < len(raw) <= base.LIMIT, "BODY_SIZE")
        sha = hashlib.sha256(raw).hexdigest()
        result.update(httpStatus=200, bodySha256=sha, bodyBytes=len(raw))
        require(sha == HASHES[side], "SOURCE_CHANGED")
        result.update(status="EXACT_PAYLOAD_DIAGNOSED", **inspect(raw))
    except urllib.error.HTTPError as error:
        result.update(status="STOP_HTTP", httpStatus=error.code)
    except (TimeoutError, urllib.error.URLError):
        result.update(status="STOP_NETWORK")
    except (ValueError, KeyError, TypeError, ArithmeticError) as error:
        result.update(status="STOP_FORMAT_OR_IDENTITY", errorType=type(error).__name__)
        reason = str(error)
        if 0 < len(reason) <= 40 and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ_" for c in reason):
            result["reason"] = reason
    return result


def self_test():
    sample = {"timestamp": base.epoch(10), "shift": base.HOUR, "multiplier": 0.00001,
              "open": 1.1, "high": 1.1001, "low": 1.0999, "close": 1.1,
              "times": [0], "opens": [0], "highs": [0], "lows": [0], "closes": [0], "volumes": [1]}
    enc = lambda: json.dumps(sample).encode()
    require(inspect(enc())["anomalyCount"] == 0, "SELF_POSITIVE")
    sample["closes"] = [11]
    result = inspect(enc())
    require(result["anomalyCount"] == 1 and result["anomalies"][0]["violationsInPriceUnits"] == {"CLOSE_ABOVE_HIGH": 1}, "SELF_HIGH")
    sample["closes"] = [-11]
    require(inspect(enc())["anomalies"][0]["violationsInPriceUnits"] == {"LOW_ABOVE_CLOSE": 1}, "SELF_LOW")
    return 3


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--worker" and sys.argv[2] in HASHES:
        print(json.dumps(worker(sys.argv[2])))
    else:
        require(sys.argv[1:] in (["--self-test"], ["--fetch-fixed-payloads"]), "MODE_REQUIRED")
        count = self_test()
        if sys.argv[1] == "--self-test":
            print(json.dumps({"identity": IDENTITY, "syntheticCasesPassed": count, "networkRequests": 0}))
        else:
            results = []
            for side in HASHES:
                try:
                    child = subprocess.run([sys.executable, "-B", __file__, "--worker", side],
                                           capture_output=True, text=True, encoding="utf-8", timeout=20)
                    require(child.returncode == 0, "WORKER_EXIT")
                    results.append(json.loads(child.stdout))
                except subprocess.TimeoutExpired:
                    results.append({"side": side, "status": "STOP_DEADLINE", "requestCount": 1})
                except (ValueError, KeyError, TypeError):
                    results.append({"side": side, "status": "STOP_WORKER", "requestCount": 1})
            print(json.dumps({"identity": IDENTITY, "sources": results, "syntheticCasesPassed": count,
                              "sourceRowsRepaired": 0, "signalsComputed": False, "pnlComputed": False,
                              "rawFilesWritten": 0}))
