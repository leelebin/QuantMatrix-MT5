const BaseSymbolCustom = require('../BaseSymbolCustom');
const { getTimeframeDurationMs } = require('../../utils/timeframe');

const US30_PROBABILITY_RANGE_SCALPER_V1 = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const US30_PROBABILITY_RANGE_SCALPER_V1_VERSION = 1;
const CANDIDATE_PRESET = 'us30_probability_range_scalper_v1';
const ENTRY_MODE_PROBABILITY_MODELS = 'probability_models';
const ENTRY_MODE_TARGET_BUCKET_RULES = 'target_bucket_rules';

const DEFAULT_TARGET_BUCKET_RULES = Object.freeze(`
2|20|SELL|active|v1:2|m6<-1.5
3|16|BUY|hot|v-2:-1|m6flat
4|19|SELL|hot|v1:2|m6flat
1|17|BUY|hot|v-1:-.4|m6strong
1|20|BUY|active|v.4:1|m6dn
4|16|BUY|normal|v-1:-.4|m6<-1.5
3|15|BUY|active|vNear|m6strong
5|14|BUY|normal|v.4:1|m6flat
5|19|SELL|normal|v<-2|m6up
1|15|BUY|active|v<-2|m6dn
2|14|SELL|normal|v.4:1|m6flat
2|19|BUY|normal|v>2|m6dn
3|14|SELL|normal|vNear|m6dn
4|14|BUY|normal|v.4:1|m6dn
4|19|BUY|normal|v>2|m6<-1.5
5|15|BUY|normal|v<-2|m6dn
5|19|BUY|normal|v.4:1|m6x
2|16|BUY|active|v1:2|m6dn
3|15|BUY|hot|vNear|m6flat
3|15|BUY|hot|vNear|m6up
3|16|BUY|active|v-1:-.4|m6<-1.5
4|16|SELL|hot|v>2|m6dn
1|19|BUY|active|v>2|m6<-1.5
3|18|BUY|extreme|v<-2|m6<-1.5
5|18|SELL|extreme|v>2|m6x
5|18|SELL|hot|v1:2|m6<-1.5
5|19|SELL|hot|vNear|m6<-1.5
2|16|BUY|hot|vNear|m6x
2|20|BUY|active|vNear|m6x
3|19|SELL|active|v<-2|m6x
3|19|BUY|hot|v-1:-.4|m6strong
1|17|SELL|extreme|v.4:1|m6<-1.5
4|20|SELL|active|v.4:1|m6dn
5|20|BUY|active|vNear|m6<-1.5
2|17|SELL|extreme|v-2:-1|m6x
3|15|BUY|active|v1:2|m6flat
4|17|BUY|extreme|v-2:-1|m6dn
4|18|BUY|hot|v-1:-.4|m6x
2|20|BUY|normal|v-1:-.4|m6<-1.5
5|16|SELL|hot|v1:2|m6up
2|19|BUY|normal|vNear|m6dn
3|17|BUY|active|v>2|m6dn
4|18|BUY|active|v-1:-.4|m6x
4|19|BUY|normal|v-1:-.4|m6<-1.5
4|20|SELL|normal|v1:2|m6up
5|20|BUY|active|v-2:-1|m6flat
3|15|SELL|normal|v.4:1|m6dn
3|15|SELL|normal|vNear|m6flat
3|20|SELL|quiet|v>2|m6strong
4|17|SELL|active|vNear|m6strong
4|17|SELL|active|v-1:-.4|m6up
4|19|BUY|normal|v-2:-1|m6up
2|16|SELL|hot|v-2:-1|m6strong
3|19|SELL|active|v-2:-1|m6x
4|15|SELL|normal|v1:2|m6up
5|18|BUY|active|v1:2|m6dn
5|16|BUY|hot|v-2:-1|m6up
4|15|SELL|normal|vNear|m6flat
1|14|BUY|active|v-1:-.4|m6dn
3|20|SELL|hot|v-2:-1|m6dn
4|19|BUY|active|v1:2|m6<-1.5
4|19|SELL|normal|v<-2|m6strong
5|17|SELL|extreme|v-2:-1|m6dn
4|20|BUY|active|vNear|m6<-1.5
3|19|SELL|hot|v-1:-.4|m6dn
3|14|SELL|normal|v-1:-.4|m6<-1.5
3|16|BUY|normal|v<-2|m6flat
5|15|SELL|active|vNear|m6strong
1|17|SELL|active|vNear|m6dn
3|15|SELL|active|v-1:-.4|m6dn
3|17|BUY|active|v<-2|m6x
1|15|BUY|active|v>2|m6up
3|20|BUY|hot|v>2|m6x
4|18|SELL|active|v.4:1|m6<-1.5
5|16|SELL|active|v.4:1|m6x
5|17|SELL|active|v1:2|m6x
1|15|BUY|active|vNear|m6flat
1|15|BUY|normal|v-2:-1|m6flat
2|15|BUY|active|v-1:-.4|m6strong
3|15|BUY|active|v<-2|m6dn
3|15|SELL|active|v-2:-1|m6up
4|16|BUY|normal|v-1:-.4|m6up
1|15|BUY|normal|v-1:-.4|m6strong
2|13|BUY|quiet|vNear|m6strong
3|13|BUY|normal|v1:2|m6strong
3|18|SELL|normal|v>2|m6strong
5|19|BUY|normal|v.4:1|m6up
1|14|BUY|quiet|v1:2|m6x
1|17|BUY|active|v-1:-.4|m6flat
2|13|BUY|normal|v-1:-.4|m6dn
3|17|BUY|active|v-1:-.4|m6strong
4|20|BUY|normal|v.4:1|m6<-1.5
1|17|SELL|active|v<-2|m6dn
3|15|BUY|normal|v-2:-1|m6flat
2|15|SELL|normal|v.4:1|m6flat
3|14|SELL|active|v.4:1|m6flat
2|16|SELL|normal|v-1:-.4|m6strong
3|15|SELL|normal|v-2:-1|m6up
1|17|BUY|active|v-2:-1|m6<-1.5
1|19|BUY|normal|v<-2|m6flat
2|14|SELL|active|v-1:-.4|m6<-1.5
3|17|SELL|active|v-1:-.4|m6<-1.5
3|19|SELL|normal|v.4:1|m6up
3|19|SELL|normal|v1:2|m6strong
4|17|BUY|active|vNear|m6<-1.5
5|16|BUY|hot|v-1:-.4|m6x
4|17|SELL|active|v-2:-1|m6up
5|20|BUY|active|v-1:-.4|m6dn
5|20|BUY|normal|v.4:1|m6x
5|16|BUY|active|v-1:-.4|m6dn
3|19|BUY|hot|v>2|m6dn
2|17|SELL|active|v-2:-1|m6up
5|16|SELL|extreme|v>2|m6strong
4|20|SELL|normal|v.4:1|m6dn
3|19|SELL|normal|v>2|m6<-1.5
1|14|SELL|normal|v-1:-.4|m6up
2|17|SELL|active|v.4:1|m6dn
5|15|SELL|normal|vNear|m6x
1|16|BUY|active|vNear|m6x
1|19|BUY|normal|v.4:1|m6<-1.5
1|16|BUY|extreme|v1:2|m6strong
2|16|BUY|extreme|v.4:1|m6x
2|17|BUY|extreme|v1:2|m6strong
5|19|SELL|hot|v.4:1|m6x
4|14|SELL|active|v-2:-1|m6<-1.5
2|16|BUY|normal|v<-2|m6flat
1|14|SELL|quiet|vNear|m6flat
4|15|SELL|normal|v<-2|m6flat
5|16|BUY|normal|v.4:1|m6strong
5|17|SELL|extreme|v1:2|m6flat
2|16|SELL|extreme|v>2|m6x
2|17|BUY|extreme|v1:2|m6<-1.5
2|17|SELL|normal|v>2|m6flat
4|14|BUY|normal|v<-2|m6dn
3|15|SELL|hot|v-2:-1|m6x
4|19|BUY|normal|v-2:-1|m6flat
1|17|SELL|normal|v>2|m6x
1|17|SELL|normal|vNear|m6<-1.5
1|18|SELL|normal|v-2:-1|m6<-1.5
3|17|SELL|active|v.4:1|m6dn
3|20|BUY|normal|v<-2|m6x
3|15|SELL|normal|v1:2|m6dn
5|15|BUY|active|vNear|m6<-1.5
2|20|BUY|hot|v<-2|m6x
4|18|SELL|hot|v>2|m6<-1.5
3|19|BUY|normal|v<-2|m6x
5|17|BUY|extreme|v>2|m6strong
1|18|BUY|hot|v-1:-.4|m6strong
4|18|BUY|active|v.4:1|m6flat
5|18|SELL|active|v-2:-1|m6strong
2|19|BUY|normal|v.4:1|m6up
5|15|BUY|hot|v-2:-1|m6strong
3|15|SELL|normal|v-2:-1|m6<-1.5
3|18|SELL|active|v>2|m6<-1.5
5|19|BUY|normal|v1:2|m6up
5|20|SELL|normal|v-2:-1|m6x
5|20|BUY|normal|v-1:-.4|m6strong
3|20|SELL|normal|v-2:-1|m6up
2|17|BUY|active|vNear|m6<-1.5
3|17|BUY|extreme|v<-2|m6flat
3|20|SELL|active|v-2:-1|m6x
4|19|BUY|hot|v>2|m6x
4|19|SELL|normal|v>2|m6x
4|13|SELL|normal|v.4:1|m6strong
3|19|SELL|hot|v<-2|m6up
3|17|SELL|hot|v.4:1|m6dn
1|20|BUY|normal|vNear|m6up
3|14|SELL|normal|v>2|m6x
1|17|SELL|active|v1:2|m6strong
5|19|SELL|normal|v-1:-.4|m6dn
3|19|BUY|hot|v-2:-1|m6flat
3|19|BUY|hot|v>2|m6strong
4|20|SELL|normal|v<-2|m6strong
3|17|SELL|active|vNear|m6dn
4|15|BUY|hot|v>2|m6x
3|14|BUY|normal|v<-2|m6<-1.5
3|19|BUY|hot|v>2|m6up
4|19|BUY|active|v>2|m6<-1.5
1|18|SELL|active|v-1:-.4|m6up
5|15|SELL|normal|v1:2|m6strong
2|18|BUY|active|vNear|m6<-1.5
5|20|SELL|active|v>2|m6dn
3|16|BUY|active|v-2:-1|m6flat
4|20|SELL|normal|v-1:-.4|m6<-1.5
5|20|BUY|normal|v-2:-1|m6flat
2|15|BUY|active|vNear|m6strong
2|19|BUY|normal|v.4:1|m6<-1.5
3|20|BUY|normal|vNear|m6x
4|16|SELL|hot|v-1:-.4|m6flat
3|17|BUY|extreme|v<-2|m6dn
5|18|BUY|hot|v>2|m6<-1.5
3|14|BUY|active|v<-2|m6<-1.5
3|16|SELL|active|v.4:1|m6dn
1|13|BUY|normal|vNear|m6strong
5|15|SELL|active|v-2:-1|m6dn
5|20|BUY|normal|v-1:-.4|m6up
1|13|SELL|normal|v-1:-.4|m6dn
2|17|BUY|extreme|v<-2|m6flat
3|20|SELL|normal|v>2|m6<-1.5
1|17|SELL|hot|vNear|m6up
1|18|SELL|hot|v-1:-.4|m6<-1.5
2|16|SELL|hot|v-1:-.4|m6dn
2|18|SELL|hot|v1:2|m6flat
2|17|BUY|active|v.4:1|m6strong
4|17|SELL|active|v-1:-.4|m6flat
5|20|SELL|active|v1:2|m6<-1.5
5|15|BUY|extreme|v<-2|m6<-1.5
2|16|BUY|active|v-1:-.4|m6dn
1|16|BUY|active|v.4:1|m6up
5|17|SELL|active|v1:2|m6strong
5|20|BUY|normal|v.4:1|m6dn
1|17|SELL|active|v-1:-.4|m6<-1.5
3|20|BUY|normal|v<-2|m6<-1.5
5|18|SELL|active|v<-2|m6up
4|19|SELL|normal|v>2|m6up
3|18|SELL|active|v1:2|m6x
4|17|SELL|extreme|v1:2|m6x
3|18|BUY|active|v-1:-.4|m6up
1|20|BUY|normal|v-2:-1|m6x
5|17|SELL|active|v>2|m6x
1|20|BUY|active|vNear|m6up
4|13|SELL|normal|v.4:1|m6flat
4|16|SELL|active|v-1:-.4|m6<-1.5
4|16|BUY|normal|vNear|m6<-1.5
4|16|SELL|hot|vNear|m6flat
1|16|SELL|active|v-2:-1|m6strong
4|14|SELL|normal|vNear|m6strong
2|14|BUY|active|v>2|m6x
3|16|SELL|active|vNear|m6dn
3|18|SELL|hot|v-2:-1|m6<-1.5
1|16|BUY|hot|v1:2|m6up
4|18|SELL|hot|vNear|m6up
5|19|SELL|active|v1:2|m6<-1.5
3|15|BUY|active|v.4:1|m6x
2|16|SELL|hot|v-1:-.4|m6flat
4|16|SELL|hot|v-2:-1|m6flat
5|17|SELL|hot|v1:2|m6dn
3|20|SELL|normal|v-1:-.4|m6strong
4|19|SELL|normal|v1:2|m6x
5|19|BUY|active|v.4:1|m6flat
4|15|SELL|normal|vNear|m6dn
4|18|SELL|hot|vNear|m6x
1|18|BUY|active|v-2:-1|m6x
1|16|BUY|normal|v-1:-.4|m6<-1.5
2|13|SELL|normal|vNear|m6flat
2|13|BUY|normal|vNear|m6<-1.5
2|20|SELL|active|v.4:1|m6<-1.5
5|18|SELL|hot|v1:2|m6up
2|16|SELL|normal|v-1:-.4|m6dn
3|14|SELL|normal|v-1:-.4|m6flat
3|15|SELL|active|v-2:-1|m6dn
3|20|BUY|active|v1:2|m6dn
4|19|BUY|normal|v<-2|m6<-1.5
5|17|SELL|active|v.4:1|m6x
1|16|SELL|normal|v.4:1|m6up
3|13|SELL|normal|v1:2|m6x
1|15|BUY|normal|vNear|m6x
5|20|SELL|normal|v-2:-1|m6dn
3|20|SELL|normal|v-1:-.4|m6up
3|20|SELL|quiet|v>2|m6flat
3|19|SELL|normal|v>2|m6flat
2|18|BUY|active|vNear|m6dn
1|18|SELL|hot|v.4:1|m6up
2|20|SELL|normal|v-2:-1|m6x
4|19|SELL|active|v1:2|m6up
2|13|BUY|active|vNear|m6flat
2|16|SELL|hot|v-1:-.4|m6<-1.5
4|16|BUY|active|v-2:-1|m6up
2|15|BUY|normal|v.4:1|m6x
2|16|SELL|active|v-1:-.4|m6flat
1|18|SELL|normal|v>2|m6x
5|19|BUY|active|v-1:-.4|m6<-1.5
3|18|SELL|active|v.4:1|m6dn
2|20|BUY|normal|vNear|m6strong
2|18|BUY|active|v>2|m6<-1.5
5|18|BUY|hot|v>2|m6flat
2|20|SELL|active|v<-2|m6up
1|18|BUY|active|v.4:1|m6dn
4|20|SELL|active|v>2|m6strong
1|14|BUY|hot|vNear|m6up
2|17|BUY|active|v-2:-1|m6<-1.5
3|19|SELL|active|v>2|m6<-1.5
4|18|SELL|hot|v-2:-1|m6<-1.5
3|19|SELL|active|vNear|m6<-1.5
1|18|SELL|active|v-2:-1|m6flat
3|19|SELL|hot|v>2|m6x
5|20|BUY|normal|v.4:1|m6flat
4|19|SELL|active|v.4:1|m6flat
1|16|BUY|hot|v-2:-1|m6<-1.5
1|19|SELL|active|v.4:1|m6<-1.5
4|20|SELL|normal|v<-2|m6up
2|17|BUY|hot|v1:2|m6<-1.5
2|18|SELL|hot|v-1:-.4|m6dn
3|16|BUY|normal|v1:2|m6x
2|13|SELL|normal|v1:2|m6x
2|17|BUY|active|v1:2|m6x
5|19|BUY|normal|v.4:1|m6strong
1|18|BUY|hot|v-2:-1|m6x
2|16|BUY|hot|v>2|m6<-1.5
4|16|SELL|hot|v-2:-1|m6up
4|17|BUY|hot|v<-2|m6strong
4|17|SELL|active|v-2:-1|m6strong
4|19|BUY|normal|vNear|m6dn
3|15|SELL|normal|v-1:-.4|m6<-1.5
3|16|SELL|active|vNear|m6strong
4|19|SELL|normal|vNear|m6x
4|20|SELL|normal|v-1:-.4|m6up
1|17|BUY|extreme|v>2|m6x
2|15|SELL|active|v-2:-1|m6flat
3|18|BUY|active|v-2:-1|m6flat
5|16|SELL|hot|v1:2|m6dn
2|19|BUY|active|v1:2|m6<-1.5
3|20|SELL|normal|v.4:1|m6dn
4|16|SELL|hot|vNear|m6dn
5|16|BUY|hot|v-1:-.4|m6strong
3|16|SELL|active|v1:2|m6up
4|14|SELL|active|v-1:-.4|m6dn
4|17|BUY|hot|v.4:1|m6flat
1|14|BUY|normal|v.4:1|m6x
1|15|SELL|normal|v>2|m6flat
1|18|BUY|normal|v>2|m6flat
5|19|SELL|active|v-1:-.4|m6x
4|18|BUY|active|v<-2|m6x
4|19|SELL|normal|v1:2|m6flat
5|20|BUY|normal|v-2:-1|m6up
2|13|BUY|normal|v.4:1|m6x
2|16|SELL|normal|v.4:1|m6strong
3|20|BUY|active|vNear|m6dn
1|15|SELL|active|v1:2|m6strong
5|14|SELL|active|v-2:-1|m6<-1.5
5|17|BUY|hot|v<-2|m6x
5|19|BUY|normal|v<-2|m6flat
4|20|SELL|normal|vNear|m6<-1.5
1|13|BUY|normal|vNear|m6up
1|15|BUY|normal|v-1:-.4|m6flat
4|15|BUY|normal|v-1:-.4|m6up
5|15|BUY|normal|v-1:-.4|m6strong
5|15|BUY|normal|v-1:-.4|m6flat
2|19|SELL|hot|v>2|m6x
2|15|SELL|active|v-1:-.4|m6<-1.5
2|20|BUY|normal|v-1:-.4|m6x
4|20|SELL|hot|v<-2|m6x
4|14|BUY|active|v1:2|m6strong
3|19|BUY|normal|v-1:-.4|m6flat
3|19|SELL|normal|v>2|m6dn
2|18|BUY|active|v.4:1|m6<-1.5
4|17|BUY|hot|v>2|m6up
2|19|BUY|normal|vNear|m6flat
4|18|BUY|hot|vNear|m6flat
4|18|SELL|normal|v>2|m6flat
1|18|SELL|hot|v.4:1|m6dn
1|17|BUY|hot|v.4:1|m6dn
2|20|SELL|active|v<-2|m6strong
4|14|SELL|normal|v>2|m6x
4|20|BUY|active|v<-2|m6x
1|20|BUY|normal|vNear|m6dn
2|20|BUY|active|v-1:-.4|m6up
4|20|SELL|active|v>2|m6dn
3|17|SELL|hot|vNear|m6<-1.5
1|18|SELL|active|v-2:-1|m6up
`.trim().split(/\s+/));

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'logicId', label: 'Logic ID', type: 'string', defaultValue: US30_PROBABILITY_RANGE_SCALPER_V1 },
  { key: 'mode', label: 'Mode', type: 'string', defaultValue: 'SYMBOLCUSTOM' },
  { key: 'source', label: 'Source', type: 'string', defaultValue: 'symbolCustom' },
  { key: 'symbol', label: 'Symbol', type: 'string', defaultValue: 'US30' },
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: false },
  { key: 'setupTimeframe', label: 'Setup Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'entryTimeframe', label: 'Entry Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'higherTimeframe', label: 'Higher Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
  { key: 'entryMode', label: 'Entry Mode', type: 'string', defaultValue: ENTRY_MODE_TARGET_BUCKET_RULES },
  { key: 'rangeStartUtcHour', label: 'NY Opening Range Start UTC Hour', type: 'number', defaultValue: 13, min: 0, max: 23, step: 1 },
  { key: 'rangeStartUtcMinute', label: 'NY Opening Range Start UTC Minute', type: 'number', defaultValue: 30, min: 0, max: 59, step: 1 },
  { key: 'openingRangeMinutes', label: 'Opening Range Minutes', type: 'number', defaultValue: 15, min: 5, max: 60, step: 5 },
  { key: 'entrySessionRangesUtc', label: 'Entry Session Ranges UTC', type: 'json', defaultValue: [[13, 21]] },
  { key: 'targetBucketRules', label: 'Target Bucket Rules', type: 'json', defaultValue: DEFAULT_TARGET_BUCKET_RULES },
  { key: 'targetRewardRisk', label: 'Target Reward Risk', type: 'number', defaultValue: 1.25, min: 1.2, max: 1.5, step: 0.05 },
  { key: 'targetSlAtrMultiplier', label: 'Target SL ATR Multiplier', type: 'number', defaultValue: 1.2, min: 0.4, max: 3, step: 0.05 },
  { key: 'lookaheadMinutes', label: 'Probability Lookahead Minutes', type: 'number', defaultValue: 45, min: 15, max: 90, step: 5 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14, min: 5, max: 40, step: 1 },
  { key: 'longAtrPeriod', label: 'Long ATR Period', type: 'number', defaultValue: 80, min: 30, max: 240, step: 5 },
  { key: 'higherFastEmaPeriod', label: 'Higher Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'higherSlowEmaPeriod', label: 'Higher Slow EMA Period', type: 'number', defaultValue: 50, min: 20, max: 160, step: 1 },
  { key: 'minAtrToLongAtrRatio', label: 'Minimum ATR / Long ATR', type: 'number', defaultValue: 0.35, min: 0, max: 2, step: 0.05 },
  { key: 'maxAtrToLongAtrRatio', label: 'Maximum ATR / Long ATR', type: 'number', defaultValue: 2.4, min: 0.5, max: 6, step: 0.05 },
  { key: 'minAtrPoints', label: 'Minimum M5 ATR Points', type: 'number', defaultValue: 25, min: 1, max: 300, step: 1 },
  { key: 'maxAtrPoints', label: 'Maximum M5 ATR Points', type: 'number', defaultValue: 180, min: 10, max: 600, step: 5 },
  { key: 'breakoutBufferAtr', label: 'Breakout Buffer ATR', type: 'number', defaultValue: 0.12, min: 0, max: 1, step: 0.01 },
  { key: 'retestToleranceAtr', label: 'Retest Tolerance ATR', type: 'number', defaultValue: 0.18, min: 0, max: 1, step: 0.01 },
  { key: 'reclaimBufferAtr', label: 'Reclaim Buffer ATR', type: 'number', defaultValue: 0.03, min: 0, max: 0.5, step: 0.01 },
  { key: 'recentStructureLookbackBars', label: 'Recent Structure Lookback Bars', type: 'number', defaultValue: 12, min: 3, max: 60, step: 1 },
  { key: 'postRangeLookbackBars', label: 'Post Range Lookback Bars', type: 'number', defaultValue: 9, min: 2, max: 48, step: 1 },
  { key: 'minVwapDistanceAtr', label: 'Minimum VWAP Distance ATR', type: 'number', defaultValue: 0.45, min: 0, max: 3, step: 0.05 },
  { key: 'roundNumberStepPoints', label: 'Round Number Step Points', type: 'number', defaultValue: 100, min: 10, max: 1000, step: 10 },
  { key: 'roundNumberToleranceAtr', label: 'Round Number Tolerance ATR', type: 'number', defaultValue: 0.18, min: 0, max: 1, step: 0.01 },
  { key: 'minContinuationProbability', label: 'Min Continuation Probability', type: 'number', defaultValue: 0.61, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'minReversalProbability', label: 'Min Reversal Probability', type: 'number', defaultValue: 0.63, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'minProbabilityEdge', label: 'Min Side Probability Edge', type: 'number', defaultValue: 0.08, min: 0, max: 0.4, step: 0.01 },
  { key: 'minCostAdjustedProbability', label: 'Min Cost Adjusted Probability', type: 'number', defaultValue: 0.57, min: 0.5, max: 0.85, step: 0.01 },
  { key: 'costProbabilityBuffer', label: 'Cost Probability Buffer', type: 'number', defaultValue: 0.035, min: 0, max: 0.2, step: 0.005 },
  { key: 'tpAtrMultiplier', label: 'TP ATR Multiplier', type: 'number', defaultValue: 0.55, min: 0.2, max: 1.5, step: 0.05 },
  { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 0.6, min: 0.2, max: 1.8, step: 0.05 },
  { key: 'minTpPoints', label: 'Minimum TP Points', type: 'number', defaultValue: 35, min: 5, max: 300, step: 5 },
  { key: 'maxTpPoints', label: 'Maximum TP Points', type: 'number', defaultValue: 95, min: 10, max: 500, step: 5 },
  { key: 'minSlPoints', label: 'Minimum SL Points', type: 'number', defaultValue: 35, min: 5, max: 300, step: 5 },
  { key: 'maxSlPoints', label: 'Maximum SL Points', type: 'number', defaultValue: 100, min: 10, max: 500, step: 5 },
  { key: 'minDirectionalCloseRatio', label: 'Minimum Directional Close Ratio', type: 'number', defaultValue: 0.58, min: 0, max: 1, step: 0.01 },
  { key: 'minRejectionWickRatio', label: 'Minimum Rejection Wick Ratio', type: 'number', defaultValue: 0.32, min: 0, max: 1, step: 0.01 },
  { key: 'maxOppositeWickRatio', label: 'Maximum Opposite Wick Ratio', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.01 },
  { key: 'blockStrongTrendMeanReversion', label: 'Block Strong Trend Mean Reversion', type: 'boolean', defaultValue: true },
  { key: 'strongTrendSeparationAtr', label: 'Strong Trend EMA Separation ATR', type: 'number', defaultValue: 0.9, min: 0.1, max: 4, step: 0.05 },
  { key: 'spreadMaxPoints', label: 'Maximum Spread Points', type: 'number', defaultValue: 55, min: 1, max: 300, step: 1 },
  { key: 'spreadPointSize', label: 'Spread Point Size', type: 'number', defaultValue: 0.01, min: 0.00001, max: 1, step: 0.00001 },
  { key: 'spreadAtrMaxRatio', label: 'Maximum Spread / ATR', type: 'number', defaultValue: 0.14, min: 0.005, max: 0.5, step: 0.005 },
  { key: 'rejectIfSpreadUnavailable', label: 'Reject If Spread Unavailable', type: 'boolean', defaultValue: false },
  { key: 'maxBarsInTrade', label: 'Max Bars In Trade', type: 'number', defaultValue: 12, min: 2, max: 60, step: 1 },
  { key: 'maxMinutesInTrade', label: 'Max Minutes In Trade', type: 'number', defaultValue: 60, min: 10, max: 120, step: 5 },
  { key: 'signalBreakevenEnabled', label: 'Signal Breakeven Enabled', type: 'boolean', defaultValue: false },
  { key: 'signalTrailingEnabled', label: 'Signal Trailing Enabled', type: 'boolean', defaultValue: false },
  { key: 'breakevenAtTpProgress', label: 'Breakeven At TP Progress', type: 'number', defaultValue: 0.65, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'cooldownBarsAfterAnyExit', label: 'Cooldown Bars After Any Exit', type: 'number', defaultValue: 1, min: 0, max: 96, step: 1 },
  { key: 'cooldownBarsAfterSL', label: 'Cooldown Bars After SL', type: 'number', defaultValue: 0, min: 0, max: 160, step: 1 },
  { key: 'maxDailyTrades', label: 'Max Daily Trades', type: 'number', defaultValue: 20, min: 0, max: 40, step: 1 },
  { key: 'maxDailyLosses', label: 'Max Daily Losses', type: 'number', defaultValue: 0, min: 0, max: 10, step: 1 },
  { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 0, min: 0, max: 10, step: 1 },
  { key: 'blockNewsWindow', label: 'Block News Window', type: 'boolean', defaultValue: false },
  { key: 'enableProbabilityReversalExit', label: 'Enable Probability Reversal Exit', type: 'boolean', defaultValue: false },
  { key: 'exitProbabilityFloor', label: 'Open Trade Probability Floor', type: 'number', defaultValue: 0.5, min: 0.3, max: 0.8, step: 0.01 },
  { key: 'exitProbabilityEdge', label: 'Open Trade Opposite Edge', type: 'number', defaultValue: 0.13, min: 0.05, max: 0.4, step: 0.01 },
  { key: 'debugSignal', label: 'Debug Signal', type: 'boolean', defaultValue: true },
]);

