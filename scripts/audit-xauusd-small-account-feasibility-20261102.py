"""Offline, hash-pinned initial-stop arithmetic. No MT5/runtime/market imports."""
import argparse
import csv
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_CEILING, ROUND_FLOOR
import hashlib
import json
from pathlib import Path


PROJECT = Path(__file__).resolve().parents[1]
IDENTITY = "XAUUSD_M30_USD500_FEASIBILITY_DIAGNOSTIC_20261102_V1"
TASK_DIR = PROJECT / "reports/goals/xauusd-m30-profitability-20261102"
SUMMARY = PROJECT / "reports/xauusd-ema50-paper-history-20261018-summary.json"
FULL = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\xauusd-ema50-paper-history-20261017\reaudit-result.json")
RECEIPT = FULL.parent / "receipt.json"
PINS = {
    "summary": "01f8be30f68925d561a5ca363077829534019883113b31ae5651349786b497d2",
    "result": "f1130d8ffcb3a6ff3df289676d03fe490528ce94a741feeea1d5b11a2dd69284",
    "receipt": "0624f325909ae94cd41fd242a51405a444b370ce4af8554cea8cbd1f92fe87e1",
}
CAPITAL = Decimal("500")
RISK_PCT = Decimal("0.5")
BUDGET = CAPITAL * RISK_PCT / 100


def require(condition, code):
    if not condition:
        raise ValueError(code)


def number(value, name, positive=True):
    require(type(value) in (int, float, str, Decimal), "INVALID_NUMERIC:" + name)
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("INVALID_NUMERIC:" + name) from exc
    require(result.is_finite() and (result > 0 if positive else result >= 0),
            "INVALID_NUMERIC:" + name)
    return result


def read_pinned(path, expected):
    require(path.is_file() and not path.is_symlink(), "INPUT_FILE_REQUIRED")
    raw = path.read_bytes()
    require(len(raw) <= 32 * 1024 * 1024, "INPUT_SIZE_LIMIT")
    require(hashlib.sha256(raw).hexdigest() == expected, "INPUT_HASH_MISMATCH")
    return json.loads(raw), {"path": str(path), "bytes": len(raw), "sha256": expected}


def validate_spec(spec):
    require(isinstance(spec, dict) and spec.get("name") == "XAUUSD", "XAUUSD_SPEC_REQUIRED")
    require(spec.get("currency_profit") == "USD", "USD_PROFIT_CURRENCY_REQUIRED")
    fields = ("volume_min", "volume_step", "volume_max", "trade_tick_size",
              "trade_tick_value", "trade_tick_value_profit", "trade_tick_value_loss",
              "trade_contract_size")
    values = {key: number(spec.get(key), key) for key in fields}
    require(values["volume_min"] <= values["volume_max"], "VOLUME_LIMITS_INVALID")
    for key in ("volume_min", "volume_max"):
        ratio = values[key] / values["volume_step"]
        require(ratio == ratio.to_integral_value(), "VOLUME_GRID_INVALID")
    require(values["trade_tick_value"] == values["trade_tick_value_profit"]
            == values["trade_tick_value_loss"], "ASYMMETRIC_NATIVE_VALUATION_UNVERIFIED")
    factor = values["trade_tick_value_loss"] / values["trade_tick_size"]
    require(factor == values["trade_contract_size"], "LINEAR_USD_PROJECTION_INCONSISTENT")
    return values


def quantile(values, fraction):
    require(bool(values) and Decimal("0") < fraction <= 1, "QUANTILE_INPUT_INVALID")
    ordered = sorted(values)
    rank = int((Decimal(len(ordered)) * fraction).to_integral_value(rounding=ROUND_CEILING))
    return ordered[rank - 1]


def trade_projection(trade, spec, budget=BUDGET):
    require(isinstance(trade, dict) and trade.get("symbol") == "XAUUSD", "TRADE_SYMBOL_INVALID")
    side = trade.get("side")
    require(side in ("BUY", "SELL"), "TRADE_SIDE_INVALID")
    stamp = trade.get("entryTime")
    require(isinstance(stamp, str), "TRADE_TIME_REQUIRED")
    try:
        parsed = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("TRADE_TIME_INVALID") from exc
    require(parsed.tzinfo is not None and parsed.astimezone(timezone.utc).year == 2025,
            "ONLY_EXPOSED_2025_TRADES_ALLOWED")
    entry = number(trade.get("entryPrice"), "entryPrice")
    stop = number(trade.get("originalSl"), "originalSl")
    require(stop < entry if side == "BUY" else stop > entry, "INITIAL_STOP_GEOMETRY_INVALID")
    budget = number(budget, "budget")
    distance = abs(entry - stop)
    loss_per_lot = distance * spec["trade_tick_value_loss"] / spec["trade_tick_size"]
    minimum_risk = loss_per_lot * spec["volume_min"]
    theoretical = budget / loss_per_lot
    steps = (theoretical / spec["volume_step"]).to_integral_value(rounding=ROUND_FLOOR)
    strict_lot = min(steps * spec["volume_step"], spec["volume_max"])
    if strict_lot < spec["volume_min"]:
        strict_lot = Decimal(0)
    require(strict_lot * loss_per_lot <= budget, "SIZING_EXCEEDS_FIXED_BUDGET")
    return {
        "entryTime": stamp, "side": side,
        "entryPrice": entry, "originalSl": stop, "stopDistance": distance,
        "minimumLotStopRiskUsdProjection": minimum_risk,
        "minimumLotRiskPctOf500Projection": minimum_risk / CAPITAL * 100,
        "minimumLotRiskTo250Budget": minimum_risk / budget,
        "strictLotAt250StopOnlyBudget": strict_lot,
        "fitsStopOnlyBudget": minimum_risk <= budget,
        "arithmeticBalanceAtHalfPercentExcludingFees": minimum_risk / (RISK_PCT / 100),
    }


