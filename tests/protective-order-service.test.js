const protectiveOrderService = require('../src/services/protectiveOrderService');

describe('protectiveOrderService', () => {
  test.each([
    [{ side: 'BUY', entryPrice: 100, sl: 95, tp: 106 }, true],
    [{ side: 'SELL', entryPrice: 100, sl: 105, tp: 94 }, true],
    [{ side: 'BUY', entryPrice: 100, sl: 101, tp: 106 }, false],
    [{ side: 'SELL', entryPrice: 100, sl: 99, tp: 94 }, false],
  ])('validates directional protective geometry %#', (input, expected) => {
    expect(protectiveOrderService.validateProtectiveGeometry(input).valid).toBe(expected);
  });

  test('emergency closes an identified filled position', async () => {
    const brokerService = {
      closePosition: jest.fn(async () => ({ retcode: 10009 })),
    };

    const receipt = await protectiveOrderService.emergencyCloseFilledOrder({
      brokerService,
      orderResult: { positionId: 778899 },
      reasonCode: protectiveOrderService.STALE_PROTECTIVE_LEVELS,
    });

    expect(brokerService.closePosition).toHaveBeenCalledWith(778899);
    expect(receipt).toEqual(expect.objectContaining({
      attempted: true,
      succeeded: true,
      positionId: 778899,
    }));
  });

  test('never treats an order ticket as a position ticket', async () => {
    const brokerService = {
      closePosition: jest.fn(),
    };

    const receipt = await protectiveOrderService.emergencyCloseFilledOrder({
      brokerService,
      orderResult: { orderId: 778899, positionId: null, entryDeal: null },
      reasonCode: protectiveOrderService.POST_FILL_PROTECTION_FAILED,
    });

    expect(receipt).toEqual(expect.objectContaining({
      attempted: false,
      succeeded: false,
      positionId: null,
    }));
    expect(brokerService.closePosition).not.toHaveBeenCalled();
  });
});