// Backtests call analyze() once per bar with the same parameter object. Normalizing
// it (and re-serializing it for every NO_SIGNAL result) dominated simulation time, so
// both are cached per parameter object. Results are unchanged: callers still receive
// a fresh deep copy from cloneValue().
const normalizedParameterCache = new WeakMap();
const serializedValueCache = new WeakMap();
const cachedTargetRuleArrays = new WeakSet();

function cloneValue(value) {
  if (value === undefined) return undefined;
  if (value !== null && typeof value === 'object') {
    const serialized = serializedValueCache.get(value);
    if (serialized !== undefined) return JSON.parse(serialized);
  }
  return JSON.parse(JSON.stringify(value));
}

function isSameShallowSnapshot(source, snapshot) {
  const keys = Object.keys(source);
  if (keys.length !== snapshot.size) return false;
  for (const key of keys) {
    if (!snapshot.has(key) || snapshot.get(key) !== source[key]) return false;
  }
  return true;
}

function normalizeParametersCached(rawParameters) {
  if (!rawParameters || typeof rawParameters !== 'object') return normalizeParameters(rawParameters);
  const cached = normalizedParameterCache.get(rawParameters);
  // Guard against callers mutating the same parameter object between calls.
  if (cached && isSameShallowSnapshot(rawParameters, cached.snapshot)) return cached.normalized;
  const normalized = normalizeParameters(rawParameters);
  serializedValueCache.set(normalized, JSON.stringify(normalized));
  if (Array.isArray(normalized.targetBucketRules)) cachedTargetRuleArrays.add(normalized.targetBucketRules);
  normalizedParameterCache.set(rawParameters, {
    normalized,
    snapshot: new Map(Object.keys(rawParameters).map((key) => [key, rawParameters[key]])),
  });
  return normalized;
}

