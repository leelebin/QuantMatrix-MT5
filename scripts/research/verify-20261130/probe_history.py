# Read-only: count Elev8 bars per year per symbol/TF to find history depth. No orders.
import MetaTrader5 as mt5, sys
from datetime import datetime, timezone
mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe")
TF = {"1m": mt5.TIMEFRAME_M1, "5m": mt5.TIMEFRAME_M5, "15m": mt5.TIMEFRAME_M15, "1h": mt5.TIMEFRAME_H1, "4h": mt5.TIMEFRAME_H4}
for s in sys.argv[1].split(","):
    mt5.symbol_select(s, True)
    row = []
    for tn, tf in TF.items():
        cnt = []
        for y in range(2021, 2027):
            r = mt5.copy_rates_range(s, tf, datetime(y, 1, 1, tzinfo=timezone.utc), datetime(y + 1, 1, 1, tzinfo=timezone.utc))
            n = 0 if r is None else len(r)
            first = datetime.fromtimestamp(int(r[0][0]), tz=timezone.utc).strftime("%Y-%m-%d") if n else "-"
            cnt.append(f"{y}:{n}({first})")
        row.append(tn + " " + " ".join(cnt))
    print(s); [print("  ", x) for x in row]
mt5.shutdown()
