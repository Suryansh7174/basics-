import {
  CellType,
  GRID_HEIGHT,
  GRID_SIZE,
  GRID_WIDTH,
  GridState,
  SimulationParams,
  SQRT2,
} from './types.ts';
import { isEvacuationSink } from '../scenarios/schema.ts';

const DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;
const STEP_DIST = [SQRT2, 1, SQRT2, 1, 1, SQRT2, 1, SQRT2] as const;

/**
 * Zero-allocation binary min-heap on typed arrays for sub-millisecond
 * Reverse Multi-Source Dijkstra across the 60x40 (2,400-node) walkable graph.
 */
class TypedMinHeap {
  private nodes: Int32Array;
  private keys: Float32Array;
  private size = 0;

  constructor(capacity: number) {
    this.nodes = new Int32Array(capacity * 2);
    this.keys = new Float32Array(capacity * 2);
  }

  reset(): void {
    this.size = 0;
  }

  get isEmpty(): boolean {
    return this.size === 0;
  }

  push(node: number, key: number): void {
    let i = this.size++;
    if (i >= this.nodes.length) {
      const nextNodes = new Int32Array(this.nodes.length * 2);
      const nextKeys = new Float32Array(this.keys.length * 2);
      nextNodes.set(this.nodes);
      nextKeys.set(this.keys);
      this.nodes = nextNodes;
      this.keys = nextKeys;
    }
    this.nodes[i] = node;
    this.keys[i] = key;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= this.keys[i]) break;
      const tmpN = this.nodes[parent];
      const tmpK = this.keys[parent];
      this.nodes[parent] = this.nodes[i];
      this.keys[parent] = this.keys[i];
      this.nodes[i] = tmpN;
      this.keys[i] = tmpK;
      i = parent;
    }
  }

  popNode(): number {
    const top = this.nodes[0];
    const last = --this.size;
    if (last > 0) {
      this.nodes[0] = this.nodes[last];
      this.keys[0] = this.keys[last];
      let i = 0;
      while (true) {
        const left = (i << 1) + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.size && this.keys[left] < this.keys[smallest]) smallest = left;
        if (right < this.size && this.keys[right] < this.keys[smallest]) smallest = right;
        if (smallest === i) break;
        const tmpN = this.nodes[i];
        const tmpK = this.keys[i];
        this.nodes[i] = this.nodes[smallest];
        this.keys[i] = this.keys[smallest];
        this.nodes[smallest] = tmpN;
        this.keys[smallest] = tmpK;
        i = smallest;
      }
    }
    return top;
  }

  peekKey(): number {
    return this.keys[0];
  }
}

export class DynamicRouter {
  readonly distField = new Float32Array(GRID_SIZE);
  private readonly visited = new Uint8Array(GRID_SIZE);
  private readonly heap = new TypedMinHeap(GRID_SIZE);

  /**
   * Stage 3: Time-Dependent Reverse Multi-Source Dijkstra (Lammel, Rieser & Nagel, TU Berlin)
   *
   * Sweeps backward from all open EXIT/SHELTER sinks simultaneously using:
   *   w(v -> u, t) = dist(v, u) + lambda * h_u(t) + mu * rho_u(t)
   * Note: In reverse Dijkstra from settled node u (closer to exit) to neighbor v
   * (upstream), an agent walking v -> u pays the traversal distance plus hazard/density
   * penalty of entering u (and cells with h >= hCrit have infinite cost).
   */
  computeField(
    grid: GridState,
    params: SimulationParams,
    options: { ignoreDynamicWeights?: boolean; ignoreClosedAndHazard?: boolean } = {}
  ): Float32Array {
    const { cellType, exitOpen, hazard, localDensity } = grid;
    const lambda = options.ignoreDynamicWeights ? 0 : params.lambda;
    const mu = options.ignoreDynamicWeights ? 0 : params.mu;
    const hCrit = params.hCrit;
    const ignoreHazards = options.ignoreClosedAndHazard ?? false;

    const dist = this.distField;
    const visited = this.visited;
    const heap = this.heap;

    dist.fill(Infinity);
    visited.fill(0);
    heap.reset();

    // Multi-source initialization from all open EXIT / SHELTER nodes
    for (let i = 0; i < GRID_SIZE; i++) {
      if (isEvacuationSink(cellType[i])) {
        if (!ignoreHazards && (exitOpen[i] === 0 || hazard[i] >= hCrit)) {
          continue;
        }
        dist[i] = 0;
        heap.push(i, 0);
      }
    }

    while (!heap.isEmpty) {
      const topDist = heap.peekKey();
      const u = heap.popNode();
      if (visited[u] || topDist > dist[u]) continue;
      visited[u] = 1;

      const ux = u % GRID_WIDTH;
      const uy = (u - ux) / GRID_WIDTH;

      // Penalty of stepping into cell u (hazard + crowd density)
      const uHazard = ignoreHazards ? 0 : hazard[u];
      const uDensity = ignoreHazards ? 0 : localDensity[u];
      const enterPenaltyU = lambda * uHazard + mu * uDensity;

      for (let n = 0; n < 8; n++) {
        const dx = DX[n];
        const dy = DY[n];
        const vx = ux + dx;
        const vy = uy + dy;
        if (vx < 0 || vx >= GRID_WIDTH || vy < 0 || vy >= GRID_HEIGHT) continue;

        const v = vy * GRID_WIDTH + vx;
        if (visited[v]) continue;

        const vType = cellType[v];
        if (vType === CellType.WALL) continue;
        if (!ignoreHazards && vType === CellType.DOOR && exitOpen[v] === 0) continue;

        // Prevent diagonal corner cutting through walls
        if (dx !== 0 && dy !== 0) {
          const adj1 = cellType[uy * GRID_WIDTH + vx];
          const adj2 = cellType[vy * GRID_WIDTH + ux];
          if (adj1 === CellType.WALL || adj2 === CellType.WALL) continue;
        }

        // Cells exceeding critical hazard h_crit have infinite edge weight (impassable)
        if (!ignoreHazards && hazard[v] >= hCrit) {
          continue;
        }

        const edgeWeight = STEP_DIST[n] + enterPenaltyU;
        const alt = topDist + edgeWeight;
        if (alt < dist[v]) {
          dist[v] = alt;
          heap.push(v, alt);
        }
      }
    }

    return dist;
  }
}
