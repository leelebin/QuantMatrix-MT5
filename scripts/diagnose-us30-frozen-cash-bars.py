"""Offline fixed-snapshot event-time bars and quote costs; no strategy outcomes."""
import argparse
from decimal import Decimal
import hashlib
import importlib.util
import json
import math
from pathlib import Path

CAPTURE = Path(__file__).with_name("capture-us30-january-cash-ticks.py")
if hashlib.sha256(CAPTURE.read_bytes()).hexdigest() != "bd01b4f0d3cd99c5ac33f689185b51550ead720b467cba871d379fba32177f4d":
    raise RuntimeError("FROZEN_CAPTURE_CHANGED")
spec = importlib.util.spec_from_file_location("frozen_us30_source", CAPTURE)
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)
require = source.require
IDENTITY = "US30_JANUARY_EVENT_TIME_BAR_COST_DIAGNOSTIC_20260929"
MANIFEST_SHA = "7116521bfe1e5700c768c2d6dddc3ffc7b72f5157ef0934e2c140c80c2e75386"
OUTPUT = Path(__file__).resolve().parents[1] / "reports" / "us30-january-event-time-bar-cost-20260929.json"


def new_bar(start, width, row):
    timestamp, ask, bid, *_ = row
    return {"start": start, "end": start + width, "firstTime": timestamp, "lastTime": timestamp,
            "ask": [ask] * 4, "bid": [bid] * 4, "minutes": {timestamp // 60000}, "ticks": 1}


def aggregate(rows, minutes):
    require(minutes in (1, 5), "FROZEN_BAR_SIZE")
    width = minutes * 60000
    bars = []
    previous = None
    for row in rows:
        timestamp, ask, bid, *_ = row
        require(previous is None or timestamp >= previous, "UNSORTED_TICKS")
        require(ask >= bid > 0, "QUOTE_GEOMETRY")
        previous = timestamp
        start = timestamp // width * width
        if not bars or bars[-1]["start"] != start:
            bars.append(new_bar(start, width, row))
        else:
            bar = bars[-1]
            bar["lastTime"] = timestamp
            bar["minutes"].add(timestamp // 60000)
            bar["ticks"] += 1
            for side, price in (("ask", ask), ("bid", bid)):
                bar[side][1] = max(bar[side][1], price)
                bar[side][2] = min(bar[side][2], price)
                bar[side][3] = price
    return bars


def assert_complete(bars, expected_starts, minutes):
    require([b["start"] for b in bars] == expected_starts, "BAR_START_SET")
    for bar in bars:
        require(bar["minutes"] == set(range(bar["start"] // 60000, bar["end"] // 60000)), "BAR_MINUTE_GAP")
        require(bar["end"] - bar["start"] == minutes * 60000
                and bar["start"] <= bar["firstTime"] <= bar["lastTime"] < bar["end"], "BAR_TIME_BOUNDARY")
        for side in ("ask", "bid"):
            op, hi, lo, cl = bar[side]
            require(0 < lo <= min(op, cl) <= max(op, cl) <= hi, "BAR_GEOMETRY")


def percentiles(values):
    require(bool(values), "EMPTY_DISTRIBUTION")
    ordered = sorted(values)
    return {f"p{p}": str(ordered[max(0, math.ceil(len(ordered) * p / 100) - 1)]) for p in (0, 50, 90, 99, 100)}


def canonical_hash(bars):
    text = "\n".join("|".join(map(str, [b["start"], b["end"], *b["bid"], *b["ask"], b["ticks"]])) for b in bars)
    return hashlib.sha256(text.encode()).hexdigest()


def self_test():
    rows = [(m * 60000, Decimal(12 + m), Decimal(10 + m)) for m in range(10)]
    m1, m5 = aggregate(rows, 1), aggregate(rows, 5)
    assert_complete(m1, list(range(0, 600000, 60000)), 1)
    assert_complete(m5, [0, 300000], 5)
    require(m5[0]["bid"] == list(map(Decimal, (10, 14, 10, 14))) and m5[1]["bid"][0] == 15, "SELF_HALF_OPEN")
    count = 3
    tied = aggregate(rows[:1] + [(0, Decimal(20), Decimal(18))] + rows[1:5], 5)
    require(tied[0]["bid"] == list(map(Decimal, (10, 18, 10, 14))) and tied[0]["ticks"] == 6, "SELF_EQUAL_TIME_ORDER")
    count += 1
    for broken, starts in ((rows[:4], [0]), (rows[:5] + rows[6:], [0, 300000]), (rows[5:], [0, 300000])):
        try:
            assert_complete(aggregate(broken, 5), starts, 5)
        except ValueError:
            count += 1
        else:
            raise AssertionError("SELF_MISSING_MINUTE_OR_BAR_ACCEPTED")
    for broken in (rows[::-1], [(0, Decimal(1), Decimal(2))]):
        try:
            aggregate(broken, 1)
        except ValueError:
            count += 1
        else:
            raise AssertionError("SELF_INVALID_QUOTES_ACCEPTED")
    require(percentiles(list(map(Decimal, (1, 2, 3, 4)))) == {
        "p0": "1", "p50": "2", "p90": "4", "p99": "4", "p100": "4"}, "SELF_NEAREST_RANK")
    count += 1
    require(canonical_hash(m5) != canonical_hash(tied), "SELF_SEQUENCE_IDENTITY")
    return count + 1


def run():
    raw_manifest = source.read_regular(source.ROOT / "manifest.json", 2_000_000)
    require(hashlib.sha256(raw_manifest).hexdigest() == MANIFEST_SHA, "SNAPSHOT_MANIFEST_CHANGED")
    manifest = json.loads(raw_manifest)
    require(source.complete(manifest["sources"]), "SNAPSHOT_INCOMPLETE")
    all_rows = []
    for receipt in manifest["sources"]:
        slot = receipt["slot"]
        raw = source.read_regular(source.ROOT / f"{slot}.response.raw", source.LIMIT)
        require(hashlib.sha256(raw).hexdigest() == receipt["bodySha256"]
                and len(raw) == receipt["bodyBytes"], "RAW_IDENTITY")
        derived = source.decode(raw, slot)
        require(all(receipt.get(k) == v for k, v in derived.items()), "REDECODE_CHANGED")
        rows = source.common.decode_json(raw)
        _, end, core_start = source.bounds(slot)
        all_rows.extend(r for r in rows if core_start <= r[0] < end)
    result = {"identity": IDENTITY, "sourceManifestSha256": MANIFEST_SHA,
              "scriptSha256": source.sha(Path(__file__)), "networkRequests": 0,
              "tickCount": len(all_rows), "tickWeightedSpreadPriceUnits": percentiles([r[1] - r[2] for r in all_rows]),
              "quoteWeighting": "Each observed core tick once, NOT time/fill-weighted or broker cost",
              "expectedDays": len(source.DAYS), "bars": {}}
    for minutes in (1, 5):
        bars = aggregate(all_rows, minutes)
        expected = []
        for day in source.DAYS:
            _, _, start = source.bounds(f"202401{day:02d}-14")
            expected.extend(range(start, start + 390 * 60000, minutes * 60000))
        assert_complete(bars, expected, minutes)
        require(sum(b["ticks"] for b in bars) == len(all_rows), "BAR_TICK_LOSS")
        result["bars"][f"M{minutes}"] = {"count": len(bars), "canonicalSha256": canonical_hash(bars),
            "bidRangePriceUnits": percentiles([b["bid"][1] - b["bid"][2] for b in bars]),
            "zeroBidRangeBars": sum(b["bid"][1] == b["bid"][2] for b in bars)}
    result.update(status="PASS_EVENT_TIME_AGGREGATION_ONLY", syntheticCasesPassed=self_test(),
                  missingBars=0, insertedQuotes=0, executableAvailabilityCertified=False,
                  brokerCostAccepted=False, brokerContractAccepted=False,
                  signalsComputed=False, pnlComputed=False)
    source.pilot.validate_directories(OUTPUT.parent)
    with OUTPUT.open("xb") as handle:
        handle.write((json.dumps(result, indent=2) + "\n").encode())
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--run-frozen-diagnostic", action="store_true")
    args = parser.parse_args()
    count = self_test()
    print(json.dumps({"syntheticCasesPassed": count, "networkRequests": 0, "filesWritten": 0}
                     if args.self_test else run()))