def summarize(rows):
    require(bool(rows), "EMPTY_EXECUTED_TRADE_COHORT")
    risks = [row["minimumLotStopRiskUsdProjection"] for row in rows]
    return {
        "oldExecutedTrades": len(rows),
        "fitsFixed250StopOnlyBudget": sum(row["fitsStopOnlyBudget"] for row in rows),
        "exceedsFixed250StopOnlyBudget": sum(not row["fitsStopOnlyBudget"] for row in rows),
        "minimumLotStopRiskUsdProjection": {
            "min": min(risks), "medianNearestRank": quantile(risks, Decimal("0.5")),
            "p90NearestRank": quantile(risks, Decimal("0.9")), "max": max(risks),
        },
        "fullCostFeasibility": "UNVERIFIED",
        "projectionVerdict": "STOP_OLD_SPEC_FIXED_BUDGET" if not any(
            row["fitsStopOnlyBudget"] for row in rows) else "DIAGNOSTIC_ONLY_NO_APPROVAL",
    }


def json_default(value):
    if isinstance(value, Decimal):
        return str(value)
    raise TypeError(type(value).__name__)


def analyze(summary, result, receipt):
    require(summary.get("verdict") == result.get("verdict") == "NO_ACCEPTED_EDGE", "OLD_VERDICT_DRIFT")
    require(receipt.get("accepted") is True and receipt.get("symbol") == "XAUUSD", "CAPTURE_NOT_ACCEPTED")
    spec = validate_spec(receipt.get("symbolContract"))
    require(result.get("currentCaptureSpecsDiagnosticOnly") == receipt["symbolContract"], "SPEC_IDENTITY_DRIFT")
    require(set(result.get("results", {})) == {"baseline", "stress"}, "SCENARIO_SET_CHANGED")
    rows = []
    cohorts = {}
    for name in ("baseline", "stress"):
        source = result["results"][name]
        cohort = source.get("trades")
        require(isinstance(cohort, list) and len(cohort) == summary["scenarios"][name]["summary"]["trades"],
                "COHORT_COUNT_DRIFT")
        projected = [{"scenario": name, **trade_projection(trade, spec)} for trade in cohort]
        cohorts[name] = summarize(projected)
        rows.extend(projected)
    report = {
        "identity": IDENTITY, "preCodeDecision": "DIAGNOSTIC_ONLY",
        "stage1Status": "BLOCKED_FRESH_BROKER_AND_COMPLETE_COST_EVIDENCE",
        "marketSimulationsRun": 0, "newMarketDataReads": 0, "nativeQueries": 0,
        "realOrders": 0, "strategyOrRiskSettingsChanged": False,
        "assumptions": {"constantHypotheticalCapitalUsd": CAPITAL,
                        "riskPercent": RISK_PCT, "stopOnlyBudgetUsd": BUDGET,
                        "arithmeticOnly": True, "accountCurrencyNotAttested": True,
                        "historicalAndCurrentContractNotAttested": True},
        "oldSpecObservedAtUtc": receipt.get("acquiredAtUtc"),
        "oldSpecProjection": {key: value for key, value in spec.items()},
        "oldSwapFieldsForClarificationOnly": {
            key: receipt["symbolContract"].get(key) for key in
            ("swap_mode", "swap_long", "swap_short", "swap_rollover3days")},
        "costEvidence": {"commission": "UNVERIFIED", "financing": "UNVERIFIED",
                         "marginAt500": "UNVERIFIED", "currentSpreadAndSlippage": "UNVERIFIED",
                         "nativeOrderCalcProfit": "NOT_QUERIED"},
        "cohorts": cohorts,
        "limitations": [
            "Already executed old cohorts are not all potential strategy signals.",
            "Baseline and stress have different entry sets; do not pool independent support.",
            "Old tick values support a conditional arithmetic projection, not broker acceptance.",
            "Initial-stop loss excludes additional fees, financing and gap/stop execution risk.",
            "No old P/L recomputation, rescue tuning, new simulation or holdout exposure.",
        ],
        "nextEvidence": ["Existing logged-in isolated Paper terminal; do not use a primary terminal.",
                         "Current XAUUSD specification and native USD loss/margin estimates.",
                         "Verified commission, financing units, broker rollover/triple-swap calendar.",
                         "Executable quote/stop grid, trading sessions and margin headroom."],
    }
    return report, rows


