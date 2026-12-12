import {
  Agent,
  CellType,
  EvacuationSample,
  GRID_HEIGHT,
  GRID_SIZE,
  GRID_WIDTH,
  GridState,
  HazardMode,
  RoutingMode,
  ScenarioDefinition,
  SimulationParams,
  StageTelemetry,
} from './types.ts';
import { SeededRNG } from './prng.ts';
import {
  countOpenExitCells,
  injectHazardAt,
  stepHazardCA,
  toggleExitAt,
} from './hazardCA.ts';
import { DynamicRouter } from './dynamicRouter.ts';
import {
  computeCompositePotential,
  stepCrowdAgents,
  updateCrowdDensity,
} from './pefCrowd.ts';
import { createGridStateFromScenario, isEvacuationSink } from '../scenarios/schema.ts';

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export class SimulationInstance {
  readonly scenario: ScenarioDefinition;
  readonly routingMode: RoutingMode;
  readonly grid: GridState;
  readonly agents: Agent[];
  readonly params: SimulationParams;
  readonly router = new DynamicRouter();
  readonly staticDistField = new Float32Array(GRID_SIZE);
  readonly dynamicDistField = new Float32Array(GRID_SIZE);
  readonly phiField = new Float32Array(GRID_SIZE);
  readonly curveHistory: EvacuationSample[] = [];

  private rng: SeededRNG;
  private orderBuffer: Int32Array;
  private dirtyRoute = true;

  tick = 0;
  evacuatedCount = 0;
  trappedCount = 0;
  t95Tick: number | null = null;
  t100Tick: number | null = null;
  peakBottleneckDensity = 0;
  lastTelemetry: StageTelemetry;

  constructor(
    scenario: ScenarioDefinition,
    routingMode: RoutingMode,
    seed: number,
    paramsOverride?: Partial<SimulationParams>,
    precomputedSpawns?: { x: number; y: number; speed: number; reactionDelay: number }[],
    forcedIgnitions?: { x: number; y: number; intensity: number }[]
  ) {
    this.scenario = scenario;
    this.routingMode = routingMode;
    this.params = { ...scenario.defaultParams, ...paramsOverride };
    this.params.agentCount = Math.max(50, Math.min(400, Math.round(this.params.agentCount)));
    this.rng = new SeededRNG(seed);
    this.grid = createGridStateFromScenario(scenario);

    if (forcedIgnitions && forcedIgnitions.length > 0) {
      // Replace initial point hazards with trial-specific ignition points while preserving river inflow
      this.grid.hazard.fill(0);
      if (scenario.inflowEdges) {
        for (const inf of scenario.inflowEdges) {
          const idx = inf.y * GRID_WIDTH + inf.x;
          if (this.grid.cellType[idx] !== CellType.WALL) {
            this.grid.hazard[idx] = Math.max(this.grid.hazard[idx], Math.min(1, inf.intensity * 2));
          }
        }
      }
      for (const ig of forcedIgnitions) {
        injectHazardAt(this.grid, ig.x, ig.y, scenario.hazardMode, 1);
        const idx = ig.y * GRID_WIDTH + ig.x;
        if (this.grid.cellType[idx] !== CellType.WALL) {
          this.grid.hazard[idx] = Math.max(0, Math.min(1, ig.intensity));
        }
      }
    }

    // Compute baseline static distance field once at t = 0 (lambda = 0, mu = 0)
    const staticField = this.router.computeField(this.grid, this.params, {
      ignoreDynamicWeights: true,
      ignoreClosedAndHazard: true,
    });
    this.staticDistField.set(staticField);

    // Initialize agents (identical spawn positions/attributes when given precomputedSpawns)
    const spawns = precomputedSpawns ?? generateAgentSpawns(this.grid, this.params.agentCount, seed);
    this.agents = spawns.map((sp, id) => {
      const idx = sp.y * GRID_WIDTH + sp.x;
      this.grid.crowdCount[idx]++;
      return {
        id,
        x: sp.x,
        y: sp.y,
        prevX: sp.x,
        prevY: sp.y,
        speed: sp.speed,
        moveBudget: 0,
        reactionDelay: sp.reactionDelay,
        status: 'active',
        evacuatedAtTick: null,
        lastStepTick: 0,
        congested: false,
      };
    });
    this.orderBuffer = new Int32Array(this.agents.length);

    // Initial density & routing setup
    const peak0 = updateCrowdDensity(this.grid, this.agents);
    this.peakBottleneckDensity = peak0;
    const t3Start = nowMs();
    if (this.routingMode === 'dynamic') {
      const dyn = this.router.computeField(this.grid, this.params);
      this.dynamicDistField.set(dyn);
    } else {
      this.dynamicDistField.set(this.staticDistField);
    }
    const t3Ms = nowMs() - t3Start;
    this.dirtyRoute = false;

    computeCompositePotential(
      this.grid,
      this.routingMode === 'dynamic' ? this.dynamicDistField : this.staticDistField,
      this.params,
      this.phiField,
      this.routingMode
    );

    this.lastTelemetry = {
      tick: 0,
      stage1Ms: 0,
      stage2Ms: 0,
      stage3Ms: t3Ms,
      totalTickMs: t3Ms,
      activeCount: this.agents.length,
      evacuatedCount: 0,
      trappedCount: 0,
      totalAgents: this.agents.length,
      evacuationRatePct: 0,
      t95Tick: null,
      t100Tick: null,
      peakBottleneckDensity: peak0,
      meanHazardExposure: 0,
      reroutedThisTick: true,
      openExitCells: countOpenExitCells(this.grid),
    };
    this.curveHistory.push({
      tick: 0,
      evacuatedPct: 0,
      trappedPct: 0,
      peakDensity: peak0,
    });
  }

  get hazardMode(): HazardMode {
    return this.scenario.hazardMode;
  }

  get isComplete(): boolean {
    return this.evacuatedCount + this.trappedCount >= this.agents.length;
  }

  updateParams(next: Partial<SimulationParams>): void {
    Object.assign(this.params, next);
    this.dirtyRoute = true;
  }

  /** Judge tap hazard injection triggers Stage 3 re-route on the very next/current tick. */
  applyJudgeHazard(x: number, y: number, radius = 1): boolean {
    const changed = injectHazardAt(this.grid, x, y, this.scenario.hazardMode, radius);
    if (changed) {
      this.dirtyRoute = true;
      if (this.routingMode === 'dynamic') {
        const t3Start = nowMs();
        const dyn = this.router.computeField(this.grid, this.params);
        this.dynamicDistField.set(dyn);
        computeCompositePotential(
          this.grid,
          this.dynamicDistField,
          this.params,
          this.phiField,
          'dynamic'
        );
        const t3Ms = nowMs() - t3Start;
        this.lastTelemetry = {
          ...this.lastTelemetry,
          stage3Ms: t3Ms,
          reroutedThisTick: true,
        };
        this.dirtyRoute = false;
      }
    }
    return changed;
  }

  /** Judge tap exit toggle triggers immediate Stage 3 re-route. */
  applyJudgeExitToggle(x: number, y: number): boolean | null {
    const res = toggleExitAt(this.grid, x, y);
    if (res !== null) {
      this.dirtyRoute = true;
      if (this.routingMode === 'dynamic') {
        const t3Start = nowMs();
        const dyn = this.router.computeField(this.grid, this.params);
        this.dynamicDistField.set(dyn);
        computeCompositePotential(
          this.grid,
          this.dynamicDistField,
          this.params,
          this.phiField,
          'dynamic'
        );
        const t3Ms = nowMs() - t3Start;
        this.lastTelemetry = {
          ...this.lastTelemetry,
          stage3Ms: t3Ms,
          reroutedThisTick: true,
          openExitCells: countOpenExitCells(this.grid),
        };
        this.dirtyRoute = false;
      } else {
        this.lastTelemetry = {
          ...this.lastTelemetry,
          openExitCells: countOpenExitCells(this.grid),
        };
      }
    }
    return res;
  }

  step(): StageTelemetry {
    const tickStart = nowMs();
    this.tick++;

    // STAGE 1: Cellular Automata Hazard Spread
    const s1Start = nowMs();
    stepHazardCA(this.grid, this.scenario.hazardMode, this.params);
    const stage1Ms = nowMs() - s1Start;

    // STAGE 3: Time-Dependent Dynamic Dijkstra (every k ticks or immediate on judge tap)
    let stage3Ms = 0;
    let reroutedThisTick = false;
    const interval = Math.max(1, Math.round(this.params.rerouteInterval));
    if (
      this.routingMode === 'dynamic' &&
      (this.dirtyRoute || this.tick % interval === 0)
    ) {
      const s3Start = nowMs();
      const dyn = this.router.computeField(this.grid, this.params);
      this.dynamicDistField.set(dyn);
      stage3Ms = nowMs() - s3Start;
      reroutedThisTick = true;
      this.dirtyRoute = false;
    }

    // STAGE 2: Composite Potential Energy Field + 8-Directional Crowd Stepping
    const s2Start = nowMs();
    const activeExitField =
      this.routingMode === 'dynamic' ? this.dynamicDistField : this.staticDistField;
    computeCompositePotential(
      this.grid,
      activeExitField,
      this.params,
      this.phiField,
      this.routingMode
    );

    const { evacuatedThisTick, trappedThisTick, meanHazard } = stepCrowdAgents(
      this.grid,
      this.agents,
      this.phiField,
      this.params,
      this.routingMode,
      this.tick,
      this.rng,
      this.orderBuffer
    );

    this.evacuatedCount += evacuatedThisTick;
    this.trappedCount += trappedThisTick;

    const currentPeakDensity = updateCrowdDensity(this.grid, this.agents);
    if (currentPeakDensity > this.peakBottleneckDensity) {
      this.peakBottleneckDensity = currentPeakDensity;
    }
    const stage2Ms = nowMs() - s2Start;

    const totalAgents = this.agents.length;
    const evacPct = totalAgents > 0 ? (this.evacuatedCount / totalAgents) * 100 : 100;
    const trappedPct = totalAgents > 0 ? (this.trappedCount / totalAgents) * 100 : 0;

    if (this.t95Tick === null && evacPct >= 95) {
      this.t95Tick = this.tick;
    }
    if (this.t100Tick === null && this.evacuatedCount >= totalAgents) {
      this.t100Tick = this.tick;
    }

    const totalTickMs = nowMs() - tickStart;
    this.lastTelemetry = {
      tick: this.tick,
      stage1Ms,
      stage2Ms,
      stage3Ms,
      totalTickMs,
      activeCount: totalAgents - this.evacuatedCount - this.trappedCount,
      evacuatedCount: this.evacuatedCount,
      trappedCount: this.trappedCount,
      totalAgents,
      evacuationRatePct: evacPct,
      t95Tick: this.t95Tick,
      t100Tick: this.t100Tick,
      peakBottleneckDensity: this.peakBottleneckDensity,
      meanHazardExposure: meanHazard,
      reroutedThisTick,
      openExitCells: countOpenExitCells(this.grid),
    };

    this.curveHistory.push({
      tick: this.tick,
      evacuatedPct: evacPct,
      trappedPct,
      peakDensity: currentPeakDensity,
    });

    return this.lastTelemetry;
  }
}

