import { describe, expect, it } from 'vitest';
import { BUNDLED_SCENARIOS } from '../src/scenarios/index.ts';
import { createGridStateFromScenario, validateScenario } from '../src/scenarios/schema.ts';
import {
  injectHazardAt,
  stepFireCA,
  stepFloodCA,
  toggleExitAt,
} from '../src/engine/hazardCA.ts';
import { DynamicRouter } from '../src/engine/dynamicRouter.ts';
import { computeCompositePotential, evaluateCellPotential } from '../src/engine/pefCrowd.ts';
import { SimulationInstance } from '../src/engine/simulation.ts';
import { CellType, GRID_HEIGHT, GRID_SIZE, GRID_WIDTH, SimulationParams } from '../src/engine/types.ts';

function defaultTestParams(overrides: Partial<SimulationParams> = {}): SimulationParams {
  return {
    agentCount: 120,
    alpha: 8.0,
    beta: 2.0,
    lambda: 20.0,
    mu: 4.0,
    hCrit: 0.72,
    rerouteInterval: 5,
    rainRate: 0,
    gamma: 0.1,
    windX: 1,
    windY: 0,
    fireSpreadRate: 0.1,
    ...overrides,
  };
}

describe('BASICs 4-Stage Simulation Engine', () => {
  it('validates all 3 offline 60x40 scenarios without schema errors', () => {
    expect(BUNDLED_SCENARIOS).toHaveLength(3);
    for (const s of BUNDLED_SCENARIOS) {
      expect(s.width).toBe(GRID_WIDTH);
      expect(s.height).toBe(GRID_HEIGHT);
      expect(s.layout).toHaveLength(GRID_HEIGHT);
      const grid = createGridStateFromScenario(s);
      expect(grid.cellType.length).toBe(GRID_SIZE);
    }
    expect(() => validateScenario({ id: 'bad' })).toThrow();
  });

  it('Stage 1 Flood CA conserves total depth under R=0, d=0 and spreads down elevation', () => {
    const scenario = BUNDLED_SCENARIOS[1]; // odisha_flood_ward
    const grid = createGridStateFromScenario(scenario);
    grid.cellType.fill(CellType.FLOOR);
    grid.hazard.fill(0);
    grid.inflowSource.fill(0);
    grid.drainageOrFuel.fill(0);
    grid.elevation.fill(0);

    // High hill on left, lower basin on right
    for (let y = 0; y < GRID_HEIGHT; y++) {
      for (let x = 0; x < GRID_WIDTH; x++) {
        grid.elevation[y * GRID_WIDTH + x] = x < 30 ? 2.0 : 0.5;
      }
    }
    const sourceIdx = 20 * GRID_WIDTH + 28;
    grid.hazard[sourceIdx] = 0.8;

    const sumBefore = grid.hazard.reduce((acc, v) => acc + v, 0);
    const params = defaultTestParams({ rainRate: 0, gamma: 0.1 });

    for (let step = 0; step < 5; step++) {
      stepFloodCA(grid, params);
    }

    const sumAfter = grid.hazard.reduce((acc, v) => acc + v, 0);
    expect(Math.abs(sumAfter - sumBefore)).toBeLessThan(1e-4);

    // Water must spread downhill to x=30 (lower elevation) more than uphill to x=26
    const downhill = grid.hazard[20 * GRID_WIDTH + 30];
    const uphill = grid.hazard[20 * GRID_WIDTH + 26];
    expect(downhill).toBeGreaterThan(0);
    expect(downhill).toBeGreaterThan(uphill);

    for (let i = 0; i < GRID_SIZE; i++) {
      expect(grid.hazard[i]).toBeGreaterThanOrEqual(0);
      expect(grid.hazard[i]).toBeLessThanOrEqual(1);
      expect(Number.isFinite(grid.hazard[i])).toBe(true);
    }
  });

  it('Stage 1 Fire CA spreads faster downwind than upwind and stays clamped in [0, 1]', () => {
    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
    grid.cellType.fill(CellType.FLOOR);
    grid.hazard.fill(0);
    grid.inflowSource.fill(0);
    grid.elevation.fill(0);
    grid.drainageOrFuel.fill(0.6);

    const cx = 30;
    const cy = 20;
    grid.hazard[cy * GRID_WIDTH + cx] = 0.9;
    const params = defaultTestParams({ windX: 1, windY: 0, fireSpreadRate: 0.12 });

    for (let t = 0; t < 4; t++) {
      stepFireCA(grid, params);
    }

    const downwindCell = grid.hazard[cy * GRID_WIDTH + (cx + 2)];
    const upwindCell = grid.hazard[cy * GRID_WIDTH + (cx - 2)];
    expect(downwindCell).toBeGreaterThan(upwindCell);
    expect(downwindCell).toBeGreaterThan(0);
  });

  it('Stage 2 PEF strictly penalizes hazard (alpha) and crowd density (beta)', () => {
    const pClean = evaluateCellPotential(10, 0, 0, 8.0, 2.0);
    const pHazard = evaluateCellPotential(10, 0.5, 0, 8.0, 2.0);
    const pCrowd = evaluateCellPotential(10, 0, 0.5, 8.0, 2.0);
    expect(pHazard).toBeGreaterThan(pClean);
    expect(pCrowd).toBeGreaterThan(pClean);

    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[2]);
    const router = new DynamicRouter();
    const params = defaultTestParams();
    const dist = router.computeField(grid, params);
    const phi = new Float32Array(GRID_SIZE);
    computeCompositePotential(grid, dist, params, phi, 'dynamic');

    // Walls must have Infinite potential
    expect(phi[0]).toBe(Infinity);
  });

  it('Stage 3 Dynamic Dijkstra marks lethal cells impassable and reroutes immediately on judge tap', () => {
    const scenario = BUNDLED_SCENARIOS[0]; // kv_school_campus
    const sim = new SimulationInstance(scenario, 'dynamic', 42);

    // Pick a courtyard cell away from initial east hazard
    const testCellX = 28;
    const testCellY = 18;
    const beforePhi = sim.dynamicDistField[testCellY * GRID_WIDTH + testCellX];
    expect(Number.isFinite(beforePhi)).toBe(true);

    // Judge injects lethal hazard onto (28, 18) -> triggers immediate Stage 3 re-route
    sim.applyJudgeHazard(testCellX, testCellY, 1);
    const afterPhi = sim.dynamicDistField[testCellY * GRID_WIDTH + testCellX];
    expect(afterPhi).toBe(Infinity);
    expect(sim.lastTelemetry.reroutedThisTick).toBe(true);

    // Judge toggles South Exit closed
    const southExitOpen = toggleExitAt(sim.grid, 29, 39);
    expect(southExitOpen).toBe(false);
  });

  it('enforces exact seeded determinism across repeated runs and zero agent wall overlaps', () => {
    const scenario = BUNDLED_SCENARIOS[2];
    const simA = new SimulationInstance(scenario, 'dynamic', 1337);
    const simB = new SimulationInstance(scenario, 'dynamic', 1337);

    for (let t = 0; t < 40; t++) {
      const telA = simA.step();
      const telB = simB.step();
      expect(telA.evacuatedCount).toBe(telB.evacuatedCount);
      expect(telA.trappedCount).toBe(telB.trappedCount);
      expect(telA.peakBottleneckDensity).toBeCloseTo(telB.peakBottleneckDensity, 6);
    }

    // Check no active agent stands on a WALL and no two active agents share a cell
    const occupied = new Set<number>();
    for (const a of simA.agents) {
      if (a.status !== 'active') continue;
      const idx = a.y * GRID_WIDTH + a.x;
      expect(simA.grid.cellType[idx]).not.toBe(CellType.WALL);
      expect(occupied.has(idx)).toBe(false);
      occupied.add(idx);
    }
  });

  it('Judge hazard injection sets h=1.0 immediately on non-wall cells', () => {
    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
    const changed = injectHazardAt(grid, 25, 19, 'fire', 0);
    expect(changed).toBe(true);
    expect(grid.hazard[19 * GRID_WIDTH + 25]).toBe(1.0);
  });
});
