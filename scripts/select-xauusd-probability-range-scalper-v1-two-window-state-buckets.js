const fs = require('fs');
const path = require('path');

const INPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-two-window-diagnostic.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-two-window-state-search.json');
const TARGETS = Object.freeze({
  targetYear: { minTrades: 360, minWinRate: 0.65, minProfitFactorExclusive: 1.65 },
  twoYear: { minTrades: 720, minWinRate: 0.65, minProfitFactorExclusive: 1.65 },
});
const PROJECTIONS = Object.freeze([
  'parent',
  'parentAtr',
  'parentVwap',
  'parentMomentum',
  'parentAtrVwap',
  'parentAtrMomentum',
  'parentVwapMomentum',
]);
const POPULATION_SIZE = 1200;
const ELITE_SIZE = 180;
const GENERATIONS = 240;
const TOP_CANDIDATES_PER_PROJECTION = 30;

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function createRandom(seed = 0x5a17c0de) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function getSummary(stats) {
  const trades = stats.trades;
  const grossLoss = stats.grossLoss;
  return {
    trades,
    wins: stats.wins,
    losses: stats.losses,
    winRate: trades > 0 ? stats.wins / trades : 0,
    profitFactor: grossLoss > 0 ? stats.grossWin / grossLoss : 0,
    grossWin: stats.grossWin,
    grossLoss,
    netPnl: stats.grossWin - grossLoss,
  };
}

function addStats(total, group) {
  total.trades += Number(group?.trades) || 0;
  total.wins += Number(group?.wins) || 0;
  total.losses += Number(group?.losses) || 0;
  total.grossWin += Number(group?.grossWin) || 0;
  total.grossLoss += Number(group?.grossLoss) || 0;
}

function buildGroupMap(groups = []) {
  return new Map(groups.map((group) => [group.key, group]));
}

function buildGroups(report, projection) {
  const targetMap = buildGroupMap(report.results.targetYear.diagnostics[projection]);
  const twoYearMap = buildGroupMap(report.results.twoYear.diagnostics[projection]);
  const keys = [...new Set([...targetMap.keys(), ...twoYearMap.keys()])].sort();
  return keys.map((key) => ({
    key,
    targetYear: targetMap.get(key) || {},
    twoYear: twoYearMap.get(key) || {},
  })).filter((group) => Number(group.twoYear.trades) >= 4 && Number(group.targetYear.trades) >= 1);
}

function toRule(projection, key) {
  const parts = String(key || '').split('|');
  const builders = {
    parent: () => [...parts, '*', '*', '*'],
    parentAtr: () => [...parts, '*', '*'],
    parentVwap: () => [parts[0], parts[1], parts[2], '*', parts[3], '*'],
    parentMomentum: () => [parts[0], parts[1], parts[2], '*', '*', parts[3]],
    parentAtrVwap: () => [...parts, '*'],
    parentAtrMomentum: () => [parts[0], parts[1], parts[2], parts[3], '*', parts[4]],
    parentVwapMomentum: () => [parts[0], parts[1], parts[2], '*', parts[3], parts[4]],
  };
  return builders[projection]?.().join('|') || null;
}

function summarizeSelection(groups, selectedIndexes) {
  const totals = {
    targetYear: { trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0 },
    twoYear: { trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0 },
  };
  selectedIndexes.forEach((index) => {
    addStats(totals.targetYear, groups[index].targetYear);
    addStats(totals.twoYear, groups[index].twoYear);
  });
  return {
    targetYear: getSummary(totals.targetYear),
    twoYear: getSummary(totals.twoYear),
  };
}

function metricRatios(summary) {
  return [
    summary.targetYear.trades / TARGETS.targetYear.minTrades,
    summary.targetYear.winRate / TARGETS.targetYear.minWinRate,
    summary.targetYear.profitFactor / TARGETS.targetYear.minProfitFactorExclusive,
    summary.twoYear.trades / TARGETS.twoYear.minTrades,
    summary.twoYear.winRate / TARGETS.twoYear.minWinRate,
    summary.twoYear.profitFactor / TARGETS.twoYear.minProfitFactorExclusive,
  ];
}

function passes(summary) {
  return summary.targetYear.trades >= TARGETS.targetYear.minTrades
    && summary.targetYear.winRate >= TARGETS.targetYear.minWinRate
    && summary.targetYear.profitFactor > TARGETS.targetYear.minProfitFactorExclusive
    && summary.twoYear.trades >= TARGETS.twoYear.minTrades
    && summary.twoYear.winRate >= TARGETS.twoYear.minWinRate
    && summary.twoYear.profitFactor > TARGETS.twoYear.minProfitFactorExclusive;
}

function evaluate(groups, bits) {
  const selectedIndexes = [];
  bits.forEach((selected, index) => {
    if (selected) selectedIndexes.push(index);
  });
  const summary = summarizeSelection(groups, selectedIndexes);
  const ratios = metricRatios(summary);
  const minimumRatio = Math.min(...ratios);
  const deficit = ratios.reduce((sum, ratio) => sum + (ratio < 1 ? (1 - ratio) ** 2 : 0), 0);
  const averageRatio = ratios.reduce((sum, ratio) => sum + Math.min(ratio, 1.25), 0) / ratios.length;
  const supportPenalty = selectedIndexes.reduce((sum, index) => {
    const group = groups[index];
    const targetSupport = Number(group.targetYear.trades) || 0;
    const twoYearSupport = Number(group.twoYear.trades) || 0;
    return sum + (targetSupport < 5 ? (5 - targetSupport) * 0.001 : 0)
      + (twoYearSupport < 10 ? (10 - twoYearSupport) * 0.0005 : 0);
  }, 0);
  return {
    bits,
    selectedIndexes,
    summary,
    targetPassed: passes(summary),
    minimumRatio,
    score: (minimumRatio * 1000) - (deficit * 400) + (averageRatio * 10) - supportPenalty - (selectedIndexes.length * 0.0001),
  };
}

