import importlib
import sys
import types
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import call, patch


class SerializeTradeCheckTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mt5_stub = types.SimpleNamespace(
            TRADE_RETCODE_REQUOTE=10004,
            TRADE_RETCODE_REJECT=10006,
            TRADE_RETCODE_PLACED=10008,
            TRADE_RETCODE_DONE=10009,
            TRADE_RETCODE_DONE_PARTIAL=10010,
            TRADE_RETCODE_MARKET_CLOSED=10018,
            TRADE_ACTION_DEAL=1,
            TRADE_ACTION_REMOVE=8,
            ACCOUNT_TRADE_MODE_DEMO=0,
            ACCOUNT_TRADE_MODE_CONTEST=1,
            ACCOUNT_TRADE_MODE_REAL=2,
            ACCOUNT_MARGIN_MODE_RETAIL_NETTING=0,
            ACCOUNT_MARGIN_MODE_EXCHANGE=1,
            ACCOUNT_MARGIN_MODE_RETAIL_HEDGING=2,
            SYMBOL_TRADE_MODE_DISABLED=0,
            SYMBOL_TRADE_MODE_LONGONLY=1,
            SYMBOL_TRADE_MODE_SHORTONLY=2,
            SYMBOL_TRADE_MODE_CLOSEONLY=3,
            SYMBOL_TRADE_MODE_FULL=4,
            DEAL_ENTRY_IN=0,
            DEAL_ENTRY_OUT=1,
            DEAL_ENTRY_INOUT=2,
            DEAL_ENTRY_OUT_BY=3,
            DEAL_REASON_CLIENT=0,
            DEAL_REASON_MOBILE=1,
            DEAL_REASON_WEB=2,
            DEAL_REASON_EXPERT=3,
            DEAL_REASON_SL=4,
            DEAL_REASON_TP=5,
            DEAL_REASON_SO=6,
            DEAL_REASON_ROLLOVER=7,
            DEAL_REASON_VMARGIN=8,
            DEAL_REASON_SPLIT=9,
            ORDER_TYPE_BUY=0,
            ORDER_TYPE_SELL=1,
            ORDER_TYPE_BUY_LIMIT=2,
            ORDER_TYPE_SELL_LIMIT=3,
            ORDER_TYPE_BUY_STOP=4,
            ORDER_TYPE_SELL_STOP=5,
            ORDER_TYPE_BUY_STOP_LIMIT=6,
            ORDER_TYPE_SELL_STOP_LIMIT=7,
            ORDER_TIME_GTC=0,
            TIMEFRAME_M1=1,
            TIMEFRAME_M5=5,
            TIMEFRAME_M15=15,
            TIMEFRAME_M30=30,
            TIMEFRAME_H1=60,
            TIMEFRAME_H2=120,
            TIMEFRAME_H4=240,
            TIMEFRAME_H6=360,
            TIMEFRAME_H8=480,
            TIMEFRAME_H12=720,
            TIMEFRAME_D1=1440,
            TIMEFRAME_W1=10080,
            TIMEFRAME_MN1=43200,
        )
        cls.mt5_patch = patch.dict(sys.modules, {"MetaTrader5": cls.mt5_stub})
        cls.mt5_patch.start()
        cls.mt5_bridge = importlib.import_module("mt5_bridge")

    @classmethod
    def tearDownClass(cls):
        cls.mt5_patch.stop()
        sys.modules.pop("mt5_bridge", None)

    def test_serialize_trade_check_allows_preflight_success_retcodes(self):
        for retcode in (0, 10008, 10009):
            with self.subTest(retcode=retcode):
                check = SimpleNamespace(retcode=retcode, comment="Done")
                result = self.mt5_bridge.serialize_trade_check(check)
                self.assertTrue(result["allowed"])
                self.assertEqual(result["retcode"], retcode)

    def test_none_deal_history_is_error_even_if_last_error_claims_success(self):
        for params in ({"ticket": "8001"}, {"positionId": "7001"}, {}):
            with self.subTest(params=params), \
                 patch.object(self.mt5_bridge.mt5, "history_deals_get", return_value=None, create=True), \
                 patch.object(self.mt5_bridge.mt5, "last_error", return_value=(1, "private diagnostic"), create=True):
                result = self.mt5_bridge.handle_get_deals(params)
                self.assertFalse(result["success"])
                self.assertEqual(result["codeName"], "BROKER_DEAL_HISTORY_UNAVAILABLE")
                self.assertNotIn("private diagnostic", str(result))

    def test_empty_deal_history_remains_a_successful_empty_query(self):
        with patch.object(self.mt5_bridge.mt5, "history_deals_get", return_value=(), create=True):
            self.assertEqual(self.mt5_bridge.handle_get_deals({"positionId": "7001"}),
                             {"success": True, "result": []})

    def test_deal_serializer_does_not_invent_a_zero_fee(self):
        deal = SimpleNamespace(ticket=9001, order=8001, position_id=7001, symbol="US30", type=0,
                               entry=0, volume=0.1, price=100, profit=0, swap=0, commission=0,
                               comment="fixture", time=1780000000)
        self.assertIsNone(self.mt5_bridge.serialize_deal(deal)["fee"])

    def test_close_receipt_never_falls_back_to_a_different_position(self):
        position = SimpleNamespace(symbol="US30", type=0, volume=0.1)
        result = SimpleNamespace(retcode=10009, order=8002, deal=9002, volume=0.1, price=100, comment="Done")
        with patch.object(self.mt5_bridge.mt5, "positions_get", return_value=[position], create=True), \
             patch.object(self.mt5_bridge, "build_market_order_request", return_value=({}, SimpleNamespace(), None, None)), \
             patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), \
             patch.object(self.mt5_bridge.mt5, "order_send", return_value=result, create=True), \
             patch.object(self.mt5_bridge, "get_order_deals", return_value=[SimpleNamespace(position_id=7002, symbol="US30", entry=1)]):
            response = self.mt5_bridge.execute_position_close(7001)
        self.assertTrue(response["result"]["brokerAccepted"])
        self.assertTrue(response["result"]["reconciliationPending"])
        self.assertIsNone(response["result"]["closeDeal"])

    def test_accepted_close_with_failed_history_remains_pending_not_rejected(self):
        position = SimpleNamespace(symbol="US30", type=0, volume=0.1)
        for retcode in (10008, 10009, 10010):
            result = SimpleNamespace(retcode=retcode, order=8002, deal=9002, volume=0.1, price=100, comment="Done")
            with self.subTest(retcode=retcode), \
                 patch.object(self.mt5_bridge.mt5, "positions_get", return_value=[position], create=True), \
                 patch.object(self.mt5_bridge, "build_market_order_request", return_value=({}, SimpleNamespace(), None, None)), \
                 patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), \
                 patch.object(self.mt5_bridge.mt5, "order_send", return_value=result, create=True), \
                 patch.object(self.mt5_bridge.mt5, "history_deals_get", return_value=None, create=True):
                response = self.mt5_bridge.execute_position_close(7001)
                self.assertTrue(response["success"])
                self.assertTrue(response["result"]["brokerAccepted"])
                self.assertTrue(response["result"]["reconciliationPending"])
                self.assertIsNone(response["result"]["closeDeal"])

    def test_close_rejection_requires_no_order_deal_or_volume(self):
        position = SimpleNamespace(symbol="US30", type=0, volume=0.1)
        request = {"position": 7001, "symbol": "US30", "type": 1, "volume": 0.1}
        for retcode, order, deal, volume, expected in (
            (10018, 0, 0, 0, "DEFINITE_REJECTED"), (10012, 0, 0, 0, "AMBIGUOUS"),
            (10018, 8001, 0, 0, "AMBIGUOUS"), (10018, 0, 9001, 0.1, "AMBIGUOUS"),
        ):
            native = SimpleNamespace(retcode=retcode, order=order, deal=deal, volume=volume, comment="fixture")
            with self.subTest(retcode=retcode, order=order, deal=deal), \
                 patch.object(self.mt5_bridge, "_close_ownership_snapshot", return_value=position), \
                 patch.object(self.mt5_bridge, "build_market_order_request", return_value=(request, SimpleNamespace(), None, None)), \
                 patch.object(self.mt5_bridge, "serialize_symbol_info", return_value={}), \
                 patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), \
                 patch.object(self.mt5_bridge.mt5, "order_send", return_value=native, create=True):
                result = self.mt5_bridge.execute_position_close(7001, expected_ownership={"fixture": True})
            self.assertFalse(result["success"])
            self.assertEqual(result["details"]["closeOutcome"], expected)

    def test_strict_inventory_does_not_turn_native_failure_into_empty_inventory(self):
        for getter, handler, code in (
            ("orders_get", self.mt5_bridge.handle_get_orders, "BROKER_ORDER_INVENTORY_UNAVAILABLE"),
            ("positions_get", self.mt5_bridge.handle_get_positions, "BROKER_POSITION_INVENTORY_UNAVAILABLE"),
        ):
            with self.subTest(getter=getter), \
                 patch.object(self.mt5_bridge.mt5, getter, return_value=None, create=True):
                self.assertEqual(handler({"requireComplete": True})["code"], code)

    def test_history_lookup_rechecks_account_and_rejects_duplicate_tokens(self):
        packet, _, account = self.entry_fixture({"comment": "qmp_" + "a" * 24})
        authorization = packet["entryAuthorization"]
        authorization["scope"] = "paper"
        authorization["account"]["tradeMode"] = 0
        account.trade_mode = 0
        order = SimpleNamespace(ticket=8001, symbol="US30", type=0, magic=202400,
                                comment=packet["comment"], volume_initial=0.1)
        request = {"entryAuthorization": authorization, "from": "2026-11-10T00:00:00Z", "to": "2026-11-11T00:00:00Z"}
        with patch.object(self.mt5_bridge.mt5, "account_info", return_value=account, create=True), \
             patch.object(self.mt5_bridge.mt5, "history_orders_get", return_value=(order,), create=True) as history:
            self.assertEqual(self.mt5_bridge.handle_find_paper_entry_order(request)["result"]["orderId"], "8001")
            history.return_value = (order, order)
            self.assertEqual(self.mt5_bridge.handle_find_paper_entry_order(request)["code"], "ENTRY_ORDER_IDENTITY_AMBIGUOUS")
            history.return_value = None
            self.assertEqual(self.mt5_bridge.handle_find_paper_entry_order(request)["code"], "ENTRY_ORDER_HISTORY_UNAVAILABLE")
        switched = SimpleNamespace(**{**vars(account), "login": 1235})
        with patch.object(self.mt5_bridge.mt5, "account_info", side_effect=[account, switched], create=True), \
             patch.object(self.mt5_bridge.mt5, "history_orders_get", return_value=(order,), create=True):
            self.assertEqual(self.mt5_bridge.handle_find_paper_entry_order(request)["code"], "ENTRY_ACCOUNT_MISMATCH")

    def entry_fixture(self, params=None):
        fields = {"symbol": "US30", "type": "BUY", "volume": 0.1, "sl": 99.0, "tp": 110.0, "comment": "fixture"}
        fields.update(params or {})
        account = SimpleNamespace(login=1234, server="Fixture", trade_mode=2, margin_mode=2,
                                  currency="USD", trade_allowed=True)
        request = {**fields, "type": 0 if fields["type"] == "BUY" else 1, "magic": 202400,
                   "price": (fields["sl"] + fields["tp"]) / 2}
        authorization = {"version": "mt5_entry_authorization_v1", "scope": "live", "maxLoss": 10.0,
                         "account": {"login": "1234", "server": "Fixture", "tradeMode": 2, "marginMode": 2,
                                     "currency": "USD", "sessionId": self.mt5_bridge.entry_session_id},
                         "request": request}
        return {**fields, "entryAuthorization": authorization,
                "expiresAtMs": int(datetime.now(timezone.utc).timestamp() * 1000) + 30000}, request, account

    def place_approved_entry(self, params):
        packet, request, account = self.entry_fixture(params)
        with patch.object(self.mt5_bridge, "build_market_order_request",
                          return_value=(request, SimpleNamespace(digits=1), None, None)), \
             patch.object(self.mt5_bridge.mt5, "account_info", return_value=account, create=True), \
             patch.object(self.mt5_bridge.mt5, "order_calc_profit", return_value=-1.0, create=True):
            return self.mt5_bridge.handle_place_order(packet)

    def test_entry_expiry_and_switched_account_never_send(self):
        packet, request, account = self.entry_fixture()
        other = SimpleNamespace(**{**vars(account), "login": 9876})
        with patch.object(self.mt5_bridge.mt5, "account_info", return_value=other, create=True), \
             patch.object(self.mt5_bridge.mt5, "order_send", create=True) as send:
            response = self.mt5_bridge.handle_place_order(packet)
            self.assertEqual(response["code"], "ENTRY_ACCOUNT_MISMATCH")
            response = self.mt5_bridge.handle_place_order({**packet, "expiresAtMs": 1})
            self.assertEqual(response["code"], "ENTRY_COMMAND_EXPIRED")
            send.assert_not_called()

    def test_entry_rechecks_current_stop_and_loss_budget_at_send(self):
        packet, request, account = self.entry_fixture()
        native = self.mt5_bridge.mt5
        with patch.object(native, "account_info", return_value=account, create=True), \
             patch.object(native, "order_send", create=True) as send, \
             patch.object(native, "order_calc_profit", return_value=-11.0, create=True), \
             patch.object(self.mt5_bridge, "build_market_order_request",
                          return_value=(request, SimpleNamespace(digits=1), None, None)) as build:
            response = self.mt5_bridge.handle_place_order(packet)
            self.assertEqual(response["code"], "ENTRY_RISK_BUDGET_EXCEEDED")
            build.return_value = ({**request, "sl": 97.5}, SimpleNamespace(digits=1), None, None)
            response = self.mt5_bridge.handle_place_order(packet)
            self.assertEqual(response["code"], "ENTRY_PROTECTION_CHANGED")
            send.assert_not_called()

    def test_entry_post_fill_uses_native_protection_and_actual_volume(self):
        packet, request, account = self.entry_fixture()
        position = SimpleNamespace(ticket=7001, symbol="US30", type=0, magic=202400, volume=0.1,
                                   sl=99.0, tp=110.0, price_open=100.0)
        native = self.mt5_bridge.mt5
        with patch.object(native, "account_info", return_value=account, create=True), \
             patch.object(native, "positions_get", return_value=[position], create=True), \
             patch.object(native, "order_calc_profit", return_value=-3.0, create=True) as profit:
            params = {"positionId": "7001", "filledVolume": 0.1, "entryAuthorization": packet["entryAuthorization"]}
            self.assertTrue(self.mt5_bridge.handle_verify_entry_protection(params)["result"]["passed"])
            profit.assert_called_with(0, "US30", 0.1, 100.0, 99.0)
            position.sl = 0
            self.assertEqual(self.mt5_bridge.handle_verify_entry_protection(params)["code"],
                             "ENTRY_POSITION_PROTECTION_MISMATCH")

    def test_accepted_entry_with_failed_history_remains_pending_not_rejected(self):
        result = SimpleNamespace(retcode=10009, order=8001, deal=9001, volume=0.1, price=100, comment="Done")
        with patch.object(self.mt5_bridge, "build_market_order_request", return_value=({}, SimpleNamespace(), None, None)), \
             patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), \
             patch.object(self.mt5_bridge.mt5, "order_send", return_value=result, create=True), \
             patch.object(self.mt5_bridge.mt5, "history_deals_get", return_value=None, create=True):
            response = self.place_approved_entry({"symbol": "US30", "type": "BUY", "volume": 0.1})
        self.assertTrue(response["success"])
        self.assertTrue(response["result"]["brokerAccepted"])
        self.assertTrue(response["result"]["reconciliationPending"])
        self.assertIsNone(response["result"]["positionId"])

    def test_account_info_attests_retail_hedging_margin_mode(self):
        account = SimpleNamespace(
            balance=10000.0,
            equity=10025.0,
            currency="USD",
            leverage=100,
            margin=100.0,
            margin_free=9925.0,
            profit=25.0,
            login=12345678,
            server="Broker-Live",
            name="Test",
            trade_allowed=True,
            trade_mode=self.mt5_bridge.mt5.ACCOUNT_TRADE_MODE_REAL,
            margin_mode=self.mt5_bridge.mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING,
        )

        with patch.object(self.mt5_bridge.mt5, "account_info", return_value=account, create=True):
            result = self.mt5_bridge.handle_get_account_info({})

        self.assertTrue(result["success"])
        self.assertEqual(result["result"]["marginMode"], 2)
        self.assertEqual(result["result"]["marginModeName"], "RETAIL_HEDGING")
        self.assertIs(result["result"]["isHedging"], True)

    def test_handle_connect_explicitly_logs_in_and_verifies_account(self):
        account = SimpleNamespace(login=44938841, server="Elev8-Real2")

        with patch.object(self.mt5_bridge.mt5, "initialize", return_value=True, create=True) as initialize, \
             patch.object(self.mt5_bridge.mt5, "login", return_value=True, create=True) as login, \
             patch.object(self.mt5_bridge.mt5, "account_info", return_value=account, create=True):
            result = self.mt5_bridge.handle_connect({
                "login": "44938841",
                "password": "secret",
                "server": "Elev8-Real2",
                "path": "C:/MT5-Live/terminal64.exe",
            })

        self.assertTrue(result["success"])
        initialize.assert_called_once_with(
            login=44938841,
            password="secret",
            server="Elev8-Real2",
            path="C:/MT5-Live/terminal64.exe",
        )
        login.assert_called_once_with(login=44938841, password="secret", server="Elev8-Real2")

    def test_handle_connect_leaves_account_mismatch_policy_to_service(self):
        account = SimpleNamespace(login=230044684, server="Elev8-Demo2")

        with patch.object(self.mt5_bridge.mt5, "initialize", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "login", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "account_info", return_value=account, create=True), \
             patch.object(self.mt5_bridge.mt5, "shutdown", return_value=True, create=True) as shutdown:
            result = self.mt5_bridge.handle_connect({
                "login": "44938841",
                "password": "secret",
                "server": "Elev8-Real2",
            })

        self.assertTrue(result["success"])
        shutdown.assert_not_called()

    def test_serialize_trade_check_rejects_blocking_retcodes(self):
        cases = (
            (10004, "REQUOTE"),
            (10006, "REJECT"),
            (10018, "MARKET_CLOSED"),
        )

        for retcode, retcode_name in cases:
            with self.subTest(retcode=retcode):
                check = SimpleNamespace(retcode=retcode, comment=retcode_name.title())
                result = self.mt5_bridge.serialize_trade_check(check)
                self.assertFalse(result["allowed"])
                self.assertEqual(result["retcodeName"], retcode_name)

    def test_serialize_trade_check_does_not_allow_unknown_retcode(self):
        result = self.mt5_bridge.serialize_trade_check(SimpleNamespace(retcode=None, comment=None))
        self.assertFalse(result["allowed"])
        self.assertIsNone(result["retcode"])

    def test_serialize_symbol_info_includes_contract_fields(self):
        symbol_info = SimpleNamespace(
            name="ETHUSD",
            path="Crypto\\ETHUSD",
            visible=True,
            trade_mode=self.mt5_bridge.mt5.SYMBOL_TRADE_MODE_FULL,
            spread=12,
            digits=2,
            point=0.01,
            trade_stops_level=0,
            trade_freeze_level=0,
            volume_min=0.01,
            volume_max=500.0,
            volume_step=0.01,
            trade_tick_size=0.01,
            trade_tick_value=0.1,
            trade_tick_value_profit=0.1,
            trade_tick_value_loss=0.1,
            trade_contract_size=10.0,
            currency_base="ETH",
            currency_profit="USD",
            currency_margin="USD",
        )

        result = self.mt5_bridge.serialize_symbol_info(symbol_info)

        self.assertEqual(result["tradeTickSize"], 0.01)
        self.assertEqual(result["tradeTickValue"], 0.1)
        self.assertEqual(result["tradeContractSize"], 10.0)
        self.assertEqual(result["currencyProfit"], "USD")

    def test_handle_calculate_order_profit_returns_profit(self):
        symbol_info = SimpleNamespace(
            name="ETHUSD",
            visible=True,
            trade_mode=self.mt5_bridge.mt5.SYMBOL_TRADE_MODE_FULL,
            spread=0,
            digits=2,
            point=0.01,
            trade_stops_level=0,
            trade_freeze_level=0,
            volume_min=0.01,
            volume_max=500.0,
            volume_step=0.01,
        )
        tick = SimpleNamespace(time=0, bid=2300.0, ask=2300.1, last=2300.05, time_msc=0)

        with patch.object(self.mt5_bridge, "ensure_symbol_ready", return_value=(symbol_info, tick, None)), \
             patch.object(self.mt5_bridge.mt5, "order_calc_profit", return_value=-131.1, create=True):
            result = self.mt5_bridge.handle_calculate_order_profit({
                "symbol": "ETHUSD",
                "type": "BUY",
                "volume": 1.0,
                "openPrice": 2318.15,
                "closePrice": 2305.04,
            })

        self.assertTrue(result["success"])
        self.assertAlmostEqual(result["result"]["profit"], -131.1)
        self.assertEqual(result["result"]["symbolInfo"]["volumeMin"], 0.01)

    def test_handle_place_order_returns_all_immediate_component_fills(self):
        tick = SimpleNamespace(time=0, bid=53058.0, ask=53060.0, last=53059.0, time_msc=0)
        send_result = SimpleNamespace(
            retcode=self.mt5_bridge.mt5.TRADE_RETCODE_DONE,
            order=5001,
            deal=9002,
            volume=0.1,
            price=53059.0,
        )

        def deal(ticket, volume, price, time_msc):
            return SimpleNamespace(
                ticket=ticket,
                order=5001,
                position_id=7001,
                symbol="US30",
                type=self.mt5_bridge.mt5.ORDER_TYPE_BUY,
                volume=volume,
                price=price,
                profit=0.0,
                swap=0.0,
                commission=-0.5,
                fee=0.0,
                comment="QM-test", magic=202400,
                entry=self.mt5_bridge.mt5.DEAL_ENTRY_IN,
                reason=self.mt5_bridge.mt5.DEAL_REASON_EXPERT,
                time=1776506400,
                time_msc=time_msc,
            )

        component_fills = [
            deal(9001, 0.04, 53059.0, 1),
            deal(9002, 0.06, 53060.0, 2),
        ]
        with patch.object(
            self.mt5_bridge,
            "build_market_order_request",
            return_value=({"symbol": "US30"}, SimpleNamespace(), tick, None),
        ), patch.object(
            self.mt5_bridge,
            "is_tick_stale",
            return_value=False,
        ), patch.object(
            self.mt5_bridge.mt5,
            "order_send",
            return_value=send_result,
            create=True,
        ), patch.object(
            self.mt5_bridge,
            "get_order_deals",
            return_value=component_fills,
        ):
            result = self.place_approved_entry({
                "symbol": "US30",
                "type": "BUY",
                "volume": 0.1,
                "sl": 53000,
                "tp": 53150,
                "comment": "QM-test",
            })

        self.assertTrue(result["success"])
        self.assertEqual(result["result"]["positionId"], "7001")
        self.assertEqual([item["id"] for item in result["result"]["entryDeals"]], ["9001", "9002"])
        self.assertEqual(result["result"]["entryDeal"]["id"], "9002")

    def test_handle_place_order_accepts_done_partial_and_reports_reconciled_volume(self):
        tick = SimpleNamespace(time=0, bid=53058.0, ask=53060.0, last=53059.0, time_msc=0)
        send_result = SimpleNamespace(
            retcode=self.mt5_bridge.mt5.TRADE_RETCODE_DONE_PARTIAL,
            order=5010,
            deal=9011,
            volume=0.06,
            price=53059.5,
            comment="Done partial",
        )
        component_fills = [
            SimpleNamespace(
                ticket=9010, order=5010, position_id=7010, symbol="US30",
                type=self.mt5_bridge.mt5.ORDER_TYPE_BUY, volume=0.04, price=53059.0,
                profit=0.0, swap=0.0, commission=-0.2, fee=0.0,
                comment="qmx-partial", magic=202400, entry=self.mt5_bridge.mt5.DEAL_ENTRY_IN,
                reason=self.mt5_bridge.mt5.DEAL_REASON_EXPERT, time=1776506400, time_msc=1,
            ),
            SimpleNamespace(
                ticket=9011, order=5010, position_id=7010, symbol="US30",
                type=self.mt5_bridge.mt5.ORDER_TYPE_BUY, volume=0.02, price=53060.0,
                profit=0.0, swap=0.0, commission=-0.1, fee=0.0,
                comment="qmx-partial", magic=202400, entry=self.mt5_bridge.mt5.DEAL_ENTRY_IN,
                reason=self.mt5_bridge.mt5.DEAL_REASON_EXPERT, time=1776506400, time_msc=2,
            ),
        ]

        with patch.object(
            self.mt5_bridge, "build_market_order_request",
            return_value=({"symbol": "US30"}, SimpleNamespace(digits=1), tick, None),
        ), patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), patch.object(
            self.mt5_bridge.mt5, "order_send", return_value=send_result, create=True,
        ), patch.object(self.mt5_bridge, "get_order_deals", return_value=component_fills):
            result = self.place_approved_entry({
                "symbol": "US30", "type": "BUY", "volume": 0.1,
                "sl": 53000, "tp": 53150, "comment": "qmx-partial",
            })

        self.assertTrue(result["success"])
        self.assertEqual(result["result"]["retcode"], 10010)
        self.assertEqual(result["result"]["retcodeName"], "DONE_PARTIAL")
        self.assertIs(result["result"]["brokerAccepted"], True)
        self.assertAlmostEqual(result["result"]["executedVolume"], 0.06)
        self.assertEqual(result["result"]["entryDeals"][0]["type"], 0)
        self.assertEqual(result["result"]["entryDeals"][0]["typeName"], "BUY")

    def test_handle_place_order_accepts_placed_without_inventing_position_id(self):
        tick = SimpleNamespace(time=0, bid=53058.0, ask=53060.0, last=53059.0, time_msc=0)
        send_result = SimpleNamespace(
            retcode=self.mt5_bridge.mt5.TRADE_RETCODE_PLACED,
            order=5020,
            deal=0,
            volume=0.0,
            price=0.0,
            comment="Placed",
        )

        with patch.object(
            self.mt5_bridge, "build_market_order_request",
            return_value=({"symbol": "US30"}, SimpleNamespace(digits=1), tick, None),
        ), patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), patch.object(
            self.mt5_bridge.mt5, "order_send", return_value=send_result, create=True,
        ), patch.object(self.mt5_bridge, "get_order_deals", return_value=[]):
            result = self.place_approved_entry({
                "symbol": "US30", "type": "SELL", "volume": 0.1,
                "sl": 53120, "tp": 52989, "comment": "qmx-placed",
            })

        self.assertTrue(result["success"])
        self.assertEqual(result["result"]["retcode"], 10008)
        self.assertEqual(result["result"]["retcodeName"], "PLACED")
        self.assertEqual(result["result"]["orderId"], "5020")
        self.assertIsNone(result["result"]["positionId"])
        self.assertIsNone(result["result"]["entryDeal"])

    def test_handle_cancel_order_removes_exact_active_remainder(self):
        send_result = SimpleNamespace(
            retcode=self.mt5_bridge.mt5.TRADE_RETCODE_DONE,
            comment="Done",
        )
        with patch.object(
            self.mt5_bridge.mt5, "orders_get",
            return_value=[SimpleNamespace(ticket=5020)], create=True,
        ), patch.object(
            self.mt5_bridge.mt5, "order_send", return_value=send_result, create=True,
        ) as order_send:
            result = self.mt5_bridge.handle_cancel_order({"orderId": "5020"})

        self.assertTrue(result["success"])
        self.assertIs(result["result"]["cancelled"], True)
        self.assertEqual(result["result"]["orderId"], "5020")
        order_send.assert_called_once_with({
            "action": self.mt5_bridge.mt5.TRADE_ACTION_REMOVE,
            "order": 5020,
            "comment": "QM-cancel-remainder",
        })

    def test_handle_get_orders_exposes_real_numeric_type_and_exact_ownership_fields(self):
        order = SimpleNamespace(
            ticket=5021,
            symbol="US30.alias",
            type=self.mt5_bridge.mt5.ORDER_TYPE_BUY,
            volume_current=0.06,
            price_open=54000.0,
            sl=53900.0,
            tp=54200.0,
            price_current=54001.0,
            comment="qmx-owned-order-token",
            magic=202400,
        )
        with patch.object(
            self.mt5_bridge.mt5, "orders_get", return_value=[order], create=True,
        ):
            result = self.mt5_bridge.handle_get_orders({})

        self.assertTrue(result["success"])
        self.assertEqual(result["result"][0]["type"], self.mt5_bridge.mt5.ORDER_TYPE_BUY)
        self.assertEqual(result["result"][0]["typeName"], "BUY")
        self.assertEqual(result["result"][0]["magic"], 202400)
        self.assertEqual(result["result"][0]["comment"], "qmx-owned-order-token")

    def test_handle_partial_close_position_returns_close_result(self):
        position = SimpleNamespace(symbol="EURUSD", volume=0.5, type=self.mt5_bridge.mt5.ORDER_TYPE_BUY)
        symbol_info = SimpleNamespace(
            name="EURUSD",
            visible=True,
            digits=5,
            point=0.00001,
            spread=12,
            trade_stops_level=0,
            trade_freeze_level=0,
            volume_min=0.01,
            volume_max=100.0,
            volume_step=0.01,
        )
        tick = SimpleNamespace(time=0, bid=1.1000, ask=1.1002, last=1.1001, time_msc=0)
        send_result = SimpleNamespace(retcode=10009, order=5002, deal=9002, volume=0.2, price=1.1050)
        close_deal = SimpleNamespace(
            ticket=9002,
            order=5002,
            position_id=7001,
            symbol="EURUSD",
            type=self.mt5_bridge.mt5.ORDER_TYPE_SELL,
            volume=0.2,
            price=1.1050,
            profit=25.5,
            swap=0.0,
            commission=-0.2,
            fee=0.0,
            comment="partial_close",
            entry=self.mt5_bridge.mt5.DEAL_ENTRY_OUT,
            reason=self.mt5_bridge.mt5.DEAL_REASON_CLIENT,
            time=0,
            time_msc=0,
        )

        with patch.object(self.mt5_bridge.mt5, "positions_get", return_value=[position], create=True), \
             patch.object(self.mt5_bridge, "build_market_order_request", return_value=({"position": 7001, "volume": 0.2}, symbol_info, tick, None)), \
             patch.object(self.mt5_bridge, "is_tick_stale", return_value=False), \
             patch.object(self.mt5_bridge.mt5, "order_send", return_value=send_result, create=True), \
             patch.object(self.mt5_bridge, "get_order_deals", return_value=[close_deal]):
            result = self.mt5_bridge.handle_partial_close_position({
                "positionId": "7001",
                "volume": 0.2,
            })

        self.assertTrue(result["success"])
        self.assertEqual(result["result"]["positionId"], "7001")
        self.assertEqual(result["result"]["orderId"], "5002")
        self.assertAlmostEqual(result["result"]["volume"], 0.2)
        self.assertEqual(result["result"]["closeDeal"]["id"], "9002")

    def test_handle_partial_close_position_rejects_invalid_volume(self):
        position = SimpleNamespace(symbol="EURUSD", volume=0.5, type=self.mt5_bridge.mt5.ORDER_TYPE_BUY)

        with patch.object(self.mt5_bridge.mt5, "positions_get", return_value=[position], create=True):
            zero_volume = self.mt5_bridge.handle_partial_close_position({
                "positionId": "7001",
                "volume": 0,
            })
            full_volume = self.mt5_bridge.handle_partial_close_position({
                "positionId": "7001",
                "volume": 0.5,
            })

        self.assertFalse(zero_volume["success"])
        self.assertIn("positive", zero_volume["error"])
        self.assertFalse(full_volume["success"])
        self.assertIn("less than open volume", full_volume["error"])

    def test_partial_close_handler_is_registered(self):
        self.assertIn("partialClosePosition", self.mt5_bridge.HANDLERS)

    def test_handle_get_candles_accepts_uppercase_mt5_timeframe_alias(self):
        symbol_info = SimpleNamespace(visible=True)
        requested = {}

        def fake_copy_rates_from_pos(symbol, tf, start_pos, limit):
            requested["symbol"] = symbol
            requested["tf"] = tf
            requested["start_pos"] = start_pos
            requested["limit"] = limit
            base_ts = int(datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp())
            return [(base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100)]

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "symbol_select", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", side_effect=fake_copy_rates_from_pos, create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "EURUSD",
                "timeframe": "M1",
                "limit": 1,
            })

        self.assertTrue(result["success"])
        self.assertEqual(requested["symbol"], "EURUSD")
        self.assertEqual(requested["tf"], self.mt5_bridge.mt5.TIMEFRAME_M1)
        self.assertEqual(requested["start_pos"], 0)
        self.assertEqual(requested["limit"], 1)
        self.assertEqual(result["result"][0]["time"], "2026-01-01T00:00:00+00:00")
        self.assertEqual(result["result"][0]["sourceEpoch"], 1767225600)
        self.assertEqual(result["result"][0]["sourceEpochUnit"], "seconds")

    def test_handle_get_candles_can_skip_the_forming_bar(self):
        symbol_info = SimpleNamespace(visible=True)
        requested = {}

        def fake_copy_rates_from_pos(symbol, tf, start_pos, limit):
            requested["start_pos"] = start_pos
            return []

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", side_effect=fake_copy_rates_from_pos, create=True), \
             patch.object(self.mt5_bridge.mt5, "last_error", return_value=(1, "Success"), create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "US30",
                "timeframe": "5m",
                "limit": 500,
                "startPosition": 1,
            })

        self.assertTrue(result["success"])
        self.assertEqual(requested["start_pos"], 1)

    def test_handle_get_candles_closed_only_excludes_the_forming_bar(self):
        symbol_info = SimpleNamespace(visible=True)
        base_ts = int(datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp())
        rows = [
            (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
            (base_ts + 300, 1.05, 1.15, 1.0, 1.1, 110, 12, 110),
            (base_ts + 600, 1.1, 1.2, 1.05, 1.15, 120, 12, 120),
        ]

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=rows, create=True), \
             patch.object(
                 self.mt5_bridge.mt5,
                 "copy_rates_from_pos",
                 side_effect=[[rows[1]], [rows[2]]],
                 create=True,
             ) as copy_rates_from_pos, \
             patch.object(self.mt5_bridge, "datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime(2026, 1, 1, 0, 12, 30, tzinfo=timezone.utc)
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "US30",
                "timeframe": "5m",
                "startTime": "2026-01-01T00:00:00Z",
                "endTime": "2026-01-01T00:15:00Z",
                "limit": 10,
                "closedOnly": True,
            })

        self.assertTrue(result["success"])
        self.assertEqual(len(result["result"]), 2)
        self.assertEqual(result["result"][-1]["time"], "2026-01-01T00:05:00+00:00")
        self.assertEqual(copy_rates_from_pos.call_args_list, [
            call("US30", self.mt5_bridge.mt5.TIMEFRAME_M5, 1, 1),
            call("US30", self.mt5_bridge.mt5.TIMEFRAME_M5, 0, 1),
        ])

    def test_handle_get_candles_closed_only_keeps_the_final_weekend_bar(self):
        for timeframe, minutes, hour, minute in [
            ("5m", 5, 23, 50), ("15m", 15, 23, 45),
        ]:
            with self.subTest(timeframe=timeframe):
                final_ts = int(datetime(2026, 10, 16, hour, minute, tzinfo=timezone.utc).timestamp())
                rows = [
                    (final_ts - minutes * 60, 51980, 51995, 51970, 51990, 100, 12, 100),
                    (final_ts, 51990, 52000, 51980, 51992, 110, 12, 110),
                ]
                with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=SimpleNamespace(visible=True), create=True), \
                     patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=rows, create=True), \
                     patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", side_effect=[[rows[0]], [rows[1]]], create=True), \
                     patch.object(self.mt5_bridge, "datetime", wraps=datetime) as clock:
                    clock.now.return_value = datetime(2026, 10, 17, 13, 7, tzinfo=timezone.utc)
                    result = self.mt5_bridge.handle_get_candles({
                        "symbol": "US30", "timeframe": timeframe, "limit": 10,
                        "startTime": "2026-10-16T23:00:00Z", "endTime": "2026-10-18T00:00:00Z",
                        "closedOnly": True,
                    })
                self.assertTrue(result["success"])
                self.assertEqual(len(result["result"]), 2)
                self.assertEqual(result["result"][-1]["sourceEpoch"], final_ts)
                self.assertEqual(result["result"][-1]["close"], 51992)

    def test_handle_get_candles_closed_only_keeps_position_one_if_latest_probe_fails(self):
        base_ts = int(datetime(2026, 10, 16, 23, 45, tzinfo=timezone.utc).timestamp())
        rows = [
            (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
            (base_ts + 300, 1.05, 1.15, 1.0, 1.1, 110, 12, 110),
        ]
        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=SimpleNamespace(visible=True), create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=rows, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", side_effect=[[rows[0]], None], create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "US30", "timeframe": "5m", "limit": 10,
                "startTime": "2026-10-16T23:00:00Z", "endTime": "2026-10-18T00:00:00Z",
                "closedOnly": True,
            })
        self.assertTrue(result["success"])
        self.assertEqual(len(result["result"]), 1)
        self.assertEqual(result["result"][0]["sourceEpoch"], base_ts)

    def test_handle_get_candles_closed_only_positional_read_still_starts_at_one(self):
        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=SimpleNamespace(visible=True), create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", return_value=[], create=True) as copy_rates:
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "US30", "timeframe": "5m", "limit": 20, "closedOnly": True,
            })
        self.assertTrue(result["success"])
        copy_rates.assert_called_once_with("US30", self.mt5_bridge.mt5.TIMEFRAME_M5, 1, 20)

    def test_handle_get_candles_backward_only_query_keeps_position_one_boundary(self):
        base_ts = int(datetime(2026, 10, 16, 23, 45, tzinfo=timezone.utc).timestamp())
        rows = [
            (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
            (base_ts + 300, 1.05, 1.15, 1.0, 1.1, 110, 12, 110),
        ]
        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=SimpleNamespace(visible=True), create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from", return_value=rows, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", return_value=[rows[0]], create=True) as copy_rates:
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "US30", "timeframe": "5m", "limit": 10,
                "startTime": "2026-10-18T00:00:00Z", "closedOnly": True,
            })
        self.assertTrue(result["success"])
        self.assertEqual(len(result["result"]), 1)
        copy_rates.assert_called_once_with("US30", self.mt5_bridge.mt5.TIMEFRAME_M5, 1, 1)

    def test_handle_get_candles_latest_bar_becomes_eligible_at_its_exact_close(self):
        base_ts = int(datetime(2026, 10, 16, 23, 45, tzinfo=timezone.utc).timestamp())
        rows = [
            (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
            (base_ts + 300, 1.05, 1.15, 1.0, 1.1, 110, 12, 110),
        ]
        for seconds, expected_count in [(599, 1), (600, 2)]:
            with self.subTest(seconds=seconds), \
                 patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=SimpleNamespace(visible=True), create=True), \
                 patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=rows, create=True), \
                 patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", side_effect=[[rows[0]], [rows[1]]], create=True), \
                 patch.object(self.mt5_bridge, "datetime", wraps=datetime) as clock:
                clock.now.return_value = datetime.fromtimestamp(base_ts + seconds, tz=timezone.utc)
                result = self.mt5_bridge.handle_get_candles({
                    "symbol": "US30", "timeframe": "5m", "limit": 10,
                    "startTime": "2026-10-16T23:00:00Z", "endTime": "2026-10-18T00:00:00Z",
                    "closedOnly": True,
                })
                self.assertTrue(result["success"])
                self.assertEqual(len(result["result"]), expected_count)

    def test_handle_get_candles_closed_only_fails_when_position_one_is_unavailable(self):
        symbol_info = SimpleNamespace(visible=True)
        base_ts = int(datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp())
        rows = [(base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100)]

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=rows, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from_pos", return_value=[], create=True), \
             patch.object(self.mt5_bridge.mt5, "last_error", return_value=(1, "Success"), create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "US30",
                "timeframe": "5m",
                "startTime": "2026-01-01T00:00:00Z",
                "endTime": "2026-01-01T00:10:00Z",
                "limit": 10,
                "closedOnly": True,
            })

        self.assertFalse(result["success"])
        self.assertIn("latest closed candle", result["error"])

    def test_exact_position_deal_lookup_ignores_caller_utc_window(self):
        deal = SimpleNamespace(
            ticket=9002,
            order=5002,
            position_id=7001,
            symbol="US30",
            type=self.mt5_bridge.mt5.ORDER_TYPE_SELL,
            volume=0.1,
            price=54075.6,
            profit=-4.7,
            swap=0.0,
            commission=-0.21,
            fee=0.0,
            comment="test",
            entry=self.mt5_bridge.mt5.DEAL_ENTRY_OUT,
            reason=self.mt5_bridge.mt5.DEAL_REASON_SL,
            time=int(datetime(2026, 8, 10, 18, 15, tzinfo=timezone.utc).timestamp()),
            time_msc=0,
        )

        with patch.object(self.mt5_bridge, "get_position_deals", return_value=[deal]):
            result = self.mt5_bridge.handle_get_deals({
                "positionId": "7001",
                "startTime": "2026-08-10T13:00:00Z",
                "endTime": "2026-08-10T16:00:00Z",
            })

        self.assertTrue(result["success"])
        self.assertEqual([row["id"] for row in result["result"]], ["9002"])

    def test_handle_get_candles_chunks_long_one_minute_ranges(self):
        symbol_info = SimpleNamespace(visible=True)
        chunk_windows = []

        def fake_copy_rates_range(symbol, tf, dt_from, dt_to):
            chunk_windows.append((dt_from, dt_to))
            base_ts = int(dt_from.astimezone(timezone.utc).timestamp())
            next_ts = min(base_ts + 60, int(dt_to.astimezone(timezone.utc).timestamp()))
            return [
                (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
                (next_ts, 1.05, 1.15, 1.0, 1.1, 110, 12, 110),
            ]

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "symbol_select", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", side_effect=fake_copy_rates_range, create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "EURUSD",
                "timeframe": "1m",
                "startTime": "2026-01-01T00:00:00Z",
                "endTime": "2026-04-20T00:00:00Z",
                "limit": 10,
            })

        self.assertTrue(result["success"])
        self.assertGreater(len(chunk_windows), 1)
        self.assertLessEqual(len(result["result"]), 10)
        self.assertGreater(len(result["result"]), 1)
        self.assertEqual(result["result"][-1]["tickVolume"], 110)

    def test_handle_get_candles_chunks_long_fifteen_minute_ranges(self):
        symbol_info = SimpleNamespace(visible=True)
        chunk_windows = []

        def fake_copy_rates_range(symbol, tf, dt_from, dt_to):
            chunk_windows.append((dt_from, dt_to))
            base_ts = int(dt_from.astimezone(timezone.utc).timestamp())
            next_ts = min(base_ts + 15 * 60, int(dt_to.astimezone(timezone.utc).timestamp()))
            return [
                (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
                (next_ts, 1.05, 1.15, 1.0, 1.1, 110, 12, 110),
            ]

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "symbol_select", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", side_effect=fake_copy_rates_range, create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "XAUUSD",
                "timeframe": "15m",
                "startTime": "2023-05-30T00:00:00Z",
                "endTime": "2026-05-30T00:00:00Z",
                "limit": 10,
            })

        self.assertTrue(result["success"])
        self.assertGreater(len(chunk_windows), 1)
        self.assertLessEqual(len(result["result"]), 10)
        self.assertGreater(len(result["result"]), 1)
        self.assertEqual(result["result"][-1]["tickVolume"], 110)

    def test_handle_get_candles_treats_empty_success_as_empty_history(self):
        symbol_info = SimpleNamespace(visible=True)

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "symbol_select", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=[], create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from", return_value=[], create=True), \
             patch.object(self.mt5_bridge.mt5, "last_error", return_value=(1, "Success"), create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "EURUSD",
                "timeframe": "1h",
                "startTime": "2026-01-01T00:00:00Z",
                "endTime": "2026-01-02T00:00:00Z",
                "limit": 100,
            })

        self.assertTrue(result["success"])
        self.assertEqual(result["result"], [])

    def test_handle_get_candles_falls_back_to_copy_rates_from_for_empty_range(self):
        symbol_info = SimpleNamespace(visible=True)
        base_ts = int(datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc).timestamp())
        outside_ts = int(datetime(2025, 12, 31, 23, 0, tzinfo=timezone.utc).timestamp())

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "symbol_select", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=[], create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from", return_value=[
                 (outside_ts, 0.9, 1.0, 0.8, 0.95, 80, 12, 80),
                 (base_ts, 1.0, 1.1, 0.9, 1.05, 100, 12, 100),
             ], create=True) as copy_rates_from:
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "NAS100",
                "timeframe": "5m",
                "startTime": "2026-01-01T00:00:00Z",
                "endTime": "2026-01-02T00:00:00Z",
                "limit": 100,
            })

        self.assertTrue(result["success"])
        copy_rates_from.assert_called_once()
        self.assertEqual(len(result["result"]), 1)
        self.assertEqual(result["result"][0]["time"], "2026-01-01T12:00:00+00:00")
        self.assertEqual(result["result"][0]["tickVolume"], 100)

    def test_handle_get_candles_treats_none_success_as_empty_history(self):
        symbol_info = SimpleNamespace(visible=True)

        with patch.object(self.mt5_bridge.mt5, "symbol_info", return_value=symbol_info, create=True), \
             patch.object(self.mt5_bridge.mt5, "symbol_select", return_value=True, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_range", return_value=None, create=True), \
             patch.object(self.mt5_bridge.mt5, "copy_rates_from", return_value=[], create=True), \
             patch.object(self.mt5_bridge.mt5, "last_error", return_value=(1, "Success"), create=True):
            result = self.mt5_bridge.handle_get_candles({
                "symbol": "EURUSD",
                "timeframe": "1h",
                "startTime": "2026-01-01T00:00:00Z",
                "endTime": "2026-01-02T00:00:00Z",
                "limit": 100,
            })

        self.assertTrue(result["success"])
        self.assertEqual(result["result"], [])


if __name__ == "__main__":
    unittest.main()