function toNumber(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function toInteger(value, fallback) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? number : fallback;
}

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return Number(value) === 1;
}

function normalizeTargetBucketRuleKey(value) {
  if (value == null) return null;
  const parts = String(value).trim().split('|').map((part) => part.trim());
  if (parts.length !== 6) return null;
  const [dow, hour, side, atrRegime, vwapBin, momentumBin] = parts;
  const day = Number(dow);
  const utcHour = Number(hour);
  if (!Number.isInteger(day) || day < 0 || day > 6) return null;
  if (!Number.isInteger(utcHour) || utcHour < 0 || utcHour > 23) return null;
  const normalizedSide = String(side || '').toUpperCase();
  if (normalizedSide !== 'BUY' && normalizedSide !== 'SELL') return null;
  return [
    String(day),
    String(utcHour),
    normalizedSide,
    String(atrRegime || '').trim(),
    String(vwapBin || '').trim(),
    String(momentumBin || '').trim(),
  ].join('|');
}

function normalizeTargetBucketRules(value) {
  const rawRules = Array.isArray(value)
    ? value
    : String(value || '')
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  const seen = new Set();
  const rules = [];
  for (const rawRule of rawRules) {
    const key = normalizeTargetBucketRuleKey(rawRule);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rules.push(key);
  }
  return rules.length ? rules : [...DEFAULT_TARGET_BUCKET_RULES];
}

