import fs from 'node:fs';
import path from 'node:path';
import { BUNDLED_SCENARIOS } from '../src/scenarios/index.ts';
import { runMonteCarloSimulation, trialsToCSV } from '../src/engine/monteCarlo.ts';
import { MonteCarloResult } from '../src/engine/types.ts';

const TRIALS = 100;
const BASE_SEED = 202627;

console.log(`BASICs Headless Monte Carlo Benchmark (${TRIALS} paired trials per scenario)`);
console.log('='.repeat(86));

const results: MonteCarloResult[] = [];
let hasNaN = false;
let allBeatBaseline = true;

for (const scenario of BUNDLED_SCENARIOS) {
  const res = runMonteCarloSimulation(scenario, {
    trialsCount: TRIALS,
    baseSeed: BASE_SEED,
  });
  results.push(res);

  for (const t of res.trials) {
    const vals = [
      t.safeEvacRatePct,
      t.t95Ticks,
      t.t100Ticks,
      t.peakBottleneckDensity,
      t.meanStage1Ms,
      t.meanStage2Ms,
      t.meanStage3Ms,
    ];
    if (vals.some((v) => !Number.isFinite(v))) {
      hasNaN = true;
    }
  }

  const beatsT95 = res.dynamicSummary.meanT95 < res.staticSummary.meanT95;
  const beatsTrapped = res.dynamicSummary.meanTrappedCount <= res.staticSummary.meanTrappedCount;
  if (!beatsT95 || !beatsTrapped) {
    allBeatBaseline = false;
  }

  console.log(`\nScenario: ${scenario.name} (${scenario.id}, mode=${scenario.hazardMode}, N=${scenario.defaultAgents})`);
  console.log(
    `  Static Baseline | T95=${res.staticSummary.meanT95.toFixed(1)} | T100=${res.staticSummary.meanT100.toFixed(1)} | Safe=${res.staticSummary.meanSafeEvacRatePct.toFixed(2)}% | Trapped=${res.staticSummary.meanTrappedCount.toFixed(2)} | PeakRho=${res.staticSummary.meanPeakDensity.toFixed(3)}/m^2`
  );
  console.log(
    `  BASICs Dynamic  | T95=${res.dynamicSummary.meanT95.toFixed(1)} | T100=${res.dynamicSummary.meanT100.toFixed(1)} | Safe=${res.dynamicSummary.meanSafeEvacRatePct.toFixed(2)}% | Trapped=${res.dynamicSummary.meanTrappedCount.toFixed(2)} | PeakRho=${res.dynamicSummary.meanPeakDensity.toFixed(3)}/m^2`
  );
  console.log(
    `  Delta vs Static | T95=${res.t95TimeReductionPct.toFixed(2)}% faster | Trapped=${res.trappedReductionPct.toFixed(2)}% fewer | Density=${res.densityReductionPct.toFixed(2)}% lower | Compute=${(res.dynamicSummary.meanStage1Ms + res.dynamicSummary.meanStage2Ms + res.dynamicSummary.meanStage3Ms).toFixed(3)} ms/tick`
  );
}

const csv = trialsToCSV(results);
const outPath = path.resolve(process.cwd(), 'benchmark_results.csv');
fs.writeFileSync(outPath, csv, 'utf8');

console.log('\n' + '='.repeat(86));
console.log(`Wrote ${results.reduce((acc, r) => acc + r.trials.length, 0)} rows to ${outPath}`);
console.log(`Zero NaN check: ${!hasNaN ? 'PASS' : 'FAIL'}`);
console.log(`Beats Static Baseline (T95 & Trapped): ${allBeatBaseline ? 'PASS' : 'FAIL'}`);

if (hasNaN || !allBeatBaseline) {
  process.exit(1);
}
