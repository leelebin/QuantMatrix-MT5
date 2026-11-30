"""One write-once, offline, unvalidated US30 quote-proxy experiment; never trading."""
import argparse
from bisect import bisect_left
from collections import Counter, defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from fractions import Fraction as F
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import random
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
STEM = "us30-quote-revision-exploratory-20261017"
IDENTITY = "US30_BBO_REVISION_PRESSURE_V1_20261017"
HELPER_SHA = "bd01b4f0d3cd99c5ac33f689185b51550ead720b467cba871d379fba32177f4d"
MANIFEST_SHA = "7116521bfe1e5700c768c2d6dddc3ffc7b72f5157ef0934e2c140c80c2e75386"
AUTH_SHA = "545a31ee90c49643c91cc31690076723569cd76794fb37ab9db634e4547f959d"
PROPOSAL_SHA = "9e086850db9e89769ebdb8d0ce92c551ce047bcd0f89262ca0ac7830c70d029b"
MINUTE = 60000
M5 = 5 * MINUTE
BASE_SLIP, BASE_FEE = F(1, 10), F(1)
STRESS_SLIP, STRESS_FEE = F(1, 2), F(2)


def need(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def utc(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat()


def collapse_quotes(rows):
    """Keep the last quote in each original-order same-timestamp group."""
    result = []
    for row in rows:
        t, ask, bid = row
        need(type(t) is int and isinstance(ask, Decimal) and isinstance(bid, Decimal), "QUOTE_TYPES")
        need(ask.is_finite() and bid.is_finite(), "QUOTE_FINITE")
        need(ask >= bid > 0, "QUOTE_PRICE")
        need(not result or t >= result[-1][0], "QUOTE_ORDER")
        if result and t == result[-1][0]:
            result[-1] = row
        else:
            result.append(row)
    return result


def m5_bars(rows, core_start):
    groups = defaultdict(list)
    for row in rows:
        need(row[0] >= core_start, "BAR_BEFORE_CORE")
        groups[(row[0] - core_start) // M5].append(row)
    if not groups:
        return []
    need(sorted(groups) == list(range(max(groups) + 1)), "BAR_GAP")
    bars = []
    for bucket in sorted(groups):
        start = core_start + bucket * M5
        values = groups[bucket]
        need({(r[0] - start) // MINUTE for r in values} == set(range(5)), "BAR_MINUTE_GAP")
        bids = [r[2] for r in values]
        bars.append({"start": start, "end": start + M5, "op": F(bids[0]),
                     "high": F(max(bids)), "low": F(min(bids)), "close": F(bids[-1])})
    return bars


def signal_at(rows, times, bars, decision_ms):
    start = decision_ms - MINUTE
    left, right = bisect_left(times, start), bisect_left(times, decision_ms)
    out = {"decisionTime": decision_ms, "status": "REJECTED"}

    def reject(code):
        return {**out, "rejectionCode": code}

    if left == 0 or right <= left:
        return reject("NO_PRECEDING_OR_WINDOW_QUOTE")
    if decision_ms - times[right - 1] > 5000:
        return reject("STALE_LAST_QUOTE")
    if any(times[i] - times[i - 1] > 5000 for i in range(left, right)):
        return reject("WINDOW_GAP")
    up = down = 0
    for i in range(left, right):
        _, ask, bid = rows[i]
        _, old_ask, old_bid = rows[i - 1]
        up += bid > old_bid and ask == old_ask
        down += ask < old_ask and bid == old_bid
    out.update(U=up, D=down, lastSignalQuoteTime=times[right - 1])
    if up + down < 20:
        return reject("TOO_FEW_NARROWING_REVISIONS")
    imbalance = F(up - down, up + down)
    out["imbalance"] = imbalance
    if abs(imbalance) < F(3, 5):
        return reject("IMBALANCE_BELOW_THRESHOLD")
    spread = F(rows[right - 1][1]) - F(rows[right - 1][2])
    out["decisionSpread"] = spread
    if not 0 < spread <= 3:
        return reject("DECISION_SPREAD")
    day_start = (decision_ms // 86400000) * 86400000
    closed = [b for b in bars if b["start"] >= day_start and b["end"] <= decision_ms][-15:]
    if len(closed) < 15 or any(a["end"] != b["start"] for a, b in zip(closed, closed[1:])):
        return reject("ATR_CLOSED_BARS")
    ranges = [max(b["high"] - b["low"], abs(b["high"] - p["close"]),
                  abs(b["low"] - p["close"])) for p, b in zip(closed, closed[1:])]
    atr = sum(ranges, F(0)) / 14
    risk = max(2 * atr, 10 * spread)
    delta = closed[-1]["close"] - closed[-2]["close"]
    out.update(status="ACCEPTED", side=1 if imbalance > 0 else -1, risk=risk, atr14=atr,
               trendSide=(delta > 0) - (delta < 0), lastClosedBarEnd=closed[-1]["end"])
    return out


def reprice(trade, slippage=BASE_SLIP, fee=BASE_FEE):
    result = dict(trade)
    if trade["status"] != "CLOSED":
        return result
    need(slippage >= 0 and fee >= 0, "NEGATIVE_COST")
    result.update(slippageCostPoints=2 * slippage, feePoints=fee,
                  netPoints=trade["midGrossPoints"] - trade["spreadCostPoints"]
                  - trade["targetCapPoints"] - 2 * slippage - fee)
    result["netR"] = result["netPoints"] / trade["risk"]
    cost_r = (2 * slippage + fee) / trade["risk"]
    result.update(pathMinNetR=trade["pathMinGrossR"] - cost_r,
                  pathMaxNetR=trade["pathMaxGrossR"] - cost_r)
    return result


def replay_trade(rows, times, intent, side, delay_ms=1000):
    need(side in (-1, 1) and delay_ms in (1000, 5000) and intent["risk"] > 0, "TRADE_INPUT")
    decision, risk = intent["decisionTime"], intent["risk"]
    result = {"day": intent["day"], "decisionTime": decision, "side": side, "risk": risk,
              "delayMs": delay_ms, "status": "NO_ENTRY"}
    first = bisect_left(times, decision + delay_ms)
    entry_index = None
    for i in range(first, len(rows)):
        t, ask, bid = rows[i]
        if t > decision + delay_ms + 4000:
            break
        if 0 < ask - bid <= 3:
            entry_index = i
            break
    if entry_index is None:
        return result
    entry_time, entry_ask, entry_bid = rows[entry_index]
    entry_quote = F(entry_ask if side == 1 else entry_bid)
    entry_fill = entry_quote + side * BASE_SLIP
    entry_mid = (F(entry_ask) + F(entry_bid)) / 2
    entry_spread = F(entry_ask) - F(entry_bid)
    deadline = entry_time + M5
    result.update(status="UNRESOLVED_EXIT", entryTime=entry_time, entryQuote=entry_quote,
                  baselineEntryFill=entry_fill, entrySpread=entry_spread, exitDeadline=deadline)
    mfe, mae = F(0), F(0)
    first_hits = {str(level): {"favorableMs": None, "adverseMs": None} for level in (F(1, 4), F(1, 2), F(1))}
    path_min = path_max = path_peak = None
    internal_dd = F(0)
    largest_gap, previous_time, observed = 0, entry_time, 0
    for t, ask, bid in rows[entry_index:]:
        # Once the scheduled exit expires no later quote may resolve exposure.
        if t > deadline + 5000:
            break
        if ask <= bid:
            continue
        largest_gap = max(largest_gap, t - previous_time)
        previous_time, observed = t, observed + 1
        raw_exit = F(bid if side == 1 else ask)
        excursion = side * (raw_exit - entry_fill) / risk
        mfe, mae = max(mfe, excursion), max(mae, -excursion)
        for level in (F(1, 4), F(1, 2), F(1)):
            hits = first_hits[str(level)]
            if excursion >= level and hits["favorableMs"] is None:
                hits["favorableMs"] = t - entry_time
            if excursion <= -level and hits["adverseMs"] is None:
                hits["adverseMs"] = t - entry_time
        reason = "STOP" if excursion <= -1 else "TARGET" if excursion >= 1 else "TIME" if t >= deadline else None
        capped_exit = entry_fill + side * risk if reason == "TARGET" else raw_exit
        gross_r = side * (capped_exit - entry_quote) / risk
        path_min = gross_r if path_min is None else min(path_min, gross_r)
        path_max = gross_r if path_max is None else max(path_max, gross_r)
        path_peak = gross_r if path_peak is None else max(path_peak, gross_r)
        internal_dd = max(internal_dd, path_peak - gross_r)
        if reason:
            exit_mid = (F(ask) + F(bid)) / 2
            result.update(status="CLOSED", exitTime=t, reason=reason, rawExitQuote=raw_exit,
                          cappedExitQuote=capped_exit, exitSpread=F(ask) - F(bid),
                          midGrossPoints=side * (exit_mid - entry_mid),
                          spreadCostPoints=(entry_spread + F(ask) - F(bid)) / 2,
                          targetCapPoints=side * (raw_exit - capped_exit),
                          pathMinGrossR=path_min, pathMaxGrossR=path_max,
                          pathInternalDrawdownR=internal_dd)
            break
    result.update(mfeR=mfe, maeR=mae, firstHitTimes=first_hits, maxObservedGapMs=largest_gap,
                  observedPathQuotes=observed, lastObservedTime=previous_time)
    return reprice(result)


def summarize(trades, days):
    closed = [t for t in trades if t["status"] == "CLOSED"]
    unresolved = sum(t["status"] == "UNRESOLVED_EXIT" for t in trades)
    daily = {d: {"count": 0, "netPoints": F(0), "netR": F(0)} for d in days}
    net_r = net_points = balance = peak = closed_peak = mtm_dd = closed_dd = F(0)
    losses = wins = F(0)
    streak = longest = 0
    for t in closed:
        value = t["netR"]
        mtm_dd = max(mtm_dd, peak - (balance + t["pathMinNetR"]), t["pathInternalDrawdownR"])
        peak = max(peak, balance + t["pathMaxNetR"])
        balance += value
        peak = max(peak, balance)
        closed_peak = max(closed_peak, balance)
        closed_dd = max(closed_dd, closed_peak - balance)
        net_r += value
        net_points += t["netPoints"]
        wins += max(value, 0)
        losses += max(-value, 0)
        streak = streak + 1 if value < 0 else 0
        longest = max(longest, streak)
        row = daily[t["day"]]
        row["count"] += 1
        row["netPoints"] += t["netPoints"]
        row["netR"] += value
    weekly = {}
    for day, row in daily.items():
        iso = datetime.fromisoformat(day).isocalendar()
        week = f"{iso.year}-W{iso.week:02d}"
        target = weekly.setdefault(week, {"count": 0, "netPoints": F(0), "netR": F(0)})
        for key in target:
            target[key] += row[key]
    positive = sorted((t["netR"] for t in closed if t["netR"] > 0), reverse=True)
    trim_count = math.ceil(len(positive) / 20)
    positive_days = [d["netR"] for d in daily.values() if d["netR"] > 0]
    total_positive_days = sum(positive_days, F(0))
    components = {k: sum((t[k] for t in closed), F(0)) for k in
                  ("midGrossPoints", "spreadCostPoints", "targetCapPoints", "slippageCostPoints", "feePoints")}
    count = len(closed)
    return {"count": count, "unresolved": unresolved, "aggregateValid": unresolved == 0,
            "statusCounts": dict(Counter(t["status"] for t in trades)),
            "netPoints": net_points, "netR": net_r,
            "profitFactorR": wins / losses if losses else None,
            "profitFactorUndefinedReason": None if losses else "NO_NEGATIVE_R_DENOMINATOR",
            "winRate": F(len(positive), count) if count else None,
            "maxDrawdownR": mtm_dd, "closedDrawdownR": closed_dd, "longestLossStreak": longest,
            "daily": daily, "weekly": weekly, "singleExposedMonth": "2024-01", "components": components,
            "activeDays": sum(r["count"] > 0 for r in daily.values()),
            "largestPositiveDayShare": max(positive_days) / total_positive_days if total_positive_days else None,
            "removedWinnerCount": trim_count, "netRAfterRemovingLargestFivePctWinners": net_r - sum(positive[:trim_count], F(0)),
            "additionalFeeCapacityPointsPerTrade": net_points / count if count else None,
            "breakEvenTotalFeePointsPerTrade": (net_points + components["feePoints"]) / count if count else None,
            "meanMfeR": sum((t["mfeR"] for t in closed), F(0)) / count if count else None,
            "meanMaeR": sum((t["maeR"] for t in closed), F(0)) / count if count else None,
            "direction": {label: {"count": sum(t["side"] == side for t in closed),
                                  "netR": sum((t["netR"] for t in closed if t["side"] == side), F(0))}
                          for label, side in (("BUY", 1), ("SELL", -1))}}


def json_ready(value):
    """Human-readable decimals plus exact n/d companions, never precision loss in audit."""
    if isinstance(value, dict):
        result = {k: json_ready(v) for k, v in value.items()}
        exact = {k: f"{v.numerator}/{v.denominator}" for k, v in value.items() if isinstance(v, F)}
        if exact:
            result["exactRationals"] = exact
        return result
    if isinstance(value, (list, tuple)):
        return [json_ready(v) for v in value]
    if isinstance(value, F):
        return float(value)
    return value


def save_exclusive(path, payload):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(json_ready(payload), handle, ensure_ascii=True, indent=2, allow_nan=False)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())


def load_frozen_days():
    helper = ROOT / "scripts" / "capture-us30-january-cash-ticks.py"
    need(digest(helper) == HELPER_SHA, "FROZEN_HELPER_CHANGED")
    spec = importlib.util.spec_from_file_location("frozen_january_source", helper)
    source = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(source)
    manifest_raw = source.read_regular(source.ROOT / "manifest.json", 2_000_000)
    auth_raw = source.read_regular(source.ROOT / "authorization.json", 65536)
    need(hashlib.sha256(manifest_raw).hexdigest() == MANIFEST_SHA, "MANIFEST_HASH")
    need(hashlib.sha256(auth_raw).hexdigest() == AUTH_SHA, "AUTH_HASH")
    manifest = json.loads(manifest_raw)
    need(manifest["identity"] == source.IDENTITY and manifest["scriptSha256"] == HELPER_SHA
         and manifest["slots"] == list(source.SLOTS) and source.complete(manifest["sources"]), "MANIFEST_CONTRACT")
    by_day = defaultdict(list)
    receipts = []
    # No features or outcomes until every raw body verifies against the frozen manifest.
    for receipt in manifest["sources"]:
        slot = receipt["slot"]
        raw = source.read_regular(source.ROOT / f"{slot}.response.raw", source.LIMIT)
        need(len(raw) == receipt["bodyBytes"] and hashlib.sha256(raw).hexdigest() == receipt["bodySha256"], "BODY_HASH")
        source.common.START, source.common.END, core_start = source.bounds(slot)
        rows = source.common.decode_json(raw)
        derived = {**source.common.summary(rows), **source.coverage(rows, slot)}
        need(all(receipt.get(k) == v for k, v in derived.items()), "DECODE_CHANGED")
        need(derived["minimumMinuteCoveragePassed"], "SOURCE_MINUTE_GAP")
        day = f"2024-01-{source.SLOTS[slot][0]:02d}"
        by_day[day].extend((t, ask, bid) for t, ask, bid, *_ in rows if t >= core_start)
        receipts.append({"slot": slot, "bodySha256": receipt["bodySha256"], "records": len(rows),
                         "coreRecords": derived["coreRecords"]})
    need(len(receipts) == 147 and len(by_day) == 21, "SOURCE_SET")
    return dict(by_day), receipts


def assemble_view(intents, choices, cache, days):
    records, references, blocked = [], [], False
    for intent, side in zip(intents, choices):
        if blocked:
            trade = {"status": "BLOCKED_UNRESOLVED", "day": intent["day"]}
            reference = "BLOCKED_UNRESOLVED"
        elif side == 0:
            trade = {"status": "NO_DIRECTION", "day": intent["day"]}
            reference = "NO_DIRECTION"
        else:
            reference = f"{intent['intentId']}:{side}"
            trade = cache[reference]
            blocked = trade["status"] == "UNRESOLVED_EXIT"
        records.append(trade)
        references.append(reference)
    return {"references": references, "summary": summarize(records, days),
            "stressSummary": summarize([reprice(t, STRESS_SLIP, STRESS_FEE) for t in records], days)}, records


def experiment(by_day, receipts):
    decisions, intents, cache, latency_cache, coverage = [], [], {}, {}, []
    days = sorted(by_day)
    for day in days:
        original = by_day[day]
        rows = collapse_quotes(original)
        times = [r[0] for r in rows]
        core = int(datetime.fromisoformat(day + "T14:30:00+00:00").timestamp() * 1000)
        need(all(core <= t < core + 390 * MINUTE for t in times), "CORE_TIME_BOUNDARY")
        need({(t - core) // MINUTE for t in times} == set(range(390)), "CORE_MINUTES")
        bars = m5_bars(rows, core)
        need(len(bars) == 78, "CORE_M5_COUNT")
        coverage.append({"day": day, "originalCoreQuotes": len(original), "uniqueTimestampQuotes": len(rows),
                         "collapsedTimestampRows": len(original) - len(rows), "m5Bars": len(bars)})
        next_decision = core
        for decision in range(core + 75 * MINUTE, core + 380 * MINUTE, MINUTE):
            if decision < next_decision:
                decisions.append({"day": day, "decisionTime": decision, "status": "REJECTED", "rejectionCode": "COOLDOWN"})
                continue
            result = {**signal_at(rows, times, bars, decision), "day": day}
            if result["status"] == "ACCEPTED":
                result["intentId"] = len(intents)
                intents.append(result)
                next_decision = decision + 30 * MINUTE
                for side in (-1, 1):
                    cache[f"{result['intentId']}:{side}"] = replay_trade(rows, times, result, side)
                latency_cache[result["intentId"]] = replay_trade(rows, times, result, result["side"], delay_ms=5000)
            decisions.append(result)
        print(json.dumps({"completedDay": day, "cumulativeIntents": len(intents)}), flush=True)
    need(len(decisions) == 6405, "DECISION_GRID")
    directions = [s["side"] for s in intents]
    candidate, candidate_records = assemble_view(intents, directions, cache, days)
    controls = {}
    for label, choices in (("ALWAYS_BUY", [1] * len(intents)), ("ALWAYS_SELL", [-1] * len(intents)),
                           ("PREVIOUS_M5_DIRECTION", [s["trendSide"] for s in intents])):
        controls[label], _ = assemble_view(intents, choices, cache, days)
    rng = random.Random(20261017)
    permutations = []
    for i in range(32):
        choices = list(directions)
        rng.shuffle(choices)
        view, _ = assemble_view(intents, choices, cache, days)
        permutations.append({"index": i, "directions": choices, **view})
    latency_records, latency_changes, blocked = [], [], False
    for intent, baseline in zip(intents, candidate_records):
        trade = {"status": "BLOCKED_UNRESOLVED", "day": intent["day"]} if blocked else latency_cache[intent["intentId"]]
        blocked = blocked or trade["status"] == "UNRESOLVED_EXIT"
        latency_records.append(trade)
        latency_changes.append({"intentId": intent["intentId"], "baseStatus": baseline["status"], "latencyStatus": trade["status"],
                                "entryTimeChanged": baseline.get("entryTime") != trade.get("entryTime"),
                                "exitTimeChanged": baseline.get("exitTime") != trade.get("exitTime"),
                                "exitReasonChanged": baseline.get("reason") != trade.get("reason")})
    scores = [v["summary"]["netR"] for v in permutations]
    actual_score = candidate["summary"]["netR"]
    comparison_complete = candidate["summary"]["aggregateValid"] and all(v["summary"]["aggregateValid"] for v in permutations)
    diagnostic_p = F(1 + sum(x >= actual_score for x in scores), 33) if intents and comparison_complete else None
    latency_summary = summarize(latency_records, days)
    all_views_complete = comparison_complete and latency_summary["aggregateValid"] and all(v["summary"]["aggregateValid"] for v in controls.values())
    return {"identity": IDENTITY, "status": "EXPLORATORY_ONLY_NOT_VALIDATED" if all_views_complete else "EXPLORATORY_INCOMPLETE_UNRESOLVED",
            "allViewsResolved": all_views_complete, "permutationComparisonComplete": comparison_complete,
            "candidateCount": 1, "parameterSearches": 0, "networkRequests": 0,
            "formalProfitabilityAccepted": False, "paperLiveEligible": False, "brokerCostsCertified": False,
            "minimumFormalTrades": 500, "historicalTrialDebt": "UNKNOWN_INCOMPLETE_NOT_ZERO",
            "days": days, "sourceReceipts": receipts, "coverage": coverage,
            "decisions": decisions, "rejectionCounts": dict(Counter(d.get("rejectionCode", "ACCEPTED") for d in decisions)),
            "intents": intents, "sideReplayCache": cache, "candidate": candidate,
            "deterministicControls": controls, "permutationControls": permutations,
            "permutationDiagnosticUpperTail": diagnostic_p,
            "permutationInterpretation": "32 fixed permutations, serial dependence and exposed-month selection; not a validated p-value",
            "latencySensitivity": {"trades": latency_records, "changes": latency_changes,
                                   "summary": latency_summary,
                                   "stressSummary": summarize([reprice(t, STRESS_SLIP, STRESS_FEE) for t in latency_records], days)},
            "limitations": ["Exposed January 2024 only; no holdout or independent folds", "Quote revisions are not traded order flow",
                            "Hypothetical positive costs, not broker contract or execution parity", "No account equity, margin or lot feasibility",
                            "Sparse observed quotes may miss intra-gap executable extremes; gaps retained per trade",
                            "No weekly/monthly profit guarantee; no tuning this identity after outcomes"]}


def run_approved():
    reports = ROOT / "reports"
    output = reports / f"{STEM}.json"
    run_path = reports / f"{STEM}-run-intent.json"
    error_path = reports / f"{STEM}-failure.json"
    need(not any(p.exists() for p in (output, run_path, error_path)), "WRITE_ONCE_ALREADY_ATTEMPTED")
    proposal = reports / "us30-quote-revision-strategy-proposal-20261017.md"
    prereg = reports / f"{STEM}-prereg.md"
    test_path = ROOT / "tests" / "test_us30_quote_revision_exploratory_20261017.py"
    need(digest(proposal) == PROPOSAL_SHA, "PROPOSAL_CHANGED")
    hashes = {"script": digest(Path(__file__)), "tests": digest(test_path), "prereg": digest(prereg), "proposal": digest(proposal)}
    tests = subprocess.run([sys.executable, "-B", str(test_path)], capture_output=True, text=True, timeout=60)
    need(tests.returncode == 0, "SYNTHETIC_TEST_FAILURE")
    intent = {"identity": IDENTITY, "startedUtc": datetime.now(timezone.utc).isoformat(), "hashes": hashes,
              "manifestSha256": MANIFEST_SHA, "authorizationSha256": AUTH_SHA, "sourceHelperSha256": HELPER_SHA,
              "userPermission": "Approved one exploratory offline backtest on 2026-10-17",
              "syntheticTestOutput": tests.stdout + tests.stderr, "networkRequestsAuthorized": 0,
              "pythonVersion": sys.version, "outcomeBlindAtCreation": True, "noAutomaticRerun": True}
    save_exclusive(run_path, intent)
    try:
        by_day, receipts = load_frozen_days()
        result = experiment(by_day, receipts)
        need(hashes == {"script": digest(Path(__file__)), "tests": digest(test_path), "prereg": digest(prereg), "proposal": digest(proposal)}, "CODE_CHANGED_DURING_RUN")
        result.update(runIntentSha256=digest(run_path), hashes=hashes, finishedUtc=datetime.now(timezone.utc).isoformat())
        save_exclusive(output, result)
        print(json.dumps(json_ready({"status": result["status"], "intents": len(result["intents"]),
                                    "candidate": result["candidate"]["summary"], "outputSha256": digest(output)})), flush=True)
    except Exception as error:
        save_exclusive(error_path, {"identity": IDENTITY, "status": "STOP_PRESERVE_ATTEMPT_NO_RERUN",
                                   "errorType": type(error).__name__, "reason": str(error)[:200],
                                   "runIntentSha256": digest(run_path)})
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-approved", action="store_true", required=True)
    parser.parse_args()
    run_approved()