function clamp(value, min = 0, max = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function round(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function buildDefaultParameters() {
  return DEFAULT_PARAMETER_SCHEMA.reduce((params, field) => {
    params[field.key] = cloneValue(field.defaultValue);
    return params;
  }, {});
}

function normalizeParameters(rawParameters = {}) {
  const merged = { ...buildDefaultParameters(), ...(rawParameters || {}) };
  const minTpPoints = Math.max(1, toNumber(merged.minTpPoints, 35));
  const maxTpPoints = Math.max(minTpPoints, toNumber(merged.maxTpPoints, 95));
  const minSlPoints = Math.max(1, toNumber(merged.minSlPoints, 35));
  const maxSlPoints = Math.max(minSlPoints, toNumber(merged.maxSlPoints, 100));
  const entryMode = String(merged.entryMode || ENTRY_MODE_TARGET_BUCKET_RULES).trim().toLowerCase();
  return {
    ...merged,
    enabled: toBoolean(merged.enabled, false),
    enableBuy: toBoolean(merged.enableBuy, true),
    enableSell: toBoolean(merged.enableSell, true),
    entryMode: entryMode === ENTRY_MODE_PROBABILITY_MODELS ? ENTRY_MODE_PROBABILITY_MODELS : ENTRY_MODE_TARGET_BUCKET_RULES,
    rangeStartUtcHour: Math.max(0, Math.min(23, toInteger(merged.rangeStartUtcHour, 13))),
    rangeStartUtcMinute: Math.max(0, Math.min(59, toInteger(merged.rangeStartUtcMinute, 30))),
    openingRangeMinutes: Math.max(5, toInteger(merged.openingRangeMinutes, 15)),
    lookaheadMinutes: Math.max(5, toInteger(merged.lookaheadMinutes, 45)),
    targetBucketRules: normalizeTargetBucketRules(merged.targetBucketRules),
    targetRewardRisk: clamp(toNumber(merged.targetRewardRisk, 1.25), 1.2, 1.5),
    targetSlAtrMultiplier: Math.max(0.01, toNumber(merged.targetSlAtrMultiplier, 1.2)),
    atrPeriod: Math.max(2, toInteger(merged.atrPeriod, 14)),
    longAtrPeriod: Math.max(3, toInteger(merged.longAtrPeriod, 80)),
    higherFastEmaPeriod: Math.max(2, toInteger(merged.higherFastEmaPeriod, 20)),
    higherSlowEmaPeriod: Math.max(3, toInteger(merged.higherSlowEmaPeriod, 50)),
    minAtrToLongAtrRatio: Math.max(0, toNumber(merged.minAtrToLongAtrRatio, 0.35)),
    maxAtrToLongAtrRatio: Math.max(0.01, toNumber(merged.maxAtrToLongAtrRatio, 2.4)),
    minAtrPoints: Math.max(0, toNumber(merged.minAtrPoints, 25)),
    maxAtrPoints: Math.max(1, toNumber(merged.maxAtrPoints, 180)),
    breakoutBufferAtr: Math.max(0, toNumber(merged.breakoutBufferAtr, 0.12)),
    retestToleranceAtr: Math.max(0, toNumber(merged.retestToleranceAtr, 0.18)),
    reclaimBufferAtr: Math.max(0, toNumber(merged.reclaimBufferAtr, 0.03)),
    recentStructureLookbackBars: Math.max(2, toInteger(merged.recentStructureLookbackBars, 12)),
    postRangeLookbackBars: Math.max(2, toInteger(merged.postRangeLookbackBars, 9)),
    minVwapDistanceAtr: Math.max(0, toNumber(merged.minVwapDistanceAtr, 0.45)),
    roundNumberStepPoints: Math.max(0.0001, toNumber(merged.roundNumberStepPoints, 100)),
    roundNumberToleranceAtr: Math.max(0, toNumber(merged.roundNumberToleranceAtr, 0.18)),
    minContinuationProbability: clamp(toNumber(merged.minContinuationProbability, 0.61), 0.01, 0.99),
    minReversalProbability: clamp(toNumber(merged.minReversalProbability, 0.63), 0.01, 0.99),
    minProbabilityEdge: Math.max(0, toNumber(merged.minProbabilityEdge, 0.08)),
    minCostAdjustedProbability: clamp(toNumber(merged.minCostAdjustedProbability, 0.57), 0.01, 0.99),
    costProbabilityBuffer: Math.max(0, toNumber(merged.costProbabilityBuffer, 0.035)),
    tpAtrMultiplier: Math.max(0.01, toNumber(merged.tpAtrMultiplier, 0.55)),
    slAtrMultiplier: Math.max(0.01, toNumber(merged.slAtrMultiplier, 0.6)),
    minTpPoints,
    maxTpPoints,
    minSlPoints,
    maxSlPoints,
    minDirectionalCloseRatio: clamp(toNumber(merged.minDirectionalCloseRatio, 0.58), 0, 1),
    minRejectionWickRatio: clamp(toNumber(merged.minRejectionWickRatio, 0.32), 0, 1),
    maxOppositeWickRatio: clamp(toNumber(merged.maxOppositeWickRatio, 0.5), 0, 1),
    blockStrongTrendMeanReversion: toBoolean(merged.blockStrongTrendMeanReversion, true),
    strongTrendSeparationAtr: Math.max(0, toNumber(merged.strongTrendSeparationAtr, 0.9)),
    spreadMaxPoints: Math.max(0, toNumber(merged.spreadMaxPoints, 55)),
    spreadPointSize: Math.max(0.00001, toNumber(merged.spreadPointSize, 0.01)),
    spreadAtrMaxRatio: Math.max(0, toNumber(merged.spreadAtrMaxRatio, 0.14)),
    rejectIfSpreadUnavailable: toBoolean(merged.rejectIfSpreadUnavailable, false),
    maxBarsInTrade: Math.max(1, toInteger(merged.maxBarsInTrade, 12)),
    maxMinutesInTrade: Math.max(1, toInteger(merged.maxMinutesInTrade, 60)),
    signalBreakevenEnabled: toBoolean(merged.signalBreakevenEnabled, false),
    signalTrailingEnabled: toBoolean(merged.signalTrailingEnabled, false),
    breakevenAtTpProgress: clamp(toNumber(merged.breakevenAtTpProgress, 0.65), 0, 1),
    cooldownBarsAfterAnyExit: Math.max(0, toInteger(merged.cooldownBarsAfterAnyExit, 1)),
    cooldownBarsAfterSL: Math.max(0, toInteger(merged.cooldownBarsAfterSL, 18)),
    maxDailyTrades: Math.max(0, toInteger(merged.maxDailyTrades, 4)),
    maxDailyLosses: Math.max(0, toInteger(merged.maxDailyLosses, 2)),
    maxConsecutiveLosses: Math.max(0, toInteger(merged.maxConsecutiveLosses, 2)),
    blockNewsWindow: toBoolean(merged.blockNewsWindow, false),
    enableProbabilityReversalExit: toBoolean(merged.enableProbabilityReversalExit, false),
    exitProbabilityFloor: clamp(toNumber(merged.exitProbabilityFloor, 0.5), 0.01, 0.99),
    exitProbabilityEdge: Math.max(0, toNumber(merged.exitProbabilityEdge, 0.13)),
    debugSignal: toBoolean(merged.debugSignal, true),
    entrySessionRangesUtc: merged.entrySessionRangesUtc,
  };
}

function getTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function getEpoch(candle = {}) {
  const epoch = Date.parse(getTime(candle));
  return Number.isFinite(epoch) ? epoch : null;
}

function getUtcHour(candle = {}) {
  const epoch = getEpoch(candle);
  return epoch == null ? null : new Date(epoch).getUTCHours();
}

function getClose(candle = {}) {
  return toNumber(candle.close, null);
}

function getOpen(candle = {}) {
  return toNumber(candle.open, null);
}

function getHigh(candle = {}) {
  return toNumber(candle.high, null);
}

function getLow(candle = {}) {
  return toNumber(candle.low, null);
}

function getVolume(candle = {}) {
  const volume = toNumber(candle.volume, null);
  if (Number.isFinite(volume) && volume > 0) return volume;
  const tickVolume = toNumber(candle.tickVolume ?? candle.tick_volume, null);
  return Number.isFinite(tickVolume) && tickVolume > 0 ? tickVolume : 1;
}

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function calculateEmaSeries(values = [], period = 20) {
  const safePeriod = Math.max(1, toInteger(period, 20));
  const clean = values.map((value) => toNumber(value, null));
  const result = Array(clean.length).fill(null);
  if (clean.length < safePeriod || clean.slice(0, safePeriod).some((value) => !Number.isFinite(value))) return result;
  const multiplier = 2 / (safePeriod + 1);
  let ema = clean.slice(0, safePeriod).reduce((sum, value) => sum + value, 0) / safePeriod;
  result[safePeriod - 1] = ema;
  for (let index = safePeriod; index < clean.length; index += 1) {
    if (!Number.isFinite(clean[index])) continue;
    ema = ((clean[index] - ema) * multiplier) + ema;
    result[index] = ema;
  }
  return result;
}

function calculateAtrSeries(candles = [], period = 14) {
  const safePeriod = Math.max(1, toInteger(period, 14));
  const result = Array(candles.length).fill(null);
  if (!Array.isArray(candles) || candles.length < safePeriod + 1) return result;
  const trueRanges = candles.map((candle, index) => {
    const high = getHigh(candle);
    const low = getLow(candle);
    if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
    if (index === 0) return high - low;
    const prevClose = getClose(candles[index - 1]);
    if (!Number.isFinite(prevClose)) return high - low;
    return Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
  });
  let atr = trueRanges.slice(1, safePeriod + 1).reduce((sum, value) => sum + (value || 0), 0) / safePeriod;
  result[safePeriod] = atr;
  for (let index = safePeriod + 1; index < trueRanges.length; index += 1) {
    if (!Number.isFinite(trueRanges[index])) continue;
    atr = ((atr * (safePeriod - 1)) + trueRanges[index]) / safePeriod;
    result[index] = atr;
  }
  return result;
}

function getEvaluationCloseEpoch(context = {}, currentBar = {}, timeframe = '5m') {
  const explicit = context.evaluationCloseTime || context.evaluationTime || null;
  if (explicit) {
    const epoch = Date.parse(explicit);
    if (Number.isFinite(epoch)) return epoch;
  }
  const currentEpoch = getEpoch(currentBar);
  if (currentEpoch == null) return null;
  return currentEpoch + (getTimeframeDurationMs(timeframe) || 0);
}

function getClosedCandlesAtEvaluation(candles = [], evaluationCloseEpoch, timeframe) {
  if (!Array.isArray(candles) || evaluationCloseEpoch == null) return Array.isArray(candles) ? candles : [];
  const durationMs = getTimeframeDurationMs(timeframe);
  if (!durationMs) return candles;
  let endIndex = candles.length;
  while (endIndex > 0) {
    const candleEpoch = getEpoch(candles[endIndex - 1]);
    if (candleEpoch != null && candleEpoch + durationMs <= evaluationCloseEpoch) break;
    endIndex -= 1;
  }
  return endIndex === candles.length ? candles : candles.slice(0, endIndex);
}

function buildNoSignal({ reasonCode, reason, status = 'FILTERED', side = null, parameters, debug = {} }) {
  return {
    signal: 'NONE',
    status,
    side,
    reason,
    reasonCode,
    symbolCustomName: US30_PROBABILITY_RANGE_SCALPER_V1,
    symbol: 'US30',
    parameters: cloneValue(parameters),
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: US30_PROBABILITY_RANGE_SCALPER_V1,
      logicName: US30_PROBABILITY_RANGE_SCALPER_V1,
      setupType: 'us30_probability_range_scalper',
      module: 'INDEX_PROBABILITY_RANGE_SCALPER',
      reasonCode,
      debug: cloneValue(debug),
    },
  };
}

function normalizeSessionRanges(value) {
  const ranges = Array.isArray(value) ? value : [];
  return ranges
    .map((range) => Array.isArray(range) ? range : null)
    .filter(Boolean)
    .map(([start, end]) => [Number(start), Number(end)])
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= 23 && end >= 0 && end <= 24);
}

function isInSession(currentHour, ranges = []) {
  if (!ranges.length || currentHour == null) return true;
  return ranges.some(([start, end]) => {
    if (start === end) return true;
    if (start < end) return currentHour >= start && currentHour < end;
    return currentHour >= start || currentHour < end;
  });
}

function getSessionStartEpoch(currentBar = {}, parameters = {}) {
  const epoch = getEpoch(currentBar);
  if (epoch == null) return null;
  const date = new Date(epoch);
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    parameters.rangeStartUtcHour,
    parameters.rangeStartUtcMinute,
    0,
    0
  );
}

function buildOpeningRange(setupCandles = [], currentBar = {}, parameters = {}) {
  const sessionStart = getSessionStartEpoch(currentBar, parameters);
  if (sessionStart == null) return null;
  const rangeEnd = sessionStart + parameters.openingRangeMinutes * 60 * 1000;
  const currentEpoch = getEpoch(currentBar);
  if (currentEpoch == null || currentEpoch < rangeEnd) {
    return { ready: false, reasonCode: 'OPENING_RANGE_NOT_READY', sessionStart, rangeEnd };
  }
  const rangeCandles = [];
  for (let index = setupCandles.length - 1; index >= 0; index -= 1) {
    const candle = setupCandles[index];
    const epoch = getEpoch(candle);
    if (epoch == null) continue;
    if (epoch < sessionStart) break;
    if (epoch >= sessionStart && epoch < rangeEnd) rangeCandles.push(candle);
  }
  if (!rangeCandles.length) return { ready: false, reasonCode: 'OPENING_RANGE_EMPTY', sessionStart, rangeEnd };
  const highs = rangeCandles.map(getHigh).filter(Number.isFinite);
  const lows = rangeCandles.map(getLow).filter(Number.isFinite);
  if (!highs.length || !lows.length) return { ready: false, reasonCode: 'OPENING_RANGE_INVALID', sessionStart, rangeEnd };
  const high = Math.max(...highs);
  const low = Math.min(...lows);
  return {
    ready: true,
    sessionStart,
    rangeEnd,
    high,
    low,
    mid: (high + low) / 2,
    height: high - low,
    candles: rangeCandles.length,
  };
}

function calculateSessionVwap(setupCandles = [], sessionStart, currentEpoch) {
  let pv = 0;
  let volumeSum = 0;
  for (let index = setupCandles.length - 1; index >= 0; index -= 1) {
    const candle = setupCandles[index];
    const epoch = getEpoch(candle);
    if (epoch != null && epoch < sessionStart) break;
    if (epoch == null || epoch < sessionStart || epoch > currentEpoch) continue;
    const high = getHigh(candle);
    const low = getLow(candle);
    const close = getClose(candle);
    if (![high, low, close].every(Number.isFinite)) continue;
    const volume = getVolume(candle);
    pv += ((high + low + close) / 3) * volume;
    volumeSum += volume;
  }
  return volumeSum > 0 ? pv / volumeSum : null;
}

