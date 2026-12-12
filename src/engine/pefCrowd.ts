import {
  Agent,
  CellType,
  GRID_HEIGHT,
  GRID_WIDTH,
  GridState,
  RoutingMode,
  SimulationParams,
  SQRT2,
} from './types.ts';
import { SeededRNG } from './prng.ts';
import { isEvacuationSink } from '../scenarios/schema.ts';

const DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;
const STEP_DIST = [SQRT2, 1, SQRT2, 1, 1, SQRT2, 1, SQRT2] as const;

/**
 * Recomputes grid.crowdCount and 3x3 local density rho(i,j,t) in agents/m^2.
 * Returns the peak bottleneck local density across populated cells.
 */
export function updateCrowdDensity(grid: GridState, agents: Agent[]): number {
  const { cellType, crowdCount, localDensity, congestionHeat } = grid;
  crowdCount.fill(0);

  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (a.status !== 'active') continue;
    const idx = a.y * GRID_WIDTH + a.x;
    crowdCount[idx]++;
    congestionHeat[idx] = Math.min(1, congestionHeat[idx] + 0.015);
  }

  let peakDensity = 0;
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = y * GRID_WIDTH + x;
      if (cellType[idx] === CellType.WALL) {
        localDensity[idx] = 0;
        continue;
      }

      let agentSum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= GRID_HEIGHT) continue;
        const nRow = ny * GRID_WIDTH;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= GRID_WIDTH) continue;
          const nIdx = nRow + nx;
          if (cellType[nIdx] !== CellType.WALL) {
            agentSum += crowdCount[nIdx];
          }
        }
      }

      // 3x3 neighborhood covers 9 m^2 (each cell = 1 m^2)
      const rho = agentSum / 9;
      localDensity[idx] = rho;
      if (crowdCount[idx] > 0 && rho > peakDensity) {
        peakDensity = rho;
      }
    }
  }

  return peakDensity;
}

/**
 * Stage 2: Composite Potential Energy Field (MDPI Buildings 12(6):718)
 *
 *   Phi(i,j,t) = Phi_exit(i,j,t) + alpha * Phi_hazard(i,j,t) + beta * Phi_crowd(i,j,t)
 */
export function computeCompositePotential(
  grid: GridState,
  exitDistField: Float32Array,
  params: SimulationParams,
  outPhi: Float32Array,
  routingMode: RoutingMode
): void {
  const { cellType, hazard, localDensity, exitOpen } = grid;
  const alpha = routingMode === 'dynamic' ? params.alpha : params.alpha * 0.25;
  const beta = routingMode === 'dynamic' ? params.beta : 0;
  const hCrit = params.hCrit;

  for (let y = 0; y < GRID_HEIGHT; y++) {
    const row = y * GRID_WIDTH;
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = row + x;
      const type = cellType[idx];

      if (type === CellType.WALL) {
        outPhi[idx] = Infinity;
        continue;
      }
      if (routingMode === 'dynamic' && isEvacuationSink(type) && exitOpen[idx] === 0) {
        outPhi[idx] = Infinity;
        continue;
      }

      const h = hazard[idx];
      if (h >= hCrit) {
        outPhi[idx] = Infinity;
        continue;
      }

      const phiExit = exitDistField[idx];
      if (!Number.isFinite(phiExit)) {
        outPhi[idx] = Infinity;
        continue;
      }

      // Include immediate 1-cell hazard buffer so agents avoid brushing lethal edges
      let maxNeighborH = 0;
      for (let n = 0; n < 8; n++) {
        const nx = x + DX[n];
        const ny = y + DY[n];
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        const nh = hazard[ny * GRID_WIDTH + nx];
        if (nh > maxNeighborH) maxNeighborH = nh;
      }

      const phiHazard = h + 0.25 * maxNeighborH;
      const phiCrowd = localDensity[idx];

      outPhi[idx] = phiExit + alpha * phiHazard + beta * phiCrowd;
    }
  }
}

/**
 * Evaluates a single cell's Composite Potential safely on demand (used by unit tests
 * and inspection queries).
 */
export function evaluateCellPotential(
  phiExit: number,
  phiHazard: number,
  phiCrowd: number,
  alpha: number,
  beta: number
): number {
  if (!Number.isFinite(phiExit)) return Infinity;
  return phiExit + alpha * phiHazard + beta * phiCrowd;
}

