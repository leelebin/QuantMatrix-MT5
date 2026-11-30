(function initDirectionControlUi(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DirectionControlUi = factory();
  }
}(typeof self !== 'undefined' ? self : this, function createDirectionControlUi() {
  const DIRECTION_CONTROL_ACTIONS = Object.freeze({
    TIGHTEN_SL_OR_EXIT_ON_PULLBACK: 'TIGHTEN_SL_OR_EXIT_ON_PULLBACK',
  });

  const DEFAULT_WOULD_HAVE_ACTION = DIRECTION_CONTROL_ACTIONS.TIGHTEN_SL_OR_EXIT_ON_PULLBACK;

  const DEFAULT_DIRECTION_CONTROL_CONFIG = Object.freeze({
    schemaVersion: 1,
    enabled: false,
    mode: 'audit',
    minBarsAfterEntry: 2,
    cooldownBars: 3,
    firstTriggerOnly: true,
    triggerMode: 'score_or_critical',
    triggerScore: 2,
    requiredCategories: 2,
    checks: {
      adverseR: {
        enabled: true,
        category: 'loss_state',
        thresholdR: -0.6,
        score: 1,
        critical: false,
      },
      failedFollowThrough: {
        enabled: true,
        category: 'follow_through',
        minFavourableR: 0.25,
        currentRThreshold: -0.35,
        score: 1,
        critical: false,
      },
      opposingSignal: {
        enabled: true,
        category: 'opposing_signal',
        useClosedBarOnly: true,
        allowRepaintSignal: false,
        maxSignalAgeBars: 2,
        score: 1,
        critical: false,
      },
      structureBreak: {
        enabled: true,
        category: 'structure',
        type: 'entry_thesis_level',
        levels: ['zone_boundary', 'pinbar_extreme', 'entry_swing'],
        fallbackType: 'recent_swing',
        lookbackBars: 8,
        confirmByClose: true,
        bufferAtr: 0.1,
        score: 2,
        critical: true,
      },
      emaInvalidation: {
        enabled: false,
        category: 'trend_filter',
        period: 50,
        confirmByClose: true,
        score: 1,
        critical: false,
      },
      higherTrendFlip: {
        enabled: false,
        category: 'higher_trend',
        confirmByClose: true,
        score: 2,
        critical: false,
      },
    },
    wouldHaveAction: DEFAULT_WOULD_HAVE_ACTION,
    promotionCriteria: {
      minTriggeredTrades: 100,
      minOutOfSampleTriggeredTrades: 50,
      minNetHypotheticalImpactR: 5,
      maxRecoveredToTpRate: 0.25,
      minTriggeredThenHitSlRate: 0.55,
    },
  });

  const STRUCTURE_LEVELS = Object.freeze(['zone_boundary', 'pinbar_extreme', 'entry_swing']);

  const CHECK_LABELS = Object.freeze({
    adverseR: 'Adverse R',
    failedFollowThrough: 'Failed Follow Through',
    opposingSignal: 'Opposing Signal',
    structureBreak: 'Structure Break',
    emaInvalidation: 'EMA Invalidation',
    higherTrendFlip: 'Higher Trend Flip',
  });

  const SUMMARY_FIELDS = Object.freeze([
    ['totalTrades', 'Total Trades', 'number'],
    ['triggeredTrades', 'Triggered Trades', 'number'],
    ['triggerRate', 'Trigger Rate', 'rate'],
    ['avgRAtFirstTrigger', 'Avg R At First Trigger', 'r'],
    ['medianRAtFirstTrigger', 'Median R At First Trigger', 'r'],
    ['avgFinalRWhenTriggered', 'Avg Final R When Triggered', 'r'],
    ['avgFinalRWhenNotTriggered', 'Avg Final R When Not Triggered', 'r'],
    ['triggeredThenHitSL', 'Triggered Then Hit SL', 'number'],
    ['triggeredThenHitTP', 'Triggered Then Hit TP', 'number'],
    ['triggeredThenTimeExit', 'Triggered Then Time Exit', 'number'],
    ['triggeredThenRecoveredToPositive', 'Recovered To Positive', 'number'],
    ['triggeredThenReachedOriginalTP', 'Reached Original TP', 'number'],
    ['triggeredThenWorsenedToSL', 'Worsened To SL', 'number'],
    ['avgMfeAfterTrigger', 'Avg MFE After Trigger', 'r'],
    ['avgMaeAfterTrigger', 'Avg MAE After Trigger', 'r'],
    ['hypotheticalExitAtFirstTriggerImpactR', 'Exit At Trigger Impact', 'r'],
    ['hypotheticalSavedLossR', 'Hypothetical Saved Loss', 'r'],
    ['hypotheticalMissedProfitR', 'Hypothetical Missed Profit', 'r'],
    ['netHypotheticalImpactR', 'Net Hypothetical Impact', 'r'],
  ]);

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function cloneValue(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function finiteNumber(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }

  function nonNegativeInteger(value, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return fallback;
    return Math.floor(num);
  }

  function positiveInteger(value, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return fallback;
    return Math.floor(num);
  }

  function normalizeBoolean(value, fallback) {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return fallback;
  }

  function normalizeString(value, fallback) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  function normalizeAction(value) {
    const raw = normalizeString(value, DEFAULT_WOULD_HAVE_ACTION);
    return Object.values(DIRECTION_CONTROL_ACTIONS).includes(raw)
      ? raw
      : DEFAULT_WOULD_HAVE_ACTION;
  }

  function normalizeCheck(name, input, defaultCheck) {
    const source = isPlainObject(input) ? input : {};
    const normalized = { ...cloneValue(defaultCheck) };

    normalized.enabled = normalizeBoolean(source.enabled, normalized.enabled);
    normalized.category = normalizeString(source.category, normalized.category);
    normalized.score = finiteNumber(source.score, normalized.score);
    normalized.critical = normalizeBoolean(source.critical, normalized.critical);

    if (name === 'adverseR') {
      normalized.thresholdR = finiteNumber(source.thresholdR, normalized.thresholdR);
    }

    if (name === 'failedFollowThrough') {
      normalized.minFavourableR = finiteNumber(source.minFavourableR, normalized.minFavourableR);
      normalized.currentRThreshold = finiteNumber(source.currentRThreshold, normalized.currentRThreshold);
    }

    if (name === 'opposingSignal') {
      normalized.useClosedBarOnly = normalizeBoolean(source.useClosedBarOnly, normalized.useClosedBarOnly);
      normalized.allowRepaintSignal = normalizeBoolean(source.allowRepaintSignal, normalized.allowRepaintSignal);
      normalized.maxSignalAgeBars = nonNegativeInteger(source.maxSignalAgeBars, normalized.maxSignalAgeBars);
    }

    if (name === 'structureBreak') {
      normalized.type = normalizeString(source.type, normalized.type);
      normalized.fallbackType = normalizeString(source.fallbackType, normalized.fallbackType);
      normalized.lookbackBars = positiveInteger(source.lookbackBars, normalized.lookbackBars);
      normalized.confirmByClose = normalizeBoolean(source.confirmByClose, normalized.confirmByClose);
      normalized.bufferAtr = finiteNumber(source.bufferAtr, normalized.bufferAtr);
      normalized.levels = Array.isArray(source.levels) && source.levels.length > 0
        ? source.levels.map((level) => String(level)).filter(Boolean)
        : cloneValue(normalized.levels);
    }

    if (name === 'emaInvalidation') {
      normalized.period = positiveInteger(source.period, normalized.period);
      normalized.confirmByClose = normalizeBoolean(source.confirmByClose, normalized.confirmByClose);
    }

    if (name === 'higherTrendFlip') {
      normalized.confirmByClose = normalizeBoolean(source.confirmByClose, normalized.confirmByClose);
    }

    return normalized;
  }

  function normalizePromotionCriteria(input) {
    const defaults = DEFAULT_DIRECTION_CONTROL_CONFIG.promotionCriteria;
    const source = isPlainObject(input) ? input : {};
    return {
      minTriggeredTrades: nonNegativeInteger(source.minTriggeredTrades, defaults.minTriggeredTrades),
      minOutOfSampleTriggeredTrades: nonNegativeInteger(
        source.minOutOfSampleTriggeredTrades,
        defaults.minOutOfSampleTriggeredTrades
      ),
      minNetHypotheticalImpactR: finiteNumber(
        source.minNetHypotheticalImpactR,
        defaults.minNetHypotheticalImpactR
      ),
      maxRecoveredToTpRate: finiteNumber(source.maxRecoveredToTpRate, defaults.maxRecoveredToTpRate),
      minTriggeredThenHitSlRate: finiteNumber(
        source.minTriggeredThenHitSlRate,
        defaults.minTriggeredThenHitSlRate
      ),
    };
  }

  function normalizeDirectionControlConfig(input = null) {
    const defaults = cloneValue(DEFAULT_DIRECTION_CONTROL_CONFIG);
    if (!isPlainObject(input)) return defaults;

    const normalized = {
      ...defaults,
      schemaVersion: 1,
      enabled: normalizeBoolean(input.enabled, defaults.enabled),
      mode: 'audit',
      minBarsAfterEntry: nonNegativeInteger(input.minBarsAfterEntry, defaults.minBarsAfterEntry),
      cooldownBars: nonNegativeInteger(input.cooldownBars, defaults.cooldownBars),
      firstTriggerOnly: normalizeBoolean(input.firstTriggerOnly, defaults.firstTriggerOnly),
      triggerMode: normalizeString(input.triggerMode, defaults.triggerMode),
      triggerScore: finiteNumber(input.triggerScore, defaults.triggerScore),
      requiredCategories: nonNegativeInteger(input.requiredCategories, defaults.requiredCategories),
      wouldHaveAction: normalizeAction(input.wouldHaveAction),
      promotionCriteria: normalizePromotionCriteria(input.promotionCriteria),
      checks: {},
    };

    const checksInput = isPlainObject(input.checks) ? input.checks : {};
    Object.entries(defaults.checks).forEach(([name, defaultCheck]) => {
      normalized.checks[name] = normalizeCheck(name, checksInput[name], defaultCheck);
    });

    return normalized;
  }

  function fieldId(prefix, name) {
    return String(prefix || 'dc') + '_' + name;
  }

  function boolAttr(value) {
    return value ? ' checked' : '';
  }

  function numberValue(value) {
    return escapeHtml(value == null ? '' : value);
  }

  function labelHtml(label, termKey = '') {
    const attr = termKey ? ' data-tech-term="' + escapeHtml(termKey) + '"' : '';
    return '<label' + attr + '>' + escapeHtml(label) + '</label>';
  }

  function textInput(prefix, id, label, value, termKey = '') {
    return '<div class="form-group">' + labelHtml(label, termKey)
      + '<input id="' + escapeHtml(fieldId(prefix, id)) + '" value="' + escapeHtml(value == null ? '' : value) + '"></div>';
  }

  function numberInput(prefix, id, label, value, attrs = '', termKey = '') {
    return '<div class="form-group">' + labelHtml(label, termKey)
      + '<input type="number" step="any" ' + attrs + ' id="' + escapeHtml(fieldId(prefix, id)) + '" value="' + numberValue(value) + '"></div>';
  }

  function checkboxInput(prefix, id, label, checked) {
    return '<label class="direction-control-checkbox">'
      + '<input type="checkbox" id="' + escapeHtml(fieldId(prefix, id)) + '"' + boolAttr(checked) + '> '
      + escapeHtml(label)
      + '</label>';
  }

  function checkCommonFields(prefix, name, check) {
    return '<div class="form-row">'
      + '<div class="form-group">' + labelHtml('Enabled') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_enabled')) + '"' + boolAttr(check.enabled) + '><span class="slider"></span></label></div>'
      + textInput(prefix, name + '_category', 'Category', check.category)
      + numberInput(prefix, name + '_score', 'Score', check.score)
      + '<div class="form-group">' + labelHtml('Critical') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_critical')) + '"' + boolAttr(check.critical) + '><span class="slider"></span></label></div>'
      + '</div>';
  }

  function renderCheck(prefix, name, check) {
    const termMap = {
      adverseR: 'rMultiple',
      failedFollowThrough: 'rMultiple',
      opposingSignal: 'directionControl',
      structureBreak: 'directionControl',
      emaInvalidation: 'directionControl',
      higherTrendFlip: 'higherTf',
    };
    const summaryTerm = termMap[name] || '';
    let html = '<details class="direction-control-check" open><summary' + (summaryTerm ? ' data-tech-term="' + escapeHtml(summaryTerm) + '"' : '') + '>' + escapeHtml(CHECK_LABELS[name] || name) + '</summary>';
    html += checkCommonFields(prefix, name, check);

    if (name === 'adverseR') {
      html += '<div class="form-row">' + numberInput(prefix, name + '_thresholdR', 'Threshold R', check.thresholdR, '', 'rMultiple') + '</div>';
    }

    if (name === 'failedFollowThrough') {
      html += '<div class="form-row">'
        + numberInput(prefix, name + '_minFavourableR', 'Min Favourable R', check.minFavourableR, '', 'rMultiple')
        + numberInput(prefix, name + '_currentRThreshold', 'Current R Threshold', check.currentRThreshold, '', 'rMultiple')
        + '</div>';
    }

    if (name === 'opposingSignal') {
      html += '<div class="form-row">'
        + '<div class="form-group">' + labelHtml('Use Closed Bar Only') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_useClosedBarOnly')) + '"' + boolAttr(check.useClosedBarOnly) + '><span class="slider"></span></label></div>'
        + '<div class="form-group">' + labelHtml('Allow Repaint Signal') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_allowRepaintSignal')) + '"' + boolAttr(check.allowRepaintSignal) + '><span class="slider"></span></label></div>'
        + numberInput(prefix, name + '_maxSignalAgeBars', 'Max Signal Age Bars', check.maxSignalAgeBars, 'min="0"')
        + '</div>'
        + '<div class="readonly-note">Audit only. If repaint safety cannot be guaranteed, backend returns non-triggered for this check.</div>';
    }

    if (name === 'structureBreak') {
      html += '<div class="form-row">'
        + textInput(prefix, name + '_type', 'Type', check.type)
        + textInput(prefix, name + '_fallbackType', 'Fallback Type', check.fallbackType)
        + numberInput(prefix, name + '_lookbackBars', 'Lookback Bars', check.lookbackBars, 'min="1"')
        + numberInput(prefix, name + '_bufferAtr', 'Buffer ATR', check.bufferAtr, '', 'rMultiple')
        + '</div>'
        + '<div class="form-row">'
        + '<div class="form-group">' + labelHtml('Confirm By Close') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_confirmByClose')) + '"' + boolAttr(check.confirmByClose) + '><span class="slider"></span></label></div>'
        + '<div class="form-group">' + labelHtml('Entry Thesis Levels', 'directionControl') + '<div class="direction-control-levels">'
        + STRUCTURE_LEVELS.map((level) => checkboxInput(prefix, name + '_level_' + level, level, (check.levels || []).includes(level))).join('')
        + '</div></div>'
        + '</div>';
    }

    if (name === 'emaInvalidation') {
      html += '<div class="form-row">'
        + numberInput(prefix, name + '_period', 'EMA Period', check.period, 'min="1"')
        + '<div class="form-group">' + labelHtml('Confirm By Close') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_confirmByClose')) + '"' + boolAttr(check.confirmByClose) + '><span class="slider"></span></label></div>'
        + '</div>';
    }

    if (name === 'higherTrendFlip') {
      html += '<div class="form-row">'
        + '<div class="form-group">' + labelHtml('Confirm By Close') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, name + '_confirmByClose')) + '"' + boolAttr(check.confirmByClose) + '><span class="slider"></span></label></div>'
        + '</div>';
    }

    html += '</details>';
    return html;
  }

  function buildDirectionControlFormHtml(prefix = 'dc', config = null) {
    const normalized = normalizeDirectionControlConfig(config);
    const checks = normalized.checks || {};
    const promotion = normalized.promotionCriteria || {};
    const safePrefix = escapeHtml(prefix);

    let html = '<div class="direction-control-form" data-direction-control-prefix="' + safePrefix + '">';
    html += '<div class="readonly-note" data-tech-term="auditOnly">Audit only. This UI cannot close positions, partially close, or modify stop loss.</div>';
    html += '<div class="form-row">';
    html += '<div class="form-group">' + labelHtml('Enable Direction Control Audit', 'directionControl') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, 'enabled')) + '"' + boolAttr(normalized.enabled) + ' onchange="DirectionControlUi.syncDirectionControlForm(\'' + safePrefix + '\')"><span class="slider"></span></label></div>';
    html += '<div class="form-group">' + labelHtml('Mode', 'auditOnly') + '<input id="' + escapeHtml(fieldId(prefix, 'mode')) + '" value="audit" disabled></div>';
    html += '<div class="form-group">' + labelHtml('Schema Version') + '<input id="' + escapeHtml(fieldId(prefix, 'schemaVersion')) + '" value="1" disabled></div>';
    html += '</div>';
    html += '<div id="' + escapeHtml(fieldId(prefix, 'disabledHint')) + '" class="readonly-note">Disabled: no explicit config means backend will not evaluate or write audit events.</div>';
    html += '<div id="' + escapeHtml(fieldId(prefix, 'fields')) + '">';
    html += '<div class="section-subtitle" data-tech-term="directionControl">Trigger Rules</div>';
    html += '<div class="form-row">';
    html += numberInput(prefix, 'minBarsAfterEntry', 'Min Bars After Entry', normalized.minBarsAfterEntry, 'min="0"', 'timeframe');
    html += numberInput(prefix, 'cooldownBars', 'Cooldown Bars', normalized.cooldownBars, 'min="0"', 'timeframe');
    html += '<div class="form-group">' + labelHtml('First Trigger Only', 'directionControl') + '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="' + escapeHtml(fieldId(prefix, 'firstTriggerOnly')) + '"' + boolAttr(normalized.firstTriggerOnly) + '><span class="slider"></span></label></div>';
    html += '</div>';
    html += '<div class="form-row">';
    html += '<div class="form-group">' + labelHtml('Trigger Mode', 'directionControl') + '<select id="' + escapeHtml(fieldId(prefix, 'triggerMode')) + '"><option value="score_or_critical"' + (normalized.triggerMode === 'score_or_critical' ? ' selected' : '') + '>score_or_critical</option></select></div>';
    html += numberInput(prefix, 'triggerScore', 'Trigger Score', normalized.triggerScore);
    html += numberInput(prefix, 'requiredCategories', 'Required Categories', normalized.requiredCategories, 'min="0"');
    html += '<div class="form-group">' + labelHtml('Would Have Action', 'auditOnly') + '<select id="' + escapeHtml(fieldId(prefix, 'wouldHaveAction')) + '">'
      + '<option value="' + escapeHtml(DEFAULT_WOULD_HAVE_ACTION) + '"' + (normalized.wouldHaveAction === DEFAULT_WOULD_HAVE_ACTION ? ' selected' : '') + '>' + escapeHtml(DEFAULT_WOULD_HAVE_ACTION) + '</option>'
      + '</select></div>';
    html += '</div>';

    html += '<div class="section-subtitle" data-tech-term="directionControl">Checks</div>';
    Object.keys(DEFAULT_DIRECTION_CONTROL_CONFIG.checks).forEach((name) => {
      html += renderCheck(prefix, name, checks[name]);
    });

    html += '<div class="section-subtitle" data-tech-term="auditOnly">Promotion Criteria</div>';
    html += '<div class="form-row">';
    html += numberInput(prefix, 'promotion_minTriggeredTrades', 'Min Triggered Trades', promotion.minTriggeredTrades, 'min="0"');
    html += numberInput(prefix, 'promotion_minOutOfSampleTriggeredTrades', 'Min OOS Triggered Trades', promotion.minOutOfSampleTriggeredTrades, 'min="0"');
    html += numberInput(prefix, 'promotion_minNetHypotheticalImpactR', 'Min Net Hypothetical Impact R', promotion.minNetHypotheticalImpactR, '', 'rMultiple');
    html += '</div><div class="form-row">';
    html += numberInput(prefix, 'promotion_maxRecoveredToTpRate', 'Max Recovered To TP Rate', promotion.maxRecoveredToTpRate);
    html += numberInput(prefix, 'promotion_minTriggeredThenHitSlRate', 'Min Triggered Then Hit SL Rate', promotion.minTriggeredThenHitSlRate);
    html += '</div>';
    html += '</div></div>';
    return html;
  }

  function renderDirectionControlForm(container, options = {}) {
    if (!container) return;
    const prefix = options.prefix || 'dc';
    container.innerHTML = buildDirectionControlFormHtml(prefix, options.config || null);
    syncDirectionControlForm(prefix);
  }

  function getDocument() {
    return typeof document !== 'undefined' ? document : null;
  }

  function getInput(prefix, id) {
    const doc = getDocument();
    return doc ? doc.getElementById(fieldId(prefix, id)) : null;
  }

  function readCheckbox(prefix, id, fallback = false) {
    const input = getInput(prefix, id);
    return input ? input.checked === true : fallback;
  }

  function readNumber(prefix, id, fallback = 0) {
    const input = getInput(prefix, id);
    return input ? finiteNumber(input.value, fallback) : fallback;
  }

  function readInteger(prefix, id, fallback = 0, positive = false) {
    const input = getInput(prefix, id);
    return positive
      ? positiveInteger(input ? input.value : undefined, fallback)
      : nonNegativeInteger(input ? input.value : undefined, fallback);
  }

  function readString(prefix, id, fallback = '') {
    const input = getInput(prefix, id);
    return normalizeString(input ? input.value : undefined, fallback);
  }

  function readCheck(prefix, name, defaults) {
    const check = {
      enabled: readCheckbox(prefix, name + '_enabled', defaults.enabled),
      category: readString(prefix, name + '_category', defaults.category),
      score: readNumber(prefix, name + '_score', defaults.score),
      critical: readCheckbox(prefix, name + '_critical', defaults.critical),
    };

    if (name === 'adverseR') {
      check.thresholdR = readNumber(prefix, name + '_thresholdR', defaults.thresholdR);
    }

    if (name === 'failedFollowThrough') {
      check.minFavourableR = readNumber(prefix, name + '_minFavourableR', defaults.minFavourableR);
      check.currentRThreshold = readNumber(prefix, name + '_currentRThreshold', defaults.currentRThreshold);
    }

    if (name === 'opposingSignal') {
      check.useClosedBarOnly = readCheckbox(prefix, name + '_useClosedBarOnly', defaults.useClosedBarOnly);
      check.allowRepaintSignal = readCheckbox(prefix, name + '_allowRepaintSignal', defaults.allowRepaintSignal);
      check.maxSignalAgeBars = readInteger(prefix, name + '_maxSignalAgeBars', defaults.maxSignalAgeBars);
    }

    if (name === 'structureBreak') {
      check.type = readString(prefix, name + '_type', defaults.type);
      check.fallbackType = readString(prefix, name + '_fallbackType', defaults.fallbackType);
      check.lookbackBars = readInteger(prefix, name + '_lookbackBars', defaults.lookbackBars, true);
      check.confirmByClose = readCheckbox(prefix, name + '_confirmByClose', defaults.confirmByClose);
      check.bufferAtr = readNumber(prefix, name + '_bufferAtr', defaults.bufferAtr);
      check.levels = STRUCTURE_LEVELS.filter((level) => readCheckbox(
        prefix,
        name + '_level_' + level,
        (defaults.levels || []).includes(level)
      ));
      if (!check.levels.length) check.levels = cloneValue(defaults.levels);
    }

    if (name === 'emaInvalidation') {
      check.period = readInteger(prefix, name + '_period', defaults.period, true);
      check.confirmByClose = readCheckbox(prefix, name + '_confirmByClose', defaults.confirmByClose);
    }

    if (name === 'higherTrendFlip') {
      check.confirmByClose = readCheckbox(prefix, name + '_confirmByClose', defaults.confirmByClose);
    }

    return check;
  }

  function readDirectionControlForm(prefix = 'dc', options = {}) {
    const existingConfig = options.existingConfig;
    const defaults = DEFAULT_DIRECTION_CONTROL_CONFIG;
    const hasExisting = isPlainObject(existingConfig);
    const formExists = Boolean(getInput(prefix, 'enabled'));
    if (!formExists) {
      const config = normalizeDirectionControlConfig(existingConfig);
      return {
        config,
        shouldPersist: hasExisting || config.enabled === true,
      };
    }

    const raw = {
      schemaVersion: 1,
      enabled: readCheckbox(prefix, 'enabled', defaults.enabled),
      mode: 'audit',
      minBarsAfterEntry: readInteger(prefix, 'minBarsAfterEntry', defaults.minBarsAfterEntry),
      cooldownBars: readInteger(prefix, 'cooldownBars', defaults.cooldownBars),
      firstTriggerOnly: readCheckbox(prefix, 'firstTriggerOnly', defaults.firstTriggerOnly),
      triggerMode: readString(prefix, 'triggerMode', defaults.triggerMode),
      triggerScore: readNumber(prefix, 'triggerScore', defaults.triggerScore),
      requiredCategories: readInteger(prefix, 'requiredCategories', defaults.requiredCategories),
      wouldHaveAction: readString(prefix, 'wouldHaveAction', defaults.wouldHaveAction),
      checks: {},
      promotionCriteria: {
        minTriggeredTrades: readInteger(prefix, 'promotion_minTriggeredTrades', defaults.promotionCriteria.minTriggeredTrades),
        minOutOfSampleTriggeredTrades: readInteger(prefix, 'promotion_minOutOfSampleTriggeredTrades', defaults.promotionCriteria.minOutOfSampleTriggeredTrades),
        minNetHypotheticalImpactR: readNumber(prefix, 'promotion_minNetHypotheticalImpactR', defaults.promotionCriteria.minNetHypotheticalImpactR),
        maxRecoveredToTpRate: readNumber(prefix, 'promotion_maxRecoveredToTpRate', defaults.promotionCriteria.maxRecoveredToTpRate),
        minTriggeredThenHitSlRate: readNumber(prefix, 'promotion_minTriggeredThenHitSlRate', defaults.promotionCriteria.minTriggeredThenHitSlRate),
      },
    };

    Object.entries(defaults.checks).forEach(([name, defaultCheck]) => {
      raw.checks[name] = readCheck(prefix, name, defaultCheck);
    });

    const config = normalizeDirectionControlConfig(raw);
    return {
      config,
      shouldPersist: config.enabled === true || hasExisting,
    };
  }

  function syncDirectionControlForm(prefix = 'dc') {
    const doc = getDocument();
    if (!doc) return;
    const enabled = readCheckbox(prefix, 'enabled', false);
    const fields = doc.getElementById(fieldId(prefix, 'fields'));
    const hint = doc.getElementById(fieldId(prefix, 'disabledHint'));
    if (fields) {
      fields.style.opacity = enabled ? '1' : '0.55';
      fields.querySelectorAll('input, select, textarea').forEach((input) => {
        input.disabled = !enabled;
      });
    }
    if (hint) hint.style.display = enabled ? 'none' : '';
  }

  function normalizeFormState(formState, existingConfig = null) {
    const source = isPlainObject(formState) && isPlainObject(formState.config)
      ? formState
      : {
        config: normalizeDirectionControlConfig(formState),
        shouldPersist: normalizeDirectionControlConfig(formState).enabled === true || isPlainObject(existingConfig),
      };
    return {
      config: normalizeDirectionControlConfig(source.config),
      shouldPersist: source.shouldPersist === true,
    };
  }

  function mergeTradeManagementDirectionControl(existingTradeManagement, formState, existingConfig = null) {
    const base = isPlainObject(existingTradeManagement) ? cloneValue(existingTradeManagement) : {};
    const state = normalizeFormState(formState, existingConfig || base.directionControl);
    if (state.shouldPersist) {
      base.directionControl = state.config;
    } else {
      delete base.directionControl;
    }
    return base;
  }

  function mergeExitConfigDirectionControl(existingExitConfig, formState, existingConfig = null) {
    const base = isPlainObject(existingExitConfig) ? cloneValue(existingExitConfig) : {};
    const state = normalizeFormState(formState, existingConfig || base.directionControl);
    if (state.shouldPersist) {
      base.directionControl = state.config;
    } else {
      delete base.directionControl;
    }
    return base;
  }

  function formatNumber(value, digits = 2) {
    const num = Number(value);
    if (!Number.isFinite(num)) return '--';
    return num.toFixed(digits);
  }

  function formatRate(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return '--';
    return (num * 100).toFixed(1) + '%';
  }

  function formatSummaryValue(value, type) {
    if (value === undefined || value === null || value === '') return '--';
    if (type === 'rate') return formatRate(value);
    if (type === 'r') return formatNumber(value, 2) + 'R';
    if (type === 'number') {
      const num = Number(value);
      return Number.isFinite(num) ? String(num) : String(value);
    }
    return String(value);
  }

  function hasDirectionControlSummary(summary) {
    if (!isPlainObject(summary)) return false;
    if (Object.prototype.hasOwnProperty.call(summary, 'triggeredTrades')) return true;
    return SUMMARY_FIELDS.some(([key]) => Object.prototype.hasOwnProperty.call(summary, key));
  }

  function findDirectionControlSummary(result = {}) {
    const source = result || {};
    const candidates = [
      source.summary && source.summary.directionControl,
      source.summary && source.summary.directionControlSummary,
      source.directionControlSummary,
      source.sharedSummary && source.sharedSummary.directionControl,
      source.sharedSummary && source.sharedSummary.directionControlSummary,
      source.portfolioSummary && source.portfolioSummary.directionControl,
      source.portfolioSummary && source.portfolioSummary.directionControlSummary,
      source.symbolCustomSummary && source.symbolCustomSummary.directionControl,
      source.batchSummary && source.batchSummary.directionControl,
      source.portfolioResult && source.portfolioResult.summary && source.portfolioResult.summary.directionControl,
      source.portfolioResult && source.portfolioResult.directionControlSummary,
      source.result && source.result.summary && source.result.summary.directionControl,
      source.result && source.result.directionControlSummary,
    ];
    return candidates.find(hasDirectionControlSummary) || null;
  }

  function renderDirectionControlSummaryHtml(result = {}, options = {}) {
    const summary = findDirectionControlSummary(result);
    if (!summary) return '';

    let html = '<div class="direction-control-summary">';
    html += '<div class="direction-control-summary-head">';
    html += '<strong>' + escapeHtml(options.title || 'Direction Control Audit') + '</strong>';
    html += '<span class="tag tag-blue">AUDIT ONLY</span>';
    html += '</div>';
    html += '<div class="readonly-note">Hypothetical impact is analytical metadata only. It does not change exits, P/L, balance, or equity.</div>';
    html += '<table class="symbol-custom-table direction-control-summary-table"><tr><th>Metric</th><th>Value</th></tr>';
    SUMMARY_FIELDS.forEach(([key, label, type]) => {
      const value = summary[key];
      if (value === undefined && key !== 'triggeredTrades') return;
      const tone = key === 'netHypotheticalImpactR'
        ? (Number(value) > 0 ? ' style="color:var(--green)"' : (Number(value) < 0 ? ' style="color:var(--red)"' : ''))
        : '';
      html += '<tr><td>' + escapeHtml(label) + '</td><td' + tone + '>' + escapeHtml(formatSummaryValue(value, type)) + '</td></tr>';
    });
    html += '</table></div>';
    return html;
  }

  function getDirectionControlEvents(source = {}) {
    const direct = Array.isArray(source.directionControlEvents) ? source.directionControlEvents : [];
    const management = Array.isArray(source.managementEvents) ? source.managementEvents : [];
    const audit = Array.isArray(source.auditEvents) ? source.auditEvents : [];
    const events = [...direct, ...management, ...audit]
      .filter((event) => event && event.type === 'POST_ENTRY_DIRECTION_CONTROL' && event.triggered !== false);
    const seen = new Set();
    return events.filter((event, index) => {
      const key = event.eventKey || event.eventId || index;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function collectDirectionControlEvents(result = {}) {
    const own = getDirectionControlEvents(result);
    const trades = Array.isArray(result.trades) ? result.trades : [];
    return own.concat(trades.flatMap((trade) => getDirectionControlEvents(trade)));
  }

  function formatReasons(event = {}) {
    if (Array.isArray(event.reasons)) return event.reasons.join(', ');
    return event.reason || event.message || '';
  }

  function renderDirectionControlEventBadgesHtml(source = {}) {
    const events = getDirectionControlEvents(source);
    if (!events.length) return '<span style="color:var(--text2)">--</span>';
    const first = events[0] || {};
    const label = events.length + ' audit trigger' + (events.length === 1 ? '' : 's');
    const reasons = formatReasons(first);
    return '<span class="tag tag-blue" title="' + escapeHtml(reasons || first.eventKey || label) + '">'
      + escapeHtml(label)
      + '</span>';
  }

  function renderDirectionControlEventsHtml(source = {}, options = {}) {
    const events = options.flattenResult === true
      ? collectDirectionControlEvents(source)
      : getDirectionControlEvents(source);
    if (!events.length) return '';

    const limit = Number.isFinite(Number(options.limit)) ? Number(options.limit) : 20;
    let html = '<div class="direction-control-events"><div class="section-subtitle">Direction Control Events</div>';
    html += '<table class="symbol-custom-table"><tr><th>Time</th><th>Action</th><th>Score</th><th>R</th><th>Reasons</th><th>Would Have Action</th></tr>';
    events.slice(0, limit).forEach((event) => {
      html += '<tr>';
      html += '<td>' + escapeHtml(event.candleTime || event.serverTime || '--') + '</td>';
      html += '<td><span class="tag tag-blue">' + escapeHtml(event.action || 'AUDIT_ONLY') + '</span></td>';
      html += '<td>' + escapeHtml(formatSummaryValue(event.score, 'number')) + ' / ' + escapeHtml(formatSummaryValue(event.triggerScore, 'number')) + '</td>';
      html += '<td>' + escapeHtml(formatSummaryValue(event.unrealizedR, 'r')) + '</td>';
      html += '<td>' + escapeHtml(formatReasons(event) || '--') + '</td>';
      html += '<td>' + escapeHtml(event.wouldHaveAction || '--') + '</td>';
      html += '</tr>';
    });
    html += '</table>';
    if (events.length > limit) {
      html += '<div class="batch-table-note">Showing ' + escapeHtml(limit) + ' of ' + escapeHtml(events.length) + ' Direction Control audit events.</div>';
    }
    html += '</div>';
    return html;
  }

  return {
    DIRECTION_CONTROL_ACTIONS,
    DEFAULT_DIRECTION_CONTROL_CONFIG,
    DEFAULT_WOULD_HAVE_ACTION,
    STRUCTURE_LEVELS,
    escapeHtml,
    normalizeDirectionControlConfig,
    buildDirectionControlFormHtml,
    renderDirectionControlForm,
    readDirectionControlForm,
    syncDirectionControlForm,
    mergeTradeManagementDirectionControl,
    mergeExitConfigDirectionControl,
    findDirectionControlSummary,
    renderDirectionControlSummaryHtml,
    getDirectionControlEvents,
    collectDirectionControlEvents,
    renderDirectionControlEventBadgesHtml,
    renderDirectionControlEventsHtml,
  };
}));