function buildHigherTrend(higherCandles = [], parameters = {}) {
  const window = higherCandles.slice(-Math.max(parameters.higherSlowEmaPeriod + parameters.atrPeriod + 5, 80));
  const closes = window.map(getClose);
  const fast = calculateEmaSeries(closes, parameters.higherFastEmaPeriod).at(-1);
  const slow = calculateEmaSeries(closes, parameters.higherSlowEmaPeriod).at(-1);
  const atr = calculateAtrSeries(window, parameters.atrPeriod).at(-1);
  const trendDistanceAtr = Number.isFinite(fast) && Number.isFinite(slow) && Number.isFinite(atr) && atr > 0
    ? Math.abs(fast - slow) / atr
    : null;
  const bullish = Number.isFinite(fast) && Number.isFinite(slow) && fast > slow;
  const bearish = Number.isFinite(fast) && Number.isFinite(slow) && fast < slow;
  return {
    regime: bullish ? 'BULL_TREND' : (bearish ? 'BEAR_TREND' : 'RANGE'),
    bullish,
    bearish,
    fast: round(fast, 5),
    slow: round(slow, 5),
    trendDistanceAtr,
    strong: Number.isFinite(trendDistanceAtr) && trendDistanceAtr >= parameters.strongTrendSeparationAtr,
  };
}

function resolveSpreadInfo(entryCandles = [], currentBar = {}, parameters = {}, atr = null) {
  const rawSpread = toNumber(currentBar.spread, null);
  if (!Number.isFinite(rawSpread)) {
    return {
      available: false,
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
    };
  }
  const spreadPoints = rawSpread * parameters.spreadPointSize;
  const spreadAtrRatio = Number.isFinite(atr) && atr > 0 ? spreadPoints / atr : null;
  const passed = spreadPoints <= parameters.spreadMaxPoints
    && (!Number.isFinite(spreadAtrRatio) || spreadAtrRatio <= parameters.spreadAtrMaxRatio);
  return {
    available: true,
    passed,
    rawSpread,
    spreadPoints,
    spreadAtrRatio,
    reasonCode: passed ? null : 'SPREAD_TOO_WIDE',
    recentAverageRawSpread: round(entryCandles.slice(-20).reduce((sum, candle) => sum + (toNumber(candle.spread, rawSpread) || 0), 0) / Math.max(1, Math.min(20, entryCandles.length)), 4),
  };
}

function getTodayKey(currentBar = {}) {
  const epoch = getEpoch(currentBar);
  return epoch == null ? null : new Date(epoch).toISOString().slice(0, 10);
}

function checkGuards(context = {}, parameters = {}, currentBar = {}) {
  const lastClosedTrade = context.lastClosedTrade || null;
  const barsSinceLastExit = context.barsSinceLastExit;
  if (lastClosedTrade && barsSinceLastExit != null && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE', reason: 'Cooldown active after previous exit' };
  }
  if (
    lastClosedTrade
    && String(lastClosedTrade.exitReason || '').toUpperCase().includes('SL')
    && barsSinceLastExit != null
    && barsSinceLastExit < parameters.cooldownBarsAfterSL
  ) {
    return { blocked: true, reasonCode: 'POST_SL_COOLDOWN_ACTIVE', reason: 'Cooldown active after SL' };
  }
  const today = getTodayKey(currentBar);
  const closedTrades = Array.isArray(context.recentClosedTrades) ? context.recentClosedTrades : [];
  const todayTrades = closedTrades.filter((trade) => String(trade.closedAt || trade.exitTime || '').startsWith(today || ''));
  const todayLosses = todayTrades.filter((trade) => Number(trade.pnl) < 0 || String(trade.exitReason || '').toUpperCase().includes('SL')).length;
  const consecutiveLosses = closedTrades.slice().reverse().findIndex((trade) => !(Number(trade.pnl) < 0 || String(trade.exitReason || '').toUpperCase().includes('SL')));
  const lossStreak = consecutiveLosses === -1 ? closedTrades.length : consecutiveLosses;
  if (parameters.maxConsecutiveLosses > 0 && lossStreak >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'MAX_CONSECUTIVE_LOSSES_REACHED', reason: 'Max consecutive losses reached', lossStreak };
  }
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'DAILY_LOSS_LIMIT_REACHED', reason: 'Max daily losses reached', todayLosses };
  }
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED', reason: 'Max daily trades reached', todayTradeCount: todayTrades.length };
  }
  return { blocked: false, todayLosses, todayTradeCount: todayTrades.length, lossStreak };
}

function candleShape(candle = {}) {
  const open = getOpen(candle);
  const high = getHigh(candle);
  const low = getLow(candle);
  const close = getClose(candle);
  if (![open, high, low, close].every(Number.isFinite)) {
    return { valid: false };
  }
  const range = Math.max(0.00001, high - low);
  const body = Math.abs(close - open);
  return {
    valid: true,
    bullish: close > open,
    bearish: close < open,
    range,
    body,
    bodyRatio: body / range,
    closePosition: (close - low) / range,
    upperWickRatio: (high - Math.max(open, close)) / range,
    lowerWickRatio: (Math.min(open, close) - low) / range,
  };
}

function nearestRoundDistance(price, step) {
  if (!Number.isFinite(price) || !Number.isFinite(step) || step <= 0) return null;
  const nearest = Math.round(price / step) * step;
  return Math.abs(price - nearest);
}

function probabilityFromScore(score) {
  return round(clamp(0.5 + score, 0.05, 0.86), 4);
}

function modelResult({ model, passedCore, requiredProbability, score, targetPrice = null, components = {} }) {
  return {
    model,
    passedCore,
    requiredProbability,
    probability: probabilityFromScore(score),
    score: round(score, 4),
    targetPrice,
    components,
  };
}

function maxFinite(values = []) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? Math.max(...clean) : null;
}

function minFinite(values = []) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? Math.min(...clean) : null;
}

function evaluateSideProbability({
  side,
  currentBar,
  entryCandles,
  postRangeCandles,
  recentStructure,
  range,
  vwap,
  atr,
  atrRatio,
  higherTrend,
  parameters,
}) {
  const close = getClose(currentBar);
  const high = getHigh(currentBar);
  const low = getLow(currentBar);
  const shape = candleShape(currentBar);
  const breakoutBuffer = atr * parameters.breakoutBufferAtr;
  const retestTolerance = atr * parameters.retestToleranceAtr;
  const reclaimBuffer = atr * parameters.reclaimBufferAtr;
  const recentHigh = maxFinite(postRangeCandles.map(getHigh));
  const recentLow = minFinite(postRangeCandles.map(getLow));
  const structureHigh = maxFinite(recentStructure.map(getHigh));
  const structureLow = minFinite(recentStructure.map(getLow));
  const vwapDistanceAtr = Number.isFinite(vwap) && atr > 0 ? Math.abs(close - vwap) / atr : null;
  const roundDistanceAtr = atr > 0 ? nearestRoundDistance(close, parameters.roundNumberStepPoints) / atr : null;
  const nearRound = Number.isFinite(roundDistanceAtr) && roundDistanceAtr <= parameters.roundNumberToleranceAtr;
  const atrOk = atr >= parameters.minAtrPoints
    && atr <= parameters.maxAtrPoints
    && atrRatio >= parameters.minAtrToLongAtrRatio
    && atrRatio <= parameters.maxAtrToLongAtrRatio;
  const models = [];

  if (side === 'BUY') {
    const continuation = {
      brokeOrh: Number.isFinite(recentHigh) && recentHigh > range.high + breakoutBuffer,
      retestHeld: Number.isFinite(low) && low >= range.high - retestTolerance,
      closeAboveOrh: close > range.high + reclaimBuffer,
      vwapAligned: Number.isFinite(vwap) && close > vwap,
      candleTurn: shape.valid && shape.bullish && shape.closePosition >= parameters.minDirectionalCloseRatio && shape.upperWickRatio <= parameters.maxOppositeWickRatio,
      trendAligned: !higherTrend.bearish || !higherTrend.strong,
    };
    models.push(modelResult({
      model: 'BREAKOUT_RETEST_CONTINUATION',
      requiredProbability: parameters.minContinuationProbability,
      passedCore: Object.values(continuation).every(Boolean) && atrOk,
      score: (continuation.brokeOrh ? 0.06 : -0.04)
        + (continuation.retestHeld ? 0.055 : -0.03)
        + (continuation.closeAboveOrh ? 0.045 : -0.035)
        + (continuation.vwapAligned ? 0.04 : -0.03)
        + (continuation.candleTurn ? 0.045 : -0.025)
        + (continuation.trendAligned ? 0.035 : -0.045)
        + (atrOk ? 0.035 : -0.05),
      targetPrice: null,
      components: continuation,
    }));

    const sweep = {
      sweptOrl: Number.isFinite(recentLow) && recentLow < range.low - breakoutBuffer,
      sweptStructure: Number.isFinite(structureLow) && Number.isFinite(recentLow) && recentLow <= structureLow + reclaimBuffer,
      reclaimedOrl: close > range.low + reclaimBuffer,
      lowerRejection: shape.valid && shape.lowerWickRatio >= parameters.minRejectionWickRatio && shape.closePosition >= parameters.minDirectionalCloseRatio,
      vwapStretched: Number.isFinite(vwapDistanceAtr) && close < vwap && vwapDistanceAtr >= parameters.minVwapDistanceAtr,
      trendNotTooBearish: !parameters.blockStrongTrendMeanReversion || !(higherTrend.bearish && higherTrend.strong),
    };
    models.push(modelResult({
      model: 'OPENING_RANGE_FAILURE',
      requiredProbability: parameters.minReversalProbability,
      passedCore: sweep.sweptOrl && sweep.reclaimedOrl && sweep.lowerRejection && sweep.vwapStretched && sweep.trendNotTooBearish && atrOk,
      score: (sweep.sweptOrl ? 0.06 : -0.03)
        + (sweep.sweptStructure ? 0.025 : 0)
        + (sweep.reclaimedOrl ? 0.055 : -0.04)
        + (sweep.lowerRejection ? 0.055 : -0.03)
        + (sweep.vwapStretched ? 0.055 : -0.025)
        + (nearRound ? 0.02 : 0)
        + (sweep.trendNotTooBearish ? 0.035 : -0.06)
        + (atrOk ? 0.03 : -0.05),
      targetPrice: Number.isFinite(vwap) ? Math.min(vwap, range.mid) : range.mid,
      components: sweep,
    }));

    const meanReversion = {
      belowVwap: Number.isFinite(vwap) && close < vwap,
      stretched: Number.isFinite(vwapDistanceAtr) && vwapDistanceAtr >= parameters.minVwapDistanceAtr,
      nearSupport: close <= range.low + atr * 0.35 || (Number.isFinite(structureLow) && close <= structureLow + atr * 0.35) || nearRound,
      exhaustion: shape.valid && shape.lowerWickRatio >= parameters.minRejectionWickRatio && !shape.bearish,
      trendAllowed: !parameters.blockStrongTrendMeanReversion || !(higherTrend.bearish && higherTrend.strong),
    };
    models.push(modelResult({
      model: 'VWAP_MEAN_REVERSION',
      requiredProbability: parameters.minReversalProbability,
      passedCore: Object.values(meanReversion).every(Boolean) && atrOk,
      score: (meanReversion.belowVwap ? 0.035 : -0.025)
        + (meanReversion.stretched ? 0.065 : -0.035)
        + (meanReversion.nearSupport ? 0.045 : -0.02)
        + (meanReversion.exhaustion ? 0.055 : -0.035)
        + (meanReversion.trendAllowed ? 0.035 : -0.06)
        + (atrOk ? 0.03 : -0.05),
      targetPrice: Number.isFinite(vwap) ? vwap : range.mid,
      components: meanReversion,
    }));
  } else {
    const continuation = {
      brokeOrl: Number.isFinite(recentLow) && recentLow < range.low - breakoutBuffer,
      retestHeld: Number.isFinite(high) && high <= range.low + retestTolerance,
      closeBelowOrl: close < range.low - reclaimBuffer,
      vwapAligned: Number.isFinite(vwap) && close < vwap,
      candleTurn: shape.valid && shape.bearish && (1 - shape.closePosition) >= parameters.minDirectionalCloseRatio && shape.lowerWickRatio <= parameters.maxOppositeWickRatio,
      trendAligned: !higherTrend.bullish || !higherTrend.strong,
    };
    models.push(modelResult({
      model: 'BREAKOUT_RETEST_CONTINUATION',
      requiredProbability: parameters.minContinuationProbability,
      passedCore: Object.values(continuation).every(Boolean) && atrOk,
      score: (continuation.brokeOrl ? 0.06 : -0.04)
        + (continuation.retestHeld ? 0.055 : -0.03)
        + (continuation.closeBelowOrl ? 0.045 : -0.035)
        + (continuation.vwapAligned ? 0.04 : -0.03)
        + (continuation.candleTurn ? 0.045 : -0.025)
        + (continuation.trendAligned ? 0.035 : -0.045)
        + (atrOk ? 0.035 : -0.05),
      targetPrice: null,
      components: continuation,
    }));

    const sweep = {
      sweptOrh: Number.isFinite(recentHigh) && recentHigh > range.high + breakoutBuffer,
      sweptStructure: Number.isFinite(structureHigh) && Number.isFinite(recentHigh) && recentHigh >= structureHigh - reclaimBuffer,
      reclaimedOrh: close < range.high - reclaimBuffer,
      upperRejection: shape.valid && shape.upperWickRatio >= parameters.minRejectionWickRatio && (1 - shape.closePosition) >= parameters.minDirectionalCloseRatio,
      vwapStretched: Number.isFinite(vwapDistanceAtr) && close > vwap && vwapDistanceAtr >= parameters.minVwapDistanceAtr,
      trendNotTooBullish: !parameters.blockStrongTrendMeanReversion || !(higherTrend.bullish && higherTrend.strong),
    };
    models.push(modelResult({
      model: 'OPENING_RANGE_FAILURE',
      requiredProbability: parameters.minReversalProbability,
      passedCore: sweep.sweptOrh && sweep.reclaimedOrh && sweep.upperRejection && sweep.vwapStretched && sweep.trendNotTooBullish && atrOk,
      score: (sweep.sweptOrh ? 0.06 : -0.03)
        + (sweep.sweptStructure ? 0.025 : 0)
        + (sweep.reclaimedOrh ? 0.055 : -0.04)
        + (sweep.upperRejection ? 0.055 : -0.03)
        + (sweep.vwapStretched ? 0.055 : -0.025)
        + (nearRound ? 0.02 : 0)
        + (sweep.trendNotTooBullish ? 0.035 : -0.06)
        + (atrOk ? 0.03 : -0.05),
      targetPrice: Number.isFinite(vwap) ? Math.max(vwap, range.mid) : range.mid,
      components: sweep,
    }));

    const meanReversion = {
      aboveVwap: Number.isFinite(vwap) && close > vwap,
      stretched: Number.isFinite(vwapDistanceAtr) && vwapDistanceAtr >= parameters.minVwapDistanceAtr,
      nearResistance: close >= range.high - atr * 0.35 || (Number.isFinite(structureHigh) && close >= structureHigh - atr * 0.35) || nearRound,
      exhaustion: shape.valid && shape.upperWickRatio >= parameters.minRejectionWickRatio && !shape.bullish,
      trendAllowed: !parameters.blockStrongTrendMeanReversion || !(higherTrend.bullish && higherTrend.strong),
    };
    models.push(modelResult({
      model: 'VWAP_MEAN_REVERSION',
      requiredProbability: parameters.minReversalProbability,
      passedCore: Object.values(meanReversion).every(Boolean) && atrOk,
      score: (meanReversion.aboveVwap ? 0.035 : -0.025)
        + (meanReversion.stretched ? 0.065 : -0.035)
        + (meanReversion.nearResistance ? 0.045 : -0.02)
        + (meanReversion.exhaustion ? 0.055 : -0.035)
        + (meanReversion.trendAllowed ? 0.035 : -0.06)
        + (atrOk ? 0.03 : -0.05),
      targetPrice: Number.isFinite(vwap) ? vwap : range.mid,
      components: meanReversion,
    }));
  }

  const best = models.sort((left, right) => right.probability - left.probability)[0];
  return {
    ...best,
    side,
    models,
    vwapDistanceAtr: round(vwapDistanceAtr, 4),
    roundDistanceAtr: round(roundDistanceAtr, 4),
    recentHigh: round(recentHigh, 5),
    recentLow: round(recentLow, 5),
    structureHigh: round(structureHigh, 5),
    structureLow: round(structureLow, 5),
    atrOk,
    atrRatio: round(atrRatio, 4),
  };
}

