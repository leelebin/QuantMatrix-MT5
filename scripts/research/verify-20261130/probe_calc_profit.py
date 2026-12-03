# Read-only: mt5.order_calc_profit (pure calculation, no order) for 1 lot and a +1.0 price move; plus SPX500 spec.
import MetaTrader5 as mt5, json
mt5.initialize(path=r"C:\Program Files\MetaTrader 5\terminal64.exe")
out = {}
for s in ("US30","NAS100","SPX500","GER40","XAUUSD","XAGUSD","XTIUSD","XBRUSD","USDJPY","EURJPY","GBPJPY"):
    mt5.symbol_select(s, True); i = mt5.symbol_info(s); t = mt5.symbol_info_tick(s)
    p = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, 1.0, t.ask, t.ask + 1.0)
    out[s] = {"digits": i.digits, "point": i.point, "tick_size": i.trade_tick_size, "tick_value": i.trade_tick_value, "contract": i.trade_contract_size, "calc_mode": i.trade_calc_mode, "profit_1lot_plus1": p, "spread_pts": i.spread, "volume_min": i.volume_min}
    print(s, out[s])
json.dump(out, open("../../../tmp/elev8_calc_profit.json", "w"), indent=1)
mt5.shutdown()
