# Read-only: attach to the running Elev8 terminal and copy closed bars month by month.
# No login, no orders. Output: <out>/<SYM>/<tf>.json  {latestClosed, symbolInfo, candles:[...]}
import MetaTrader5 as mt5, json, sys, os
from datetime import datetime, timezone
out_dir, syms, tfs, start_year = sys.argv[1], sys.argv[2].split(","), sys.argv[3].split(","), int(sys.argv[4])
TF = {"1m": mt5.TIMEFRAME_M1, "5m": mt5.TIMEFRAME_M5, "15m": mt5.TIMEFRAME_M15, "30m": mt5.TIMEFRAME_M30,
      "1h": mt5.TIMEFRAME_H1, "4h": mt5.TIMEFRAME_H4}
if not mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe"):
    print("init failed", mt5.last_error()); raise SystemExit(1)
print("server", mt5.account_info().server, flush=True)
for s in syms:
    mt5.symbol_select(s, True)
    i = mt5.symbol_info(s)
    info = {k: getattr(i, k) for k in ("digits", "point", "trade_contract_size", "trade_tick_value", "trade_tick_size", "volume_min", "volume_step", "currency_profit")}
    os.makedirs(f"{out_dir}/{s}", exist_ok=True)
    for tn in tfs:
        tf = TF[tn]
        lc = mt5.copy_rates_from_pos(s, tf, 1, 1)
        if lc is None or len(lc) == 0: print(s, tn, "no latest", mt5.last_error(), flush=True); continue
        lc = int(lc[0][0])
        rows = {}
        y, m = start_year, 1
        while (y, m) <= (2026, 12):
            ny, nm = (y + (m == 12), 1 if m == 12 else m + 1)
            r = mt5.copy_rates_range(s, tf, datetime(y, m, 1, tzinfo=timezone.utc), datetime(ny, nm, 1, tzinfo=timezone.utc))
            if r is not None:
                for x in r:
                    t = int(x[0])
                    if t > lc: continue
                    rows[t] = {"sourceEpoch": t, "sourceEpochUnit": "seconds",
                               "time": datetime.fromtimestamp(t, tz=timezone.utc).isoformat().replace("+00:00", ".000Z"),
                               "open": float(x[1]), "high": float(x[2]), "low": float(x[3]), "close": float(x[4]),
                               "tickVolume": int(x[5]), "spread": int(x[6]), "volume": int(x[7])}
            y, m = ny, nm
        data = [rows[k] for k in sorted(rows)]
        with open(f"{out_dir}/{s}/{tn}.json", "w") as f:
            json.dump({"symbol": s, "timeframe": tn, "latestClosed": lc, "symbolInfo": info, "candles": data}, f)
        print(s, tn, "bars", len(data), "first", data[0]["time"] if data else None, "last", data[-1]["time"] if data else None, flush=True)
mt5.shutdown()