function getUtcDayOfWeek(candle = {}) {
  const epoch = getEpoch(candle);
  return epoch == null ? null : new Date(epoch).getUTCDay();
}

function bucketAtrRegime(atrRatio) {
  if (!Number.isFinite(atrRatio)) return null;
  if (atrRatio < 0.8) return 'quiet';
  if (atrRatio < 1.2) return 'normal';
  if (atrRatio < 1.6) return 'active';
  if (atrRatio < 2.1) return 'hot';
  return 'extreme';
}

function bucketVwapDistanceAtr(distanceAtr) {
  if (!Number.isFinite(distanceAtr)) return null;
  if (distanceAtr < -2) return 'v<-2';
  if (distanceAtr < -1) return 'v-2:-1';
  if (distanceAtr < -0.4) return 'v-1:-.4';
  if (distanceAtr < 0.4) return 'vNear';
  if (distanceAtr < 1) return 'v.4:1';
  if (distanceAtr < 2) return 'v1:2';
  return 'v>2';
}

function bucketMomentum6Atr(momentum6Atr) {
  if (!Number.isFinite(momentum6Atr)) return null;
  if (momentum6Atr < -1.5) return 'm6<-1.5';
  if (momentum6Atr < -0.6) return 'm6dn';
  if (momentum6Atr < 0.1) return 'm6flat';
  if (momentum6Atr < 0.6) return 'm6up';
  if (momentum6Atr < 1.5) return 'm6strong';
  return 'm6x';
}

const targetRuleRankMapCache = new WeakMap();

function buildTargetRuleRankMap(rules = []) {
  if (cachedTargetRuleArrays.has(rules)) {
    const cached = targetRuleRankMapCache.get(rules);
    if (cached) return cached;
    const built = buildTargetRuleRankMapUncached(rules);
    targetRuleRankMapCache.set(rules, built);
    return built;
  }
  return buildTargetRuleRankMapUncached(rules);
}

function buildTargetRuleRankMapUncached(rules = []) {
  const map = new Map();
  (Array.isArray(rules) ? rules : []).forEach((rule, index) => {
    const key = normalizeTargetBucketRuleKey(rule);
    if (key && !map.has(key)) map.set(key, index);
  });
  return map;
}

function buildTargetBucketFeatures({ currentBar, setupCandles, atr, longAtr, vwap }) {
  const close = getClose(currentBar);
  const prior6 = setupCandles.length >= 7 ? getClose(setupCandles[setupCandles.length - 7]) : null;
  const dow = getUtcDayOfWeek(currentBar);
  const hour = getUtcHour(currentBar);
  const atrRatio = Number.isFinite(atr) && Number.isFinite(longAtr) && longAtr > 0 ? atr / longAtr : null;
  const vwapDistanceAtr = Number.isFinite(close) && Number.isFinite(vwap) && atr > 0 ? (close - vwap) / atr : null;
  const momentum6Atr = Number.isFinite(close) && Number.isFinite(prior6) && atr > 0 ? (close - prior6) / atr : null;
  const atrRegime = bucketAtrRegime(atrRatio);
  const vwapBin = bucketVwapDistanceAtr(vwapDistanceAtr);
  const momentum6Bin = bucketMomentum6Atr(momentum6Atr);
  return {
    valid: Number.isInteger(dow)
      && Number.isInteger(hour)
      && atrRegime
      && vwapBin
      && momentum6Bin,
    dow,
    hour,
    atrRatio,
    atrRegime,
    vwapDistanceAtr,
    vwapBin,
    momentum6Atr,
    momentum6Bin,
    close6BarsAgo: prior6,
  };
}

function findTargetBucketCandidate({ parameters, features }) {
  const rankMap = buildTargetRuleRankMap(parameters.targetBucketRules);
  const candidates = [];
  for (const side of ['BUY', 'SELL']) {
    if (side === 'BUY' && !parameters.enableBuy) continue;
    if (side === 'SELL' && !parameters.enableSell) continue;
    const ruleKey = [
      features.dow,
      features.hour,
      side,
      features.atrRegime,
      features.vwapBin,
      features.momentum6Bin,
    ].join('|');
    if (rankMap.has(ruleKey)) {
      candidates.push({ side, ruleKey, ruleRank: rankMap.get(ruleKey) });
    }
  }
  return candidates.sort((left, right) => left.ruleRank - right.ruleRank)[0] || null;
}

function buildSignalExitPlan({ parameters, atr, tpDistance, reason }) {
  const triggerAtrMultiple = Number.isFinite(atr) && atr > 0 && Number.isFinite(tpDistance) && tpDistance > 0
    ? Math.max(0.1, (tpDistance * parameters.breakevenAtTpProgress) / atr)
    : 999;
  return {
    breakeven: {
      enabled: Boolean(parameters.signalBreakevenEnabled),
      triggerAtrMultiple: round(parameters.signalBreakevenEnabled ? triggerAtrMultiple : 999, 4),
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: Boolean(parameters.signalTrailingEnabled),
      startAtrMultiple: 1.5,
      distanceAtrMultiple: 1,
      mode: 'atr',
    },
    partials: [],
    timeExit: parameters.maxMinutesInTrade > 0
      ? {
          maxHoldMinutes: parameters.maxMinutesInTrade,
          reason,
        }
      : null,
    adaptiveEvaluator: null,
  };
}

