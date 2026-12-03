import importlib
import sys
import types
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch


def deal(ticket, order, position_id, time=1796057912):
    return SimpleNamespace(ticket=ticket, order=order, position_id=position_id, time=time,
                           time_msc=time * 1000, symbol="XAGUSD", entry=0)


class GetOrderDealsTests(unittest.TestCase):
    """history_deals_get(ticket=<order>) is rejected by MT5 build 5.0.6231."""

    @classmethod
    def setUpClass(cls):
        class Mt5Stub(types.SimpleNamespace):
            def __getattr__(self, name):
                if name.isupper():  # module constants such as TIMEFRAME_M1
                    return abs(hash(name)) % 100000
                raise AttributeError(name)

        cls.mt5_stub = Mt5Stub(DEAL_ENTRY_IN=0, DEAL_ENTRY_OUT=1)
        cls.mt5_patch = patch.dict(sys.modules, {"MetaTrader5": cls.mt5_stub})
        cls.mt5_patch.start()
        sys.modules.pop("mt5_bridge", None)
        cls.bridge = importlib.import_module("mt5_bridge")

    @classmethod
    def tearDownClass(cls):
        cls.mt5_patch.stop()
        sys.modules.pop("mt5_bridge", None)

    def test_resolves_order_through_its_position_and_never_passes_order_as_deal_ticket(self):
        order = SimpleNamespace(ticket=123107176, position_id=123107176, time_setup=1796057912)
        history_deals = Mock(return_value=(deal(117713796, 123107176, 123107176),
                                           deal(117800000, 123200000, 123107176, time=1796060000)))
        with patch.object(self.bridge.mt5, "history_orders_get", Mock(return_value=(order,)), create=True), \
             patch.object(self.bridge.mt5, "history_deals_get", history_deals, create=True):
            rows = self.bridge.get_order_deals("123107176")
        history_deals.assert_called_once_with(position=123107176)
        self.assertEqual([row.ticket for row in rows], [117713796])

    def test_order_without_position_falls_back_to_a_filtered_time_range(self):
        order = SimpleNamespace(ticket=8001, position_id=0, time_setup=1796057912)
        history_deals = Mock(return_value=(deal(9001, 8001, 7001), deal(9002, 8002, 7002)))
        with patch.object(self.bridge.mt5, "history_orders_get", Mock(return_value=(order,)), create=True), \
             patch.object(self.bridge.mt5, "history_deals_get", history_deals, create=True):
            rows = self.bridge.get_order_deals(8001)
        args, kwargs = history_deals.call_args
        self.assertEqual(len(args), 2)
        self.assertNotIn("ticket", kwargs)
        self.assertEqual([row.ticket for row in rows], [9001])

    def test_failed_deal_query_is_still_unavailable_not_empty(self):
        with patch.object(self.bridge.mt5, "history_orders_get", Mock(return_value=None), create=True), \
             patch.object(self.bridge.mt5, "history_deals_get", Mock(return_value=None), create=True):
            with self.assertRaises(self.bridge.DealHistoryUnavailable):
                self.bridge.get_order_deals(8001)


if __name__ == "__main__":
    unittest.main()
