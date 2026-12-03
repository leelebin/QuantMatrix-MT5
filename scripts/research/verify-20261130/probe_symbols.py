# Read-only: attach to running Elev8 terminal, list symbols + specs. No orders, no login.
import MetaTrader5 as mt5, json, sys
if not mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe"):
    print("init failed", mt5.last_error()); raise SystemExit(1)
acc = mt5.account_info(); ti = mt5.terminal_info()
print("server", acc.server, "company", ti.company, "maxbars", ti.maxbars, "path", ti.path)
want = sys.argv[1].split(",")
syms = mt5.symbols_get()
names = [s.name for s in syms]
print("nsymbols", len(names))
print("ALL", ",".join(names))
out = {}
for n in want:
    i = mt5.symbol_info(n)
    if i is None: out[n] = None; continue
    out[n] = {k: getattr(i, k) for k in ("digits","point","spread","spread_float","trade_contract_size","trade_tick_value","trade_tick_size","volume_min","volume_step","volume_max","currency_profit","currency_margin","trade_stops_level","path","description")}
json.dump(out, open(sys.argv[2], "w"), indent=1)
for k, v in out.items(): print(k, v and {x: v[x] for x in ("digits","point","spread","trade_contract_size","trade_tick_value","trade_tick_size","volume_min","currency_profit")})
mt5.shutdown()