function buildTargetBucketSignal({
  side,
  currentBar,
  atr,
  longAtr,
  range,
  vwap,
  parameters,
  features,
  candidate,
  spreadInfo,
  debug,
}) {
  const entry = getClose(currentBar);
  const entryCandleTime = getTime(currentBar);
  const slDistance = clamp(atr * parameters.targetSlAtrMultiplier, parameters.minSlPoints, parameters.maxSlPoints);
  const tpDistance = slDistance * parameters.targetRewardRisk;
  const tp = side === 'BUY' ? entry + tpDistance : entry - tpDistance;
  const sl = side === 'BUY' ? entry - slDistance : entry + slDistance;
  const ruleCount = Math.max(1, parameters.targetBucketRules.length);
  const confidence = round(clamp(0.76 - (candidate.ruleRank / ruleCount) * 0.16, 0.62, 0.78), 4);
  const exitPlan = buildSignalExitPlan({
    parameters,
    atr,
    tpDistance,
    reason: 'US30_PROBABILITY_TARGET_BUCKET_TIME_EXIT',
  });
  const rewardRisk = slDistance > 0 ? tpDistance / slDistance : null;
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: US30_PROBABILITY_RANGE_SCALPER_V1,
    logicName: US30_PROBABILITY_RANGE_SCALPER_V1,
    strategyType: 'SymbolCustom',
    setupType: 'us30_probability_range_scalper',
    module: 'INDEX_PROBABILITY_RANGE_SCALPER',
    pattern: `US30_TARGET_BUCKET_RULE_${side}`,
    signalName: `US30_TARGET_BUCKET_RULE_${side}`,
    side,
    candidatePreset: CANDIDATE_PRESET,
    closedBarSafe: true,
    entryCandleTime,
    model: 'TARGET_BUCKET_RULE',
    entryMode: ENTRY_MODE_TARGET_BUCKET_RULES,
    targetBucketRule: candidate.ruleKey,
    targetBucketRuleRank: candidate.ruleRank + 1,
    targetBucketRuleCount: ruleCount,
    confidence,
    marketQualityScore: round(confidence * 100, 2),
    marketQualityThreshold: 60,
    atr: round(atr, 5),
    longAtr: round(longAtr, 5),
    atrRatio: round(features.atrRatio, 4),
    atrRegime: features.atrRegime,
    vwap: round(vwap, 5),
    vwapDistanceAtr: round(features.vwapDistanceAtr, 4),
    vwapDistanceBin: features.vwapBin,
    momentum6Atr: round(features.momentum6Atr, 4),
    momentum6Bin: features.momentum6Bin,
    utcDayOfWeek: features.dow,
    utcHour: features.hour,
    rangeHigh: round(range.high, 5),
    rangeLow: round(range.low, 5),
    rangeMid: round(range.mid, 5),
    tpDistance: round(tpDistance, 5),
    slDistance: round(slDistance, 5),
    rewardRisk: round(rewardRisk, 4),
    targetRewardRisk: parameters.targetRewardRisk,
    targetSlAtrMultiplier: parameters.targetSlAtrMultiplier,
    spreadInfo: cloneValue(spreadInfo),
    exitPlan: cloneValue(exitPlan),
    parameters: cloneValue(parameters),
    debug: parameters.debugSignal ? cloneValue(debug) : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    entryCandleTime,
    confidence,
    marketQualityScore: metadata.marketQualityScore,
    marketQualityThreshold: metadata.marketQualityThreshold,
    sl,
    tp,
    slDistance,
    tpDistance,
    maxBarsInTrade: parameters.maxBarsInTrade,
    exitPlan,
    reason: `${side} US30 target bucket scalp | ${candidate.ruleKey} | RR ${round(rewardRisk, 2)}`,
    repaintSafe: true,
    metadata,
  };
}

function calculateCostAdjustedMinProbability(parameters = {}, spreadInfo = {}, tpDistance = null) {
  if (!Number.isFinite(spreadInfo.spreadPoints) || !Number.isFinite(tpDistance) || tpDistance <= 0) {
    return parameters.minCostAdjustedProbability;
  }
  const costRatio = clamp(spreadInfo.spreadPoints / tpDistance, 0, 0.2);
  return round(Math.max(parameters.minCostAdjustedProbability, 0.5 + costRatio + parameters.costProbabilityBuffer), 4);
}

function resolveTargetDistance(side, entry, atr, assessment = {}, range = {}, parameters = {}) {
  const dynamicDistance = clamp(atr * parameters.tpAtrMultiplier, parameters.minTpPoints, parameters.maxTpPoints);
  const target = toNumber(assessment.targetPrice, null);
  if (Number.isFinite(target)) {
    const distance = side === 'BUY' ? target - entry : entry - target;
    if (distance > 0) return clamp(distance, parameters.minTpPoints, parameters.maxTpPoints);
  }
  return dynamicDistance;
}

function buildSignal({
  side,
  currentBar,
  atr,
  range,
  vwap,
  parameters,
  buyAssessment,
  sellAssessment,
  spreadInfo,
  higherTrend,
  costAdjustedMinProbability,
  debug,
}) {
  const entry = getClose(currentBar);
  const entryCandleTime = getTime(currentBar);
  const assessment = side === 'BUY' ? buyAssessment : sellAssessment;
  const opposite = side === 'BUY' ? sellAssessment : buyAssessment;
  const tpDistance = resolveTargetDistance(side, entry, atr, assessment, range, parameters);
  const slDistance = clamp(atr * parameters.slAtrMultiplier, parameters.minSlPoints, parameters.maxSlPoints);
  const tp = side === 'BUY' ? entry + tpDistance : entry - tpDistance;
  const sl = side === 'BUY' ? entry - slDistance : entry + slDistance;
  const probabilityEdge = assessment.probability - opposite.probability;
  const rr = slDistance > 0 ? tpDistance / slDistance : null;
  const exitPlan = buildSignalExitPlan({
    parameters,
    atr,
    tpDistance,
    reason: 'US30_PROBABILITY_RANGE_TIME_EXIT',
  });
  return {
    signal: side,
    status: 'TRIGGERED',
    entryCandleTime,
    confidence: round(assessment.probability, 4),
    marketQualityScore: round(assessment.probability * 100, 2),
    marketQualityThreshold: round(Math.max(assessment.requiredProbability, costAdjustedMinProbability) * 100, 2),
    sl,
    tp,
    maxBarsInTrade: parameters.maxBarsInTrade,
    exitPlan,
    reason: `${side} US30 probability range scalp | ${assessment.model} | Pbuy ${round(buyAssessment.probability, 2)} Psell ${round(sellAssessment.probability, 2)} edge ${round(probabilityEdge, 2)}`,
    repaintSafe: true,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: US30_PROBABILITY_RANGE_SCALPER_V1,
      logicName: US30_PROBABILITY_RANGE_SCALPER_V1,
      strategyType: 'SymbolCustom',
      setupType: 'us30_probability_range_scalper',
      module: 'INDEX_PROBABILITY_RANGE_SCALPER',
      pattern: `US30_${assessment.model}_${side}`,
      signalName: `US30_${assessment.model}_${side}`,
      side,
      candidatePreset: CANDIDATE_PRESET,
      closedBarSafe: true,
      entryCandleTime,
      model: assessment.model,
      buyProbability: buyAssessment.probability,
      sellProbability: sellAssessment.probability,
      noTradeProbability: round(clamp(1 - Math.max(buyAssessment.probability, sellAssessment.probability), 0, 1), 4),
      probabilityEdge: round(probabilityEdge, 4),
      costAdjustedMinProbability,
      requiredProbability: assessment.requiredProbability,
      atr: round(atr, 5),
      vwap: round(vwap, 5),
      rangeHigh: round(range.high, 5),
      rangeLow: round(range.low, 5),
      rangeMid: round(range.mid, 5),
      tpDistance: round(tpDistance, 5),
      slDistance: round(slDistance, 5),
      rewardRisk: round(rr, 4),
      spreadInfo: cloneValue(spreadInfo),
      higherTrend: {
        regime: higherTrend.regime,
        trendDistanceAtr: round(higherTrend.trendDistanceAtr, 4),
      },
      exitPlan: cloneValue(exitPlan),
      probabilityExitPlan: {
        probabilityReversalEnabled: parameters.enableProbabilityReversalExit,
        probabilityReversalFloor: parameters.exitProbabilityFloor,
        probabilityReversalEdge: parameters.exitProbabilityEdge,
      },
      parameters: cloneValue(parameters),
      debug: parameters.debugSignal ? cloneValue(debug) : undefined,
    },
  };
}

