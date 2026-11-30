const SYMBOL_CUSTOM_BACKTEST_CANCELLED = 'SYMBOL_CUSTOM_BACKTEST_CANCELLED';

class SymbolCustomBacktestCancelledError extends Error {
  constructor(message = 'SymbolCustom backtest cancelled', details = {}) {
    super(message);
    this.name = 'SymbolCustomBacktestCancelledError';
    this.code = SYMBOL_CUSTOM_BACKTEST_CANCELLED;
    this.reasonCode = SYMBOL_CUSTOM_BACKTEST_CANCELLED;
    this.cancelled = true;
    this.stage = details.stage || null;
  }
}

function getAbortReason(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.message) return reason.message;
  if (typeof reason === 'string' && reason.trim()) return reason.trim();
  return 'SymbolCustom backtest cancelled';
}

function throwIfSymbolCustomBacktestCancelled(options = {}, stage = null) {
  const signal = options?.abortSignal;
  if (!signal?.aborted) return;
  throw new SymbolCustomBacktestCancelledError(getAbortReason(signal), { stage });
}

function isSymbolCustomBacktestCancelled(error) {
  return Boolean(
    error
    && (
      error.cancelled === true
      || error.code === SYMBOL_CUSTOM_BACKTEST_CANCELLED
      || error.reasonCode === SYMBOL_CUSTOM_BACKTEST_CANCELLED
      || error.name === 'AbortError'
    )
  );
}

module.exports = {
  SYMBOL_CUSTOM_BACKTEST_CANCELLED,
  SymbolCustomBacktestCancelledError,
  throwIfSymbolCustomBacktestCancelled,
  isSymbolCustomBacktestCancelled,
};