/**
 * Generates deterministic initial agent spawns on safe walkable FLOOR/ROAD cells
 * at least minExitDistance away from exits so routes are non-trivial and identical
 * across Static Baseline vs BASICs Dynamic comparisons.
 */
export function generateAgentSpawns(
  grid: GridState,
  agentCount: number,
  seed: number,
  minExitDistance = 4
): { x: number; y: number; speed: number; reactionDelay: number }[] {
  const rng = new SeededRNG(seed ^ 0x9e3779b9);

  // Compute unweighted BFS distance from exits to avoid spawning directly on top of exit thresholds
  const exitDist = new Int16Array(GRID_SIZE);
  exitDist.fill(-1);
  const q = new Int32Array(GRID_SIZE);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (isEvacuationSink(grid.cellType[i])) {
      exitDist[i] = 0;
      q[tail++] = i;
    }
  }
  while (head < tail) {
    const cur = q[head++];
    const cx = cur % GRID_WIDTH;
    const cy = (cur - cx) / GRID_WIDTH;
    const d = exitDist[cur] + 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        const nIdx = ny * GRID_WIDTH + nx;
        if (grid.cellType[nIdx] === CellType.WALL || exitDist[nIdx] !== -1) continue;
        exitDist[nIdx] = d;
        q[tail++] = nIdx;
      }
    }
  }

  const primaryCandidates: number[] = [];
  const fallbackCandidates: number[] = [];

  for (let i = 0; i < GRID_SIZE; i++) {
    const t = grid.cellType[i];
    if (t !== CellType.FLOOR && t !== CellType.ROAD) continue;
    if (grid.hazard[i] >= 0.3) continue;
    if (exitDist[i] < 0) continue; // unreachable cell
    if (exitDist[i] >= minExitDistance) {
      primaryCandidates.push(i);
    } else if (exitDist[i] >= 2) {
      fallbackCandidates.push(i);
    }
  }

  rng.shuffle(primaryCandidates);
  rng.shuffle(fallbackCandidates);
  const pool = primaryCandidates.concat(fallbackCandidates);

  const count = Math.min(agentCount, pool.length);
  const spawns: { x: number; y: number; speed: number; reactionDelay: number }[] = [];
  for (let i = 0; i < count; i++) {
    const idx = pool[i];
    const x = idx % GRID_WIDTH;
    const y = (idx - x) / GRID_WIDTH;
    spawns.push({
      x,
      y,
      speed: rng.nextRange(0.85, 1.15),
      reactionDelay: rng.nextInt(0, 5),
    });
  }
  return spawns;
}