def render(report):
    lines = ["# $500 黄金交易可行性：第一阶段离线结果", "",
             "状态：**待当前券商及完整费用证据，未通过交易可行性验收。**", "",
             "固定假设：本金 $500、每笔计划风险 0.5%=$2.50；只重算旧实验已执行交易的初始止损风险。",
             "未重跑行情、策略或盈亏，没有下单。旧规格的美元换算仍是条件估算。", "",
             "| 旧实验视图 | 已执行交易 | 止损风险≤$2.50 | 最小风险 | 中位风险 | P90风险 | 最大风险 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for name, cohort in report["cohorts"].items():
        values = cohort["minimumLotStopRiskUsdProjection"]
        metrics = " | ".join(f"${values[key]:.2f}" for key in ("min", "medianNearestRank", "p90NearestRank", "max"))
        lines.append(f"| {name} | {cohort['oldExecutedTrades']} | {cohort['fitsFixed250StopOnlyBudget']} | {metrics} |")
    lines.extend(["", "以上不是全部潜在信号的可交易比例，也不是独立样本外或新收益结论。两视图不合并计样本。", "",
                  "旧规格：最小手数0.01、合约100、tick size0.01、tick value1；条件下黄金每变动$1，0.01手约变动$1。",
                  "采用入场时的 originalSl，严格向下取手数；达不到最小手数就拒绝，禁止抬高手数。", "",
                  "## 当前缺口", "",
                  "- 没有运行中的 MT5 会话，未连接账户或启动终端。",
                  "- 当前合约、账户币种、原生止损损失估值和保证金尚未确认。",
                  "- 佣金、融资及展期时钟未核实；旧 swap_mode=0 同时存在非零名义费率，不能据此认定免费持仓。",
                  "- 当前 SymbolCustom 回测通路不支持完整融资字段，后续必须单独验证，不能默认为零。", "",
                  "## 下一步", "",
                  "核对既有隔离 Paper 会话的当前合约及完整费用；在该证据齐备之前，后续研究、Paper 晋级和 Live 均不推进。",
                  "若当前合约仍不能遵守预算，停止这个$500合约方案；只调查经核实的更小合约信息，不修改止损或扩大风险救援。", "",
                  "完整数值及来源：feasibility.json、feasibility.csv、input-manifest.json。",
                  "目标与续接状态：goal.md、checkpoint.json。", ""])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=TASK_DIR)
    args = parser.parse_args()
    loaded = {}
    manifest = {}
    for key, path in (("summary", SUMMARY), ("result", FULL), ("receipt", RECEIPT)):
        loaded[key], manifest[key] = read_pinned(path, PINS[key])
    require(loaded["summary"]["fullResultSha256"] == PINS["result"], "SUMMARY_RESULT_LINK_MISMATCH")
    require(next(item["sha256"] for item in loaded["summary"]["sourceFiles"]
                 if item["name"] == "receipt.json") == PINS["receipt"], "SUMMARY_RECEIPT_LINK_MISMATCH")
    report, rows = analyze(loaded["summary"], loaded["result"], loaded["receipt"])
    for key, value in manifest.items():
        require(hashlib.sha256(Path(value["path"]).read_bytes()).hexdigest() == PINS[key], "INPUT_CHANGED_DURING_ANALYSIS")
    report["generatedAtUtc"] = datetime.now(timezone.utc).isoformat()
    report["sourceHashesVerifiedBeforeAndAfter"] = True
    report["scriptSha256"] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    output = args.output.resolve()
    require(output == TASK_DIR.resolve() or output.is_relative_to(PROJECT.resolve()), "PROJECT_OUTPUT_REQUIRED")
    output.mkdir(parents=True, exist_ok=True)
    outputs = ("feasibility.json", "feasibility.csv", "input-manifest.json", "stage1-report.md")
    require(not any((output / name).exists() for name in outputs), "REFUSE_OUTPUT_OVERWRITE")
    for name, data in (("feasibility.json", report), ("input-manifest.json", manifest)):
        with (output / name).open("x", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2, ensure_ascii=False, default=json_default)
            handle.write("\n")
    with (output / "feasibility.csv").open("x", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    with (output / "stage1-report.md").open("x", encoding="utf-8") as handle:
        handle.write(render(report))
    print(json.dumps({"status": report["stage1Status"], "output": str(output),
                      "cohorts": report["cohorts"]}, ensure_ascii=True, default=json_default))


if __name__ == "__main__":
    main()
