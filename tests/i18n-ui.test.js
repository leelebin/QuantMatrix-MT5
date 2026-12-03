const i18nUi = require('../public/js/i18nUi');

describe('QuantMatrix i18n UI helper', () => {
  test('defaults to simplified Chinese language constants', () => {
    expect(i18nUi.DEFAULT_LANGUAGE).toBe('zh-CN');
    expect(i18nUi.FALLBACK_LANGUAGE).toBe('en-US');
    expect(i18nUi.STORAGE_KEY).toBe('quantmatrixLanguage');
  });

  test('translates common UI text while preserving English technical names', () => {
    expect(i18nUi.translateText('Dashboard', 'zh-CN')).toBe('仪表盘');
    expect(i18nUi.translateText('Strategy Scope', 'zh-CN')).toContain('Strategy Scope');
    expect(i18nUi.translateText('Paper-enabled SymbolCustoms', 'zh-CN')).toContain('SymbolCustom');
    expect(i18nUi.translateText('SymbolCustom', 'zh-CN')).toBe('SymbolCustom');
    expect(i18nUi.translateText('Backtest Queue', 'zh-CN')).toBe('回测队列');
    expect(i18nUi.translateText('Runtime Parity Audits', 'zh-CN')).toBe('运行时一致性审计');
  });

  test('renders Chinese status labels while retaining raw audit markers', () => {
    expect(i18nUi.translateStatus('invalid_data', 'zh-CN')).toBe('数据无效（invalid_data）');
    expect(i18nUi.translateStatus('queued', 'zh-CN', { includeCode: false })).toBe('排队中');
    expect(i18nUi.translateStatus('unregistered', 'zh-CN')).toBe('未注册（unregistered）');
    expect(i18nUi.translateStatus('invalid_data', 'en-US')).toBe('invalid_data');
    expect(i18nUi.translateStatus('unknown_status', 'zh-CN')).toBe('unknown_status');
  });

  test('technical term helper renders English label with escaped Chinese tooltip', () => {
    const html = i18nUi.technicalTerm('directionControl');

    expect(html).toContain('Direction Control');
    expect(html).toContain('data-tech-term="directionControl"');
    expect(html).toContain('data-tooltip="');
    expect(html).toContain('只审计');
    expect(html).not.toContain('<script>');
  });

  test('technical term helper escapes custom labels', () => {
    const html = i18nUi.technicalTerm('symbolCustom', '<img src=x onerror=alert(1)>');

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });

  test('unknown translations and technical terms fall back safely', () => {
    expect(i18nUi.translateText('UNKNOWN_COPY', 'zh-CN')).toBe('UNKNOWN_COPY');
    expect(i18nUi.getTechnicalTooltip('missingTerm', 'zh-CN')).toBe('');
    expect(i18nUi.technicalTerm('missingTerm', 'RawLabel')).toBe('RawLabel');
  });

  test('fallback language can convert known Chinese text back to English', () => {
    expect(i18nUi.translateText('仪表盘', 'en-US')).toBe('Dashboard');
    expect(i18nUi.translateText('Balance 余额', 'en-US')).toBe('Balance');
  });
});
