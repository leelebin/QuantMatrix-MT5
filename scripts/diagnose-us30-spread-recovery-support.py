"""One frozen offline quote-event support test. Never computes trade outcomes."""
import argparse
from collections import Counter
from decimal import Decimal
import hashlib
import importlib.util
import json
from pathlib import Path

HELPER = Path(__file__).with_name("capture-us30-january-cash-ticks.py")
if hashlib.sha256(HELPER.read_bytes()).hexdigest() != "bd01b4f0d3cd99c5ac33f689185b51550ead720b467cba871d379fba32177f4d":
    raise RuntimeError("FROZEN_SOURCE_HELPER_CHANGED")
spec = importlib.util.spec_from_file_location("frozen_source", HELPER)
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)
require = source.require
IDENTITY = "US30_QUOTE_SPREAD_RECOVERY_SUPPORT_V1_20260929"
MANIFEST_SHA = "7116521bfe1e5700c768c2d6dddc3ffc7b72f5157ef0934e2c140c80c2e75386"
OUTPUT = Path(__file__).resolve().parents[1] / "reports" / "us30-quote-spread-recovery-support-20260929.json"


def median(values):
    require(bool(values), "EMPTY_MEDIAN")
    ordered = sorted(values)
    return ordered[(len(ordered) - 1) // 2]


def minute_features(rows):
    result, values, start, previous = [], [], None, None
    for timestamp, ask, bid, *_ in rows:
        require(previous is None or timestamp >= previous, "TIME_REVERSAL")
        require(ask.is_finite() and bid.is_finite() and ask >= bid > 0, "QUOTE_GEOMETRY")
        previous = timestamp
        bucket = timestamp // 60000 * 60000
        if start is not None and bucket != start:
            result.append({"start": start, "median": median(values), "maximum": max(values)})
            values = []
        start = bucket
        values.append(ask - bid)
    if values:
        result.append({"start": start, "median": median(values), "maximum": max(values)})
    return result


def detect(features, core_start):
    require([m["start"] for m in features] == list(range(core_start, core_start + 390 * 60000, 60000)), "MINUTE_SET")
    require(all(m["maximum"] >= m["median"] >= 0 for m in features), "SPREAD_FEATURE_GEOMETRY")
    events, eligible, i = [], 0, 60
    while i < 360:
        eligible += 1
        baseline = median([m["median"] for m in features[i - 60:i]])
        require(baseline > 0, "NONPOSITIVE_BASELINE")
        if features[i]["maximum"] < 2 * baseline:
            i += 1
            continue
        recovered = next((j for j in range(i + 1, i + 6)
                          if features[j]["maximum"] <= Decimal("1.25") * baseline), None)
        events.append({"shockDecisionTime": features[i]["start"] + 60000,
                       "recoveryDecisionTime": None if recovered is None else features[recovered]["start"] + 60000,
                       "recoveryMinutes": None if recovered is None else recovered - i,
                       "status": "RECOVERED_QUOTE_EPISODE" if recovered is not None else "NO_RECOVERY_WITHIN_FIVE_MINUTES"})
        i += 30
    return events, eligible


def assess(events):
    recovered = [e for e in events if e["recoveryDecisionTime"] is not None]
    per_day = Counter(e["day"] for e in recovered)
    largest = max(per_day.values(), default=0)
    passed = len(recovered) >= 20 and len(per_day) >= 10 and largest * 5 <= len(recovered)
    return {"attemptedEpisodes": len(events), "recoveredEpisodes": len(recovered),
            "timedOutEpisodes": len(events) - len(recovered), "recoveredDays": len(per_day),
            "largestRecoveredDayCount": largest, "recoveredByDay": dict(sorted(per_day.items())),
            "supportPassed": passed,
            "status": "PASS_OCCURRENCE_SUPPORT_ONLY" if passed else "STOP_INSUFFICIENT_OR_CONCENTRATED_QUOTE_EVENTS"}


def self_test():
    def flat():
        return [{"start": i * 60000, "median": Decimal(2), "maximum": Decimal(2)} for i in range(390)]
    count = 0
    require(median(list(map(Decimal, (4, 1, 3, 2)))) == 2, "SELF_MEDIAN")
    count += 1
    require(detect(flat(), 0) == ([], 300), "SELF_NO_SHOCK")
    count += 1
    f = flat()
    f[60].update(median=Decimal(100), maximum=Decimal(100))
    e, _ = detect(f, 0)
    require(len(e) == 1 and e[0]["shockDecisionTime"] == 61 * 60000
            and e[0]["recoveryDecisionTime"] == 62 * 60000, "SELF_PAST_BASELINE_NEXT_BAR")
    count += 1
    f = flat()
    for i in range(60, 66):
        f[i]["maximum"] = Decimal(4)
    e, _ = detect(f, 0)
    require(len(e) == 1 and e[0]["recoveryDecisionTime"] is None, "SELF_TIMEOUT_NOT_SIXTH_MINUTE")
    count += 1
    f[65]["maximum"] = Decimal("2.5")
    e, _ = detect(f, 0)
    require(e[0]["recoveryMinutes"] == 5, "SELF_RECOVERY_INCLUSIVE_BOUNDARY")
    count += 1
    f = flat()
    for i in (59, 60, 61, 89, 90, 359, 360):
        f[i]["maximum"] = Decimal(4)
    e, _ = detect(f, 0)
    require([v["shockDecisionTime"] // 60000 - 1 for v in e] == [60, 90, 359], "SELF_SESSION_COOLDOWN")
    count += 1
    for f in (flat()[:-1], flat()[1:]):
        try:
            detect(f, 0)
        except ValueError:
            count += 1
        else:
            raise AssertionError("SELF_MISSING_MINUTES_ACCEPTED")
    f = flat()
    for v in f[:60]:
        v["median"] = Decimal(0)
    try:
        detect(f, 0)
    except ValueError:
        count += 1
    else:
        raise AssertionError("SELF_ZERO_BASELINE")
    # A constant midpoint can generate the same quote event: no direction follows.
    rows = [(i * 60000, Decimal(100) + (2 if i == 60 else 1),
             Decimal(100) - (2 if i == 60 else 1)) for i in range(390)]
    e, _ = detect(minute_features(rows), 0)
    shifted = [(t, a + 7, b + 7) for t, a, b in rows]
    require(len(e) == 1 and detect(minute_features(shifted), 0)[0] == e
            and all((a + b) / 2 == 100 for _, a, b in rows), "SELF_NO_MIDPOINT_ALPHA")
    count += 1
    changed_future = flat()
    changed_future[60]["maximum"] = Decimal(4)
    prefix = detect(changed_future, 0)[0][0]
    for v in changed_future[120:]:
        v.update(median=Decimal(9), maximum=Decimal(9))
    require(detect(changed_future, 0)[0][0] == prefix, "SELF_FUTURE_INDEPENDENCE")
    count += 1
    balanced = [{"day": str(d), "recoveryDecisionTime": 1} for d in range(10) for _ in range(2)]
    require(assess(balanced)["supportPassed"] and not assess(balanced[:-1])["supportPassed"]
            and not assess([])["supportPassed"], "SELF_MINIMUM_SUPPORT")
    count += 1
    concentrated = balanced + [{"day": "0", "recoveryDecisionTime": 1}] * 10
    require(not assess(concentrated)["supportPassed"], "SELF_CONCENTRATION")
    return count + 1


def run(count):
    raw_manifest = source.read_regular(source.ROOT / "manifest.json", 2_000_000)
    require(hashlib.sha256(raw_manifest).hexdigest() == MANIFEST_SHA, "MANIFEST_CHANGED")
    manifest = json.loads(raw_manifest)
    require(source.complete(manifest["sources"]), "INCOMPLETE_SNAPSHOT")
    day_features = {day: [] for day in source.DAYS}
    for receipt in manifest["sources"]:
        slot = receipt["slot"]
        raw = source.read_regular(source.ROOT / f"{slot}.response.raw", source.LIMIT)
        require(hashlib.sha256(raw).hexdigest() == receipt["bodySha256"]
                and len(raw) == receipt["bodyBytes"], "RAW_CHANGED")
        derived = source.decode(raw, slot)
        require(all(receipt.get(k) == v for k, v in derived.items()), "DECODE_CHANGED")
        rows = source.common.decode_json(raw)
        _, end, core_start = source.bounds(slot)
        day_features[source.SLOTS[slot][0]].extend(minute_features(r for r in rows if core_start <= r[0] < end))
    events, eligible = [], 0
    for day in source.DAYS:
        _, _, core_start = source.bounds(f"202401{day:02d}-14")
        found, inspected = detect(day_features[day], core_start)
        events.extend({"day": f"2024-01-{day:02d}", **e} for e in found)
        eligible += inspected
    result = {"identity": IDENTITY, "sourceManifestSha256": MANIFEST_SHA,
              "scriptSha256": source.sha(Path(__file__)), "syntheticCasesPassed": count,
              "networkRequests": 0, "observedCoreMinutes": sum(map(len, day_features.values())),
              "eligibleMinutesOutsideCooldown": eligible, **assess(events), "events": events,
              "tradeDirectionDefined": False, "futureMidpointPathRead": False,
              "pnlComputed": False, "strategyImplementationApproved": False,
              "outcomeTrials": 0, "newDiagnosticTrials": 1, "legacyTrialDebtReset": False}
    source.pilot.validate_directories(OUTPUT.parent)
    with OUTPUT.open("xb") as handle:
        handle.write((json.dumps(result, indent=2) + "\n").encode())
    return {k: v for k, v in result.items() if k != "events"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--run-frozen-support", action="store_true")
    args = parser.parse_args()
    count = self_test()
    print(json.dumps({"syntheticCasesPassed": count, "networkRequests": 0, "filesWritten": 0}
                     if args.self_test else run(count)))