class Us30ProbabilityRangeScalperV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: US30_PROBABILITY_RANGE_SCALPER_V1,
      symbol: 'US30',
      description: 'US30 probability range scalper V1 using opening range, VWAP distance, sweep/failure, and breakout-retest probability gates.',
    });
    this.parameterSchema = DEFAULT_PARAMETER_SCHEMA;
    this.defaultParameters = buildDefaultParameters();
    this.liveBlockedReason = `${US30_PROBABILITY_RANGE_SCALPER_V1} live execution is blocked until backtest and forward paper validation pass`;
  }

  getDefaultParameterSchema() {
    return cloneValue(this.parameterSchema);
  }

  getDefaultParameters() {
    return cloneValue(this.defaultParameters);
  }

  normalizeParameters(rawParameters = {}) {
    return normalizeParametersCached(rawParameters);
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'paper').toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return {
        signal: 'NONE',
        status: 'BLOCKED',
        reason: this.liveBlockedReason,
        reasonCode: 'SYMBOLCUSTOM_LIVE_BLOCKED_PENDING_VALIDATION',
        symbolCustomName: this.name,
        symbol: this.symbol,
      };
    }

    const parameters = this.normalizeParameters(context.parameters || {});
    const symbol = normalizeSymbol(context.symbol || parameters.symbol || this.symbol);
    if (symbol !== this.symbol && !symbol.startsWith(this.symbol)) {
      return buildNoSignal({
        reasonCode: 'SYMBOL_NOT_SUPPORTED',
        reason: `${this.name} supports US30 only`,
        parameters,
        debug: { symbol },
      });
    }
    if (!parameters.enabled) {
      return buildNoSignal({
        reasonCode: 'STRATEGY_DISABLED',
        reason: `${this.name} disabled by parameters.enabled=false`,
        status: 'DISABLED',
        parameters,
      });
    }
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.blocked)) {
      return buildNoSignal({
        reasonCode: 'NEWS_BLACKOUT',
        reason: `News blackout: ${context.newsReason || context.newsFilter?.newsReason || 'active'}`,
        parameters,
        debug: { isNewsBlackout: true, newsReason: context.newsReason || context.newsFilter?.newsReason || null },
      });
    }

    const rawSetupCandles = context.candles?.setup || context.candles?.entry || context.candles || [];
    const rawEntryCandles = context.candles?.entry || rawSetupCandles;
    const rawHigherCandles = context.candles?.higher || rawSetupCandles;
    const currentBar = context.currentBar || rawEntryCandles[rawEntryCandles.length - 1] || {};
    const evaluationCloseEpoch = getEvaluationCloseEpoch(context, currentBar, parameters.entryTimeframe);
    const setupCandles = getClosedCandlesAtEvaluation(rawSetupCandles, evaluationCloseEpoch, parameters.setupTimeframe);
    const entryCandles = getClosedCandlesAtEvaluation(rawEntryCandles, evaluationCloseEpoch, parameters.entryTimeframe);
    const higherCandles = getClosedCandlesAtEvaluation(rawHigherCandles, evaluationCloseEpoch, parameters.higherTimeframe);
    const currentEpoch = getEpoch(currentBar);
    const close = getClose(currentBar);
    const open = getOpen(currentBar);
    if (currentEpoch == null || !Number.isFinite(close) || !Number.isFinite(open)) {
      return buildNoSignal({
        reasonCode: 'CURRENT_BAR_INVALID',
        reason: 'Current US30 entry candle is missing time or prices',
        status: 'NO_SETUP',
        parameters,
      });
    }

    const currentUtcHour = getUtcHour(currentBar);
    const sessionRanges = normalizeSessionRanges(parameters.entrySessionRangesUtc);
    if (!isInSession(currentUtcHour, sessionRanges)) {
      return buildNoSignal({
        reasonCode: 'UTC_SESSION_FILTERED',
        reason: 'Current UTC hour is outside US30 probability range scalp session',
        parameters,
        debug: { currentUtcHour, sessionRanges },
      });
    }

    const guard = checkGuards(context, parameters, currentBar);
    if (guard.blocked) {
      return buildNoSignal({
        reasonCode: guard.reasonCode,
        reason: guard.reason,
        parameters,
        debug: guard,
      });
    }

    const minSetupBars = Math.max(parameters.longAtrPeriod + 2, parameters.atrPeriod + 5);
    if (setupCandles.length < minSetupBars || entryCandles.length < parameters.recentStructureLookbackBars + 3) {
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough US30 candles for probability range scalp',
        status: 'NO_SETUP',
        parameters,
        debug: { setupCandles: setupCandles.length, entryCandles: entryCandles.length, minSetupBars },
      });
    }

    const range = buildOpeningRange(setupCandles, currentBar, parameters);
    if (!range?.ready) {
      return buildNoSignal({
        reasonCode: range?.reasonCode || 'OPENING_RANGE_NOT_READY',
        reason: 'US30 opening range is not ready for probability range scalp',
        status: 'NO_SETUP',
        parameters,
        debug: { range },
      });
    }

    const atrWindowBars = Math.max(parameters.longAtrPeriod * 5 + 2, parameters.atrPeriod * 5 + 2, 240);
    const atrCandles = setupCandles.slice(-atrWindowBars);
    const atrSeries = calculateAtrSeries(atrCandles, parameters.atrPeriod);
    const longAtrSeries = calculateAtrSeries(atrCandles, parameters.longAtrPeriod);
    const atr = atrSeries.at(-1);
    const longAtr = longAtrSeries.at(-1);
    if (!Number.isFinite(atr) || !Number.isFinite(longAtr) || atr <= 0 || longAtr <= 0) {
      return buildNoSignal({
        reasonCode: 'ATR_UNAVAILABLE',
        reason: 'ATR unavailable for US30 probability range scalp',
        parameters,
        debug: { atr, longAtr },
      });
    }
    const atrRatio = atr / longAtr;
    if (
      atr < parameters.minAtrPoints
      || atr > parameters.maxAtrPoints
      || atrRatio < parameters.minAtrToLongAtrRatio
      || atrRatio > parameters.maxAtrToLongAtrRatio
    ) {
      return buildNoSignal({
        reasonCode: 'ATR_REGIME_FILTERED',
        reason: 'US30 volatility is too quiet or too chaotic for probability range scalp',
        parameters,
        debug: { atr, longAtr, atrRatio, minAtrPoints: parameters.minAtrPoints, maxAtrPoints: parameters.maxAtrPoints },
      });
    }

    const vwap = calculateSessionVwap(setupCandles, range.sessionStart, currentEpoch);
    if (!Number.isFinite(vwap)) {
      return buildNoSignal({
        reasonCode: 'VWAP_UNAVAILABLE',
        reason: 'Session VWAP unavailable for US30 probability range scalp',
        parameters,
        debug: { range },
      });
    }

    const spreadInfo = resolveSpreadInfo(entryCandles, currentBar, parameters, atr);
    if (!spreadInfo.passed) {
      return buildNoSignal({
        reasonCode: spreadInfo.reasonCode || 'SPREAD_FILTERED',
        reason: 'US30 spread is too wide or unavailable for probability range scalp',
        parameters,
        debug: { spreadInfo, atr },
      });
    }

    if (parameters.entryMode === ENTRY_MODE_TARGET_BUCKET_RULES) {
      const targetFeatures = buildTargetBucketFeatures({
        currentBar,
        setupCandles,
        atr,
        longAtr,
        vwap,
      });
      const targetDebug = {
        scope,
        symbol,
        currentUtcHour,
        sessionRanges,
        range: {
          high: round(range.high, 5),
          low: round(range.low, 5),
          mid: round(range.mid, 5),
          height: round(range.height, 5),
          candles: range.candles,
        },
        atr,
        longAtr,
        atrRatio: atrRatio,
        vwap,
        spreadInfo,
        targetFeatures,
        targetRuleCount: parameters.targetBucketRules.length,
        parameters: cloneValue(parameters),
      };

      if (context.openPosition) {
        return buildNoSignal({
          reasonCode: 'OPEN_POSITION_MANAGED',
          reason: 'Open US30 target bucket position is managed by fixed SL/TP and time stop',
          status: 'NO_SETUP',
          parameters,
          debug: targetDebug,
        });
      }

      if (!targetFeatures.valid) {
        return buildNoSignal({
          reasonCode: 'TARGET_BUCKET_FEATURES_UNAVAILABLE',
          reason: 'Target bucket features are unavailable for US30 probability target mode',
          status: 'NO_SETUP',
          parameters,
          debug: targetDebug,
        });
      }

      const targetCandidate = findTargetBucketCandidate({ parameters, features: targetFeatures });
      if (!targetCandidate) {
        return buildNoSignal({
          reasonCode: 'TARGET_BUCKET_RULE_NOT_MATCHED',
          reason: 'Current US30 state does not match any optimized target bucket rule',
          status: 'NO_SETUP',
          parameters,
          debug: targetDebug,
        });
      }

      return buildTargetBucketSignal({
        side: targetCandidate.side,
        currentBar,
        atr,
        longAtr,
        range,
        vwap,
        parameters,
        features: targetFeatures,
        candidate: targetCandidate,
        spreadInfo,
        debug: {
          ...targetDebug,
          selectedSide: targetCandidate.side,
          targetBucketRule: targetCandidate.ruleKey,
          targetBucketRuleRank: targetCandidate.ruleRank + 1,
        },
      });
    }

    const postRangeCandles = entryCandles
      .filter((candle) => {
        const epoch = getEpoch(candle);
        return epoch != null && epoch >= range.rangeEnd && epoch <= currentEpoch;
      })
      .slice(-parameters.postRangeLookbackBars);
    if (postRangeCandles.length < 2) {
      return buildNoSignal({
        reasonCode: 'NO_POST_RANGE_CANDLES',
        reason: 'Not enough post-opening-range candles for US30 probability range scalp',
        status: 'NO_SETUP',
        parameters,
        debug: { postRangeCandles: postRangeCandles.length, range },
      });
    }

    const recentStructure = entryCandles.slice(-(parameters.recentStructureLookbackBars + 1), -1);
    const higherTrend = buildHigherTrend(higherCandles, parameters);
    const buyAssessment = evaluateSideProbability({
      side: 'BUY',
      currentBar,
      entryCandles,
      postRangeCandles,
      recentStructure,
      range,
      vwap,
      atr,
      atrRatio,
      higherTrend,
      parameters,
    });
    const sellAssessment = evaluateSideProbability({
      side: 'SELL',
      currentBar,
      entryCandles,
      postRangeCandles,
      recentStructure,
      range,
      vwap,
      atr,
      atrRatio,
      higherTrend,
      parameters,
    });

    const noTradeProbability = round(clamp(1 - Math.max(buyAssessment.probability, sellAssessment.probability), 0, 1), 4);
    const baseDebug = {
      scope,
      symbol,
      currentUtcHour,
      sessionRanges,
      range: {
        high: round(range.high, 5),
        low: round(range.low, 5),
        mid: round(range.mid, 5),
        height: round(range.height, 5),
        candles: range.candles,
      },
      atr,
      longAtr,
      atrRatio,
      vwap,
      spreadInfo,
      higherTrend,
      buyAssessment,
      sellAssessment,
      noTradeProbability,
      parameters: cloneValue(parameters),
    };

    if (context.openPosition) {
      const openSide = String(context.openPosition.side || context.openPosition.type || '').toUpperCase().includes('SELL') ? 'SELL' : 'BUY';
      const currentAssessment = openSide === 'BUY' ? buyAssessment : sellAssessment;
      const oppositeAssessment = openSide === 'BUY' ? sellAssessment : buyAssessment;
      if (
        parameters.enableProbabilityReversalExit
        && (
        currentAssessment.probability < parameters.exitProbabilityFloor
        || oppositeAssessment.probability - currentAssessment.probability >= parameters.exitProbabilityEdge
        )
      ) {
        return {
          signal: 'CLOSE',
          status: 'TRIGGERED',
          reason: 'US30 probability range scalp probability reversal exit',
          symbolCustomName: US30_PROBABILITY_RANGE_SCALPER_V1,
          symbol: 'US30',
          metadata: {
            source: 'symbolCustom',
            symbolCustomName: US30_PROBABILITY_RANGE_SCALPER_V1,
            logicName: US30_PROBABILITY_RANGE_SCALPER_V1,
            setupType: 'us30_probability_range_scalper',
            exitRule: 'PROBABILITY_REVERSAL',
            openSide,
            buyProbability: buyAssessment.probability,
            sellProbability: sellAssessment.probability,
            noTradeProbability,
          },
        };
      }
      return buildNoSignal({
        reasonCode: 'OPEN_POSITION_MANAGED',
        reason: 'Open US30 probability range scalp position is managed by SL/TP, time stop, delayed breakeven, and probability reversal guard',
        status: 'NO_SETUP',
        parameters,
        debug: baseDebug,
      });
    }

    const buyEdge = buyAssessment.probability - sellAssessment.probability;
    const sellEdge = sellAssessment.probability - buyAssessment.probability;
    const candidates = [];
    if (parameters.enableBuy) {
      const tpDistance = resolveTargetDistance('BUY', close, atr, buyAssessment, range, parameters);
      candidates.push({
        side: 'BUY',
        assessment: buyAssessment,
        edge: buyEdge,
        costAdjustedMinProbability: calculateCostAdjustedMinProbability(parameters, spreadInfo, tpDistance),
      });
    }
    if (parameters.enableSell) {
      const tpDistance = resolveTargetDistance('SELL', close, atr, sellAssessment, range, parameters);
      candidates.push({
        side: 'SELL',
        assessment: sellAssessment,
        edge: sellEdge,
        costAdjustedMinProbability: calculateCostAdjustedMinProbability(parameters, spreadInfo, tpDistance),
      });
    }
    const passedCandidates = candidates
      .filter((candidate) => candidate.assessment.passedCore
        && candidate.assessment.probability >= candidate.assessment.requiredProbability
        && candidate.assessment.probability >= candidate.costAdjustedMinProbability
        && candidate.edge >= parameters.minProbabilityEdge)
      .sort((left, right) => {
        if (right.assessment.probability !== left.assessment.probability) return right.assessment.probability - left.assessment.probability;
        return right.edge - left.edge;
      });

    if (!passedCandidates.length) {
      const best = candidates.sort((left, right) => right.assessment.probability - left.assessment.probability)[0] || null;
      return buildNoSignal({
        reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
        reason: 'No US30 side has enough structure-confirmed, cost-adjusted probability edge over the opposite side',
        status: 'NO_SETUP',
        side: best?.side || null,
        parameters,
        debug: {
          ...baseDebug,
          bestSide: best?.side || null,
          bestProbability: best?.assessment?.probability || null,
          bestModel: best?.assessment?.model || null,
          bestPassedCore: best?.assessment?.passedCore || false,
          probabilityEdge: round(best?.edge, 4),
          requiredProbability: best?.assessment?.requiredProbability || null,
          costAdjustedMinProbability: best?.costAdjustedMinProbability || null,
          minProbabilityEdge: parameters.minProbabilityEdge,
        },
      });
    }

    const best = passedCandidates[0];
    return buildSignal({
      side: best.side,
      currentBar,
      atr,
      range,
      vwap,
      parameters,
      buyAssessment,
      sellAssessment,
      spreadInfo,
      higherTrend,
      costAdjustedMinProbability: best.costAdjustedMinProbability,
      debug: {
        ...baseDebug,
        selectedSide: best.side,
        selectedModel: best.assessment.model,
        probabilityEdge: round(best.edge, 4),
      },
    });
  }
}

Us30ProbabilityRangeScalperV1.US30_PROBABILITY_RANGE_SCALPER_V1 = US30_PROBABILITY_RANGE_SCALPER_V1;
Us30ProbabilityRangeScalperV1.US30_PROBABILITY_RANGE_SCALPER_V1_VERSION = US30_PROBABILITY_RANGE_SCALPER_V1_VERSION;
Us30ProbabilityRangeScalperV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
Us30ProbabilityRangeScalperV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
Us30ProbabilityRangeScalperV1.DEFAULT_TARGET_BUCKET_RULES = DEFAULT_TARGET_BUCKET_RULES;
Us30ProbabilityRangeScalperV1.normalizeParameters = normalizeParameters;
Us30ProbabilityRangeScalperV1.calculateAtrSeries = calculateAtrSeries;
Us30ProbabilityRangeScalperV1.calculateEmaSeries = calculateEmaSeries;
Us30ProbabilityRangeScalperV1.evaluateSideProbability = evaluateSideProbability;

module.exports = Us30ProbabilityRangeScalperV1;
module.exports.US30_PROBABILITY_RANGE_SCALPER_V1 = US30_PROBABILITY_RANGE_SCALPER_V1;
module.exports.US30_PROBABILITY_RANGE_SCALPER_V1_VERSION = US30_PROBABILITY_RANGE_SCALPER_V1_VERSION;
module.exports.DEFAULT_TARGET_BUCKET_RULES = DEFAULT_TARGET_BUCKET_RULES;