/**
 * Stage 2: 8-Directional Crowd Mobility Stepper
 *
 * Agents evaluate all 8 adjacent walkable Moore directions with sqrt(2) diagonal
 * distance scaling, descending the safest potential gradient without overlapping walls,
 * other agents, or lethal cells.
 */
export function stepCrowdAgents(
  grid: GridState,
  agents: Agent[],
  phiField: Float32Array,
  params: SimulationParams,
  routingMode: RoutingMode,
  tick: number,
  rng: SeededRNG,
  orderBuffer: Int32Array
): { evacuatedThisTick: number; trappedThisTick: number; meanHazard: number } {
  const { cellType, crowdCount, hazard, exitOpen, localDensity } = grid;
  const hCrit = params.hCrit;
  const count = agents.length;

  for (let i = 0; i < count; i++) {
    orderBuffer[i] = i;
  }
  rng.shuffleInt32(orderBuffer, count);

  let evacuatedThisTick = 0;
  let trappedThisTick = 0;
  let hazardSum = 0;
  let activeForMean = 0;

  for (let k = 0; k < count; k++) {
    const a = agents[orderBuffer[k]];
    if (a.status !== 'active') continue;

    a.prevX = a.x;
    a.prevY = a.y;
    const curIdx = a.y * GRID_WIDTH + a.x;
    const curHazard = hazard[curIdx];
    hazardSum += curHazard;
    activeForMean++;

    // Reaction delay heterogeneity
    if (a.reactionDelay > 0) {
      a.reactionDelay--;
      a.congested = false;
      continue;
    }

    // Check if agent is standing on an open evacuation sink
    if (isEvacuationSink(cellType[curIdx]) && exitOpen[curIdx] === 1 && curHazard < hCrit) {
      a.status = 'evacuated';
      a.evacuatedAtTick = tick;
      a.congested = false;
      crowdCount[curIdx] = Math.max(0, crowdCount[curIdx] - 1);
      evacuatedThisTick++;
      continue;
    }

    // Check if overtaken by lethal hazard
    if (curHazard >= hCrit) {
      // Try emergency 1-cell escape to any unoccupied safer cell
      let escapeIdx = -1;
      let escapeHazard = curHazard;
      let escapePhi = Infinity;
      let escapeDist = 1;

      for (let n = 0; n < 8; n++) {
        const dx = DX[n];
        const dy = DY[n];
        const nx = a.x + dx;
        const ny = a.y + dy;
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        const nIdx = ny * GRID_WIDTH + nx;
        if (cellType[nIdx] === CellType.WALL) continue;
        if (dx !== 0 && dy !== 0) {
          if (
            cellType[a.y * GRID_WIDTH + nx] === CellType.WALL ||
            cellType[ny * GRID_WIDTH + a.x] === CellType.WALL
          ) {
            continue;
          }
        }
        const canEnter =
          crowdCount[nIdx] === 0 || (isEvacuationSink(cellType[nIdx]) && exitOpen[nIdx] === 1);
        if (!canEnter) continue;

        const nh = hazard[nIdx];
        const nPhi = phiField[nIdx];
        if (nh < escapeHazard - 0.02 || (nh < hCrit && nPhi < escapePhi)) {
          escapeHazard = nh;
          escapePhi = nPhi;
          escapeIdx = nIdx;
          escapeDist = STEP_DIST[n];
        }
      }

      if (escapeIdx !== -1) {
        const nx = escapeIdx % GRID_WIDTH;
        const ny = (escapeIdx - nx) / GRID_WIDTH;
        crowdCount[curIdx] = Math.max(0, crowdCount[curIdx] - 1);
        a.x = nx;
        a.y = ny;
        a.lastStepTick = tick;
        a.moveBudget = Math.max(-0.5, a.moveBudget - escapeDist);
        if (isEvacuationSink(cellType[escapeIdx]) && exitOpen[escapeIdx] === 1 && hazard[escapeIdx] < hCrit) {
          a.status = 'evacuated';
          a.evacuatedAtTick = tick;
          evacuatedThisTick++;
        } else {
          crowdCount[escapeIdx]++;
          a.congested = true;
        }
        continue;
      }

      // Completely surrounded by lethal hazard or walls/crowd with no safe escape
      if (curHazard >= Math.min(0.95, hCrit + 0.12) || tick - a.lastStepTick >= 8) {
        a.status = 'trapped';
        a.congested = true;
        crowdCount[curIdx] = Math.max(0, crowdCount[curIdx] - 1);
        trappedThisTick++;
        continue;
      }
      a.congested = true;
      continue;
    }

    // Smoke / floodwater slows walking speed linearly down to 30%
    const effectiveSpeed = a.speed * Math.max(0.3, 1 - 0.65 * curHazard);
    a.moveBudget += effectiveSpeed;

    if (a.moveBudget < 1.0) {
      a.congested = localDensity[curIdx] >= 0.45;
      continue;
    }

    const curPhi = phiField[curIdx];
    let bestIdx = -1;
    let bestScore = Number.isFinite(curPhi) ? curPhi : Infinity;
    let bestStepDist = 1;
    let blockedBetterNeighbor = false;

    for (let n = 0; n < 8; n++) {
      const dx = DX[n];
      const dy = DY[n];
      const nx = a.x + dx;
      const ny = a.y + dy;
      if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;

      const nIdx = ny * GRID_WIDTH + nx;
      const nType = cellType[nIdx];
      if (nType === CellType.WALL) continue;

      // Prevent diagonal corner cutting through wall edges
      if (dx !== 0 && dy !== 0) {
        if (
          cellType[a.y * GRID_WIDTH + nx] === CellType.WALL ||
          cellType[ny * GRID_WIDTH + a.x] === CellType.WALL
        ) {
          continue;
        }
      }

      const nHazard = hazard[nIdx];
      if (nHazard >= hCrit) continue;

      const isOpenExit = isEvacuationSink(nType) && exitOpen[nIdx] === 1;
      if (!isOpenExit && isEvacuationSink(nType) && exitOpen[nIdx] === 0) {
        // Closed exit cannot be used to evacuate
        continue;
      }
      if (nType === CellType.DOOR && exitOpen[nIdx] === 0) {
        continue;
      }

      const nPhi = phiField[nIdx];
      if (!Number.isFinite(nPhi)) continue;

      if (crowdCount[nIdx] > 0) {
        if (nPhi < bestScore) {
          blockedBetterNeighbor = true;
        }
        continue;
      }

      // Small deterministic jitter avoids directional tie bias on symmetric corridors
      const jitter = (rng.next() - 0.5) * 0.02;
      // Mild hysteresis discourages immediate 2-cell back-and-forth oscillation
      const backPenalty = nx === a.prevX && ny === a.prevY ? 0.22 : 0;
      const candidateScore = nPhi + jitter + backPenalty;

      // In Static mode, agents can step toward an open exit only if it's actually open;
      // if static signage leads to a closed exit or blocked choke, they stall there.
      if (candidateScore < bestScore + (Number.isFinite(curPhi) ? 0.01 : 0)) {
        bestScore = candidateScore;
        bestIdx = nIdx;
        bestStepDist = STEP_DIST[n];
      }
    }

    if (bestIdx !== -1) {
      const nx = bestIdx % GRID_WIDTH;
      const ny = (bestIdx - nx) / GRID_WIDTH;
      crowdCount[curIdx] = Math.max(0, crowdCount[curIdx] - 1);
      a.x = nx;
      a.y = ny;
      a.moveBudget -= bestStepDist;
      a.lastStepTick = tick;
      a.congested = localDensity[bestIdx] >= 0.48;

      if (isEvacuationSink(cellType[bestIdx]) && exitOpen[bestIdx] === 1) {
        a.status = 'evacuated';
        a.evacuatedAtTick = tick;
        a.congested = false;
        evacuatedThisTick++;
      } else {
        crowdCount[bestIdx]++;
      }
    } else {
      a.congested = blockedBetterNeighbor || localDensity[curIdx] >= 0.45;
      // If completely stuck for a long period in Static mode at a closed exit or dead end,
      // check if path to any open exit is completely cut off by hazard/closed exits
      if (
        routingMode === 'static' &&
        !Number.isFinite(curPhi) &&
        tick - a.lastStepTick > 25
      ) {
        // Agent stays congested until rescued or hazard overtakes
        a.congested = true;
      }
    }
  }

  return {
    evacuatedThisTick,
    trappedThisTick,
    meanHazard: activeForMean > 0 ? hazardSum / activeForMean : 0,
  };
}