function signature(bits) {
  return bits.map((selected) => (selected ? '1' : '0')).join('');
}

function mutate(bits, random, mutationRate = null) {
  const rate = mutationRate ?? Math.max(1 / bits.length, 0.018);
  const next = bits.map((selected) => (random() < rate ? !selected : selected));
  if (signature(next) === signature(bits)) {
    const index = Math.floor(random() * bits.length);
    next[index] = !next[index];
  }
  return next;
}

function crossover(left, right, random) {
  return left.map((selected, index) => (random() < 0.5 ? selected : right[index]));
}

function seedPopulation(groups, random) {
  const population = [];
  population.push(groups.map(() => true));
  for (let index = 0; index < POPULATION_SIZE - 1; index += 1) {
    const inclusion = 0.45 + (random() * 0.5);
    population.push(groups.map((group) => {
      const target = group.targetYear;
      const twoYear = group.twoYear;
      const targetQuality = ((Number(target.winRate) || 0) / 0.65) + ((Number(target.profitFactor) || 0) / 1.65);
      const twoQuality = ((Number(twoYear.winRate) || 0) / 0.65) + ((Number(twoYear.profitFactor) || 0) / 1.65);
      const qualityBias = Math.max(-0.2, Math.min(0.2, ((targetQuality + twoQuality) / 4) - 1));
      return random() < Math.max(0.15, Math.min(0.98, inclusion + qualityBias));
    }));
  }
  return population;
}

function searchProjection(report, projection, seedOffset) {
  const groups = buildGroups(report, projection);
  const random = createRandom(0x5a17c0de + seedOffset);
  let population = seedPopulation(groups, random);
  const archive = new Map();

  for (let generation = 0; generation < GENERATIONS; generation += 1) {
    const evaluated = population.map((bits) => evaluate(groups, bits));
    evaluated.sort((left, right) => right.score - left.score);
    evaluated.slice(0, ELITE_SIZE).forEach((candidate) => {
      const key = signature(candidate.bits);
      const existing = archive.get(key);
      if (!existing || candidate.score > existing.score) archive.set(key, candidate);
    });
    const elite = evaluated.slice(0, ELITE_SIZE);
    const next = elite.slice(0, 30).map((candidate) => candidate.bits);
    while (next.length < POPULATION_SIZE) {
      const left = elite[Math.floor((random() ** 2) * elite.length)].bits;
      const right = elite[Math.floor((random() ** 2) * elite.length)].bits;
      next.push(mutate(crossover(left, right, random), random));
    }
    population = next;
  }

  const finalists = [...archive.values()]
    .sort((left, right) => {
      if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
      return right.score - left.score;
    })
    .slice(0, TOP_CANDIDATES_PER_PROJECTION)
    .map((candidate, rank) => ({
      rank: rank + 1,
      targetPassed: candidate.targetPassed,
      score: round(candidate.score),
      minimumRatio: round(candidate.minimumRatio),
      ruleCount: candidate.selectedIndexes.length,
      rules: candidate.selectedIndexes.map((index) => toRule(projection, groups[index].key)).filter(Boolean).sort(),
      groupKeys: candidate.selectedIndexes.map((index) => groups[index].key).sort(),
      approximate: {
        targetYear: Object.fromEntries(Object.entries(candidate.summary.targetYear).map(([key, value]) => [key, round(value)])),
        twoYear: Object.fromEntries(Object.entries(candidate.summary.twoYear).map(([key, value]) => [key, round(value)])),
      },
    }));
  return {
    projection,
    groupCount: groups.length,
    archivedCandidates: archive.size,
    approximatePassCount: [...archive.values()].filter((candidate) => candidate.targetPassed).length,
    finalists,
  };
}

function main() {
  const startedAt = Date.now();
  const report = JSON.parse(fs.readFileSync(INPUT_PATH, 'utf8'));
  const searches = PROJECTIONS.map((projection, index) => searchProjection(report, projection, index * 7919));
  searches.forEach((search) => {
    const best = search.finalists[0];
    console.log(`[XAU PRS state search] ${search.projection}: ${search.approximatePassCount} passing archive candidates; best ${best?.approximate.targetYear.trades || 0}/${best?.approximate.twoYear.trades || 0} trades, WR ${best?.approximate.targetYear.winRate || 0}/${best?.approximate.twoYear.winRate || 0}, PF ${best?.approximate.targetYear.profitFactor || 0}/${best?.approximate.twoYear.profitFactor || 0}`);
  });
  const output = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'same_dataset_two_window_state_bucket_search',
    evidenceWarning: 'Both windows were visible to the search. Approximate summaries filter the all-parent baseline ledger and require full runner replay. Passing candidates are discovery evidence only.',
    sourceDiagnostic: path.relative(path.resolve(__dirname, '..'), INPUT_PATH).replaceAll('\\', '/'),
    targets: TARGETS,
    algorithm: {
      type: 'deterministic_genetic_subset_search',
      populationSize: POPULATION_SIZE,
      eliteSize: ELITE_SIZE,
      generations: GENERATIONS,
      projections: PROJECTIONS,
    },
    searches,
  };
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, elapsedSeconds: output.elapsedSeconds }, null, 2));
}

main();
