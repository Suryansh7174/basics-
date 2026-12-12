import {
  CellType,
  GRID_HEIGHT,
  GRID_WIDTH,
  HazardPoint,
  ModeSummaryStats,
  MonteCarloResult,
  RoutingMode,
  ScenarioDefinition,
  SimulationParams,
  TrialResult,
} from './types.ts';
import { SeededRNG } from './prng.ts';
import { SimulationInstance, generateAgentSpawns } from './simulation.ts';
import { createGridStateFromScenario } from '../scenarios/schema.ts';

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export interface MonteCarloOptions {
  trialsCount: number;
  baseSeed?: number;
  paramsOverride?: Partial<SimulationParams>;
  maxTicks?: number;
  onProgress?: (completed: number, total: number) => void;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function summarizeMode(trials: TrialResult[], mode: RoutingMode): ModeSummaryStats {
  const subset = trials.filter((t) => t.mode === mode);
  const n = subset.length || 1;
  const t95Sorted = subset.map((t) => t.t95Ticks).sort((a, b) => a - b);

  let sumT95 = 0;
  let sumT100 = 0;
  let sumRate = 0;
  let sumTrapped = 0;
  let sumDensity = 0;
  let sumS1 = 0;
  let sumS2 = 0;
  let sumS3 = 0;

  for (const r of subset) {
    sumT95 += r.t95Ticks;
    sumT100 += r.t100Ticks;
    sumRate += r.safeEvacRatePct;
    sumTrapped += r.trappedCount;
    sumDensity += r.peakBottleneckDensity;
    sumS1 += r.meanStage1Ms;
    sumS2 += r.meanStage2Ms;
    sumS3 += r.meanStage3Ms;
  }

  return {
    mode,
    trials: subset.length,
    meanT95: sumT95 / n,
    medianT95: percentile(t95Sorted, 0.5),
    p95T95: percentile(t95Sorted, 0.95),
    meanT100: sumT100 / n,
    meanSafeEvacRatePct: sumRate / n,
    meanTrappedCount: sumTrapped / n,
    meanPeakDensity: sumDensity / n,
    meanStage1Ms: sumS1 / n,
    meanStage2Ms: sumS2 / n,
    meanStage3Ms: sumS3 / n,
  };
}

function pickTrialIgnitions(
  scenario: ScenarioDefinition,
  rng: SeededRNG
): HazardPoint[] {
  const zones = scenario.ignitionZones;
  if (zones && zones.length > 0) {
    const picked = zones[rng.nextInt(0, zones.length - 1)];
    const jitterX = Math.max(1, Math.min(GRID_WIDTH - 2, picked.x + rng.nextInt(-1, 1)));
    const jitterY = Math.max(1, Math.min(GRID_HEIGHT - 2, picked.y + rng.nextInt(-1, 1)));
    return [{ x: jitterX, y: jitterY, intensity: rng.nextRange(0.85, 1.0) }];
  }

  // Fallback: jitter existing initialHazards slightly
  return scenario.initialHazards.map((h) => ({
    x: Math.max(1, Math.min(GRID_WIDTH - 2, h.x + rng.nextInt(-2, 2))),
    y: Math.max(1, Math.min(GRID_HEIGHT - 2, h.y + rng.nextInt(-2, 2))),
    intensity: Math.max(0.7, Math.min(1.0, h.intensity)),
  }));
}

function runSingleModeTrial(
  scenario: ScenarioDefinition,
  mode: RoutingMode,
  trialIndex: number,
  seed: number,
  params: SimulationParams,
  spawns: { x: number; y: number; speed: number; reactionDelay: number }[],
  ignitions: HazardPoint[],
  maxTicks: number
): TrialResult {
  const sim = new SimulationInstance(
    scenario,
    mode,
    seed,
    params,
    spawns,
    ignitions
  );

  let s1Total = 0;
  let s2Total = 0;
  let s3Total = 0;
  let ticksRun = 0;

  while (ticksRun < maxTicks && !sim.isComplete) {
    const tel = sim.step();
    s1Total += tel.stage1Ms;
    s2Total += tel.stage2Ms;
    s3Total += tel.stage3Ms;
    ticksRun++;
  }

  const denom = Math.max(1, ticksRun);
  const totalAgents = sim.agents.length;
  const safeRate = totalAgents > 0 ? (sim.evacuatedCount / totalAgents) * 100 : 100;

  return {
    trial: trialIndex + 1,
    seed,
    scenarioId: scenario.id,
    mode,
    agentsTotal: totalAgents,
    evacuatedCount: sim.evacuatedCount,
    trappedCount: sim.trappedCount,
    safeEvacRatePct: safeRate,
    t95Ticks: sim.t95Tick ?? maxTicks,
    t100Ticks: sim.t100Tick ?? maxTicks,
    reached95: sim.t95Tick !== null,
    reached100: sim.t100Tick !== null,
    peakBottleneckDensity: sim.peakBottleneckDensity,
    meanStage1Ms: s1Total / denom,
    meanStage2Ms: s2Total / denom,
    meanStage3Ms: s3Total / denom,
  };
}

export function runMonteCarloSimulation(
  scenario: ScenarioDefinition,
  options: MonteCarloOptions
): MonteCarloResult {
  const start = nowMs();
  const trialsCount = Math.max(1, Math.round(options.trialsCount));
  const baseSeed = options.baseSeed ?? 202607;
  const params: SimulationParams = {
    ...scenario.defaultParams,
    ...options.paramsOverride,
  };
  params.agentCount = Math.max(50, Math.min(400, Math.round(params.agentCount)));
  const maxTicks = options.maxTicks ?? scenario.maxTicks ?? 320;

  const baseGrid = createGridStateFromScenario(scenario);
  const trials: TrialResult[] = [];

  for (let i = 0; i < trialsCount; i++) {
    const seed = (baseSeed + i * 7919) >>> 0;
    const trialRng = new SeededRNG(seed ^ 0x517cc1b7);
    const ignitions = pickTrialIgnitions(scenario, trialRng);

    // Ensure spawns avoid the trial's ignition cells
    const trialGrid = createGridStateFromScenario(scenario);
    for (const ig of ignitions) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = ig.x + dx;
          const ny = ig.y + dy;
          if (nx >= 0 && nx < GRID_WIDTH && ny >= 0 && ny < GRID_HEIGHT) {
            const idx = ny * GRID_WIDTH + nx;
            if (trialGrid.cellType[idx] !== CellType.WALL) {
              trialGrid.hazard[idx] = Math.max(trialGrid.hazard[idx], ig.intensity);
            }
          }
        }
      }
    }
    const spawns = generateAgentSpawns(
      trialGrid.hazard.some((h) => h >= 0.3) ? trialGrid : baseGrid,
      params.agentCount,
      seed
    );

    const staticRes = runSingleModeTrial(
      scenario,
      'static',
      i,
      seed,
      params,
      spawns,
      ignitions,
      maxTicks
    );
    const dynamicRes = runSingleModeTrial(
      scenario,
      'dynamic',
      i,
      seed,
      params,
      spawns,
      ignitions,
      maxTicks
    );

    trials.push(staticRes, dynamicRes);

    if (options.onProgress) {
      options.onProgress(i + 1, trialsCount);
    }
  }

  const staticSummary = summarizeMode(trials, 'static');
  const dynamicSummary = summarizeMode(trials, 'dynamic');

  const t95Reduction =
    staticSummary.meanT95 > 0
      ? ((staticSummary.meanT95 - dynamicSummary.meanT95) / staticSummary.meanT95) * 100
      : 0;
  const t100Reduction =
    staticSummary.meanT100 > 0
      ? ((staticSummary.meanT100 - dynamicSummary.meanT100) / staticSummary.meanT100) * 100
      : 0;
  const trappedReduction =
    staticSummary.meanTrappedCount > 0
      ? ((staticSummary.meanTrappedCount - dynamicSummary.meanTrappedCount) /
          staticSummary.meanTrappedCount) *
        100
      : 0;
  const densityReduction =
    staticSummary.meanPeakDensity > 0
      ? ((staticSummary.meanPeakDensity - dynamicSummary.meanPeakDensity) /
          staticSummary.meanPeakDensity) *
        100
      : 0;

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    hazardMode: scenario.hazardMode,
    trialsCount,
    baseSeed,
    params,
    staticSummary,
    dynamicSummary,
    t95TimeReductionPct: t95Reduction,
    t100TimeReductionPct: t100Reduction,
    trappedReductionPct: trappedReduction,
    densityReductionPct: densityReduction,
    trials,
    elapsedMs: nowMs() - start,
  };
}

export function trialsToCSV(results: MonteCarloResult[]): string {
  const header = [
    'scenario_id',
    'trial',
    'seed',
    'mode',
    'agents_total',
    'evacuated_count',
    'trapped_count',
    'safe_evac_rate_pct',
    't95_ticks',
    't100_ticks',
    'reached_95',
    'reached_100',
    'peak_bottleneck_density_agents_m2',
    'mean_stage1_ms',
    'mean_stage2_ms',
    'mean_stage3_ms',
  ].join(',');

  const lines = [header];
  for (const res of results) {
    for (const row of res.trials) {
      lines.push(
        [
          row.scenarioId,
          row.trial,
          row.seed,
          row.mode,
          row.agentsTotal,
          row.evacuatedCount,
          row.trappedCount,
          row.safeEvacRatePct.toFixed(2),
          row.t95Ticks,
          row.t100Ticks,
          row.reached95 ? 'true' : 'false',
          row.reached100 ? 'true' : 'false',
          row.peakBottleneckDensity.toFixed(4),
          row.meanStage1Ms.toFixed(4),
          row.meanStage2Ms.toFixed(4),
          row.meanStage3Ms.toFixed(4),
        ].join(',')
      );
    }
  }
  return lines.join('\n') + '\n';
}
