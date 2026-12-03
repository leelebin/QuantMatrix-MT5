const fs = require('fs');
const path = require('path');

describe('backtest SymbolCustom action tooltips', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

  test('all SymbolCustom backtest action buttons have delayed hover tooltips', () => {
    [
      'btSymbolCustomEditBtn',
      'btSymbolCustomSyncBtn',
      'btSymbolCustomPresetComparisonPanelBtn',
      'btSymbolCustomCandidateValidationPanelBtn',
    ].forEach((buttonId) => {
      expect(new RegExp(
        '<span class="long-tooltip-wrap"[^>]*data-long-tooltip="[^"]+"[^>]*>\\s*<button[^>]+id="' + buttonId + '"'
      ).test(html)).toBe(true);
    });
  });

  test('candidate validation tooltip updates with preset comparison state', () => {
    expect(html).toContain('BACKTEST_SYMBOL_CUSTOM_ACTION_TOOLTIPS');
    expect(html).toContain('updateBacktestSymbolCustomCandidateTooltip(hasBestPreset)');
    expect(html).toContain('updateBacktestSymbolCustomCandidateTooltip(Boolean(comparison && comparison.bestPreset))');
  });
});
