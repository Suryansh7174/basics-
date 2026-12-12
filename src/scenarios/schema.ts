import {
  CellType,
  GRID_HEIGHT,
  GRID_SIZE,
  GRID_WIDTH,
  GridState,
  ScenarioDefinition,
  SimulationParams,
} from '../engine/types.ts';

const CHAR_TO_CELL: Record<string, CellType> = {
  '#': CellType.WALL,
  '.': CellType.FLOOR,
  'E': CellType.EXIT,
  'D': CellType.DOOR,
  'R': CellType.ROAD,
  'S': CellType.SHELTER,
};

const CELL_TO_CHAR: Record<number, string> = {
  [CellType.WALL]: '#',
  [CellType.FLOOR]: '.',
  [CellType.EXIT]: 'E',
  [CellType.DOOR]: 'D',
  [CellType.ROAD]: 'R',
  [CellType.SHELTER]: 'S',
};

export function isWalkableCellType(type: number): boolean {
  return type !== CellType.WALL;
}

export function isEvacuationSink(type: number): boolean {
  return type === CellType.EXIT || type === CellType.SHELTER;
}

export function validateScenario(raw: unknown): ScenarioDefinition {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Scenario JSON must be a non-null object.');
  }
  const obj = raw as Record<string, unknown>;

  const requiredStrings = ['id', 'name', 'subtitle', 'hazardMode'] as const;
  for (const key of requiredStrings) {
    if (typeof obj[key] !== 'string' || (obj[key] as string).trim().length === 0) {
      throw new Error(`Scenario field "${key}" must be a non-empty string.`);
    }
  }
  if (obj.hazardMode !== 'flood' && obj.hazardMode !== 'fire') {
    throw new Error(`Invalid hazardMode "${String(obj.hazardMode)}"; expected "flood" or "fire".`);
  }
  if (obj.width !== GRID_WIDTH || obj.height !== GRID_HEIGHT) {
    throw new Error(`Scenario dimensions must be ${GRID_WIDTH}x${GRID_HEIGHT}, got ${String(obj.width)}x${String(obj.height)}.`);
  }

  const defaultAgents = Number(obj.defaultAgents);
  if (!Number.isFinite(defaultAgents) || defaultAgents < 50 || defaultAgents > 400) {
    throw new Error(`defaultAgents must be in [50, 400], got ${String(obj.defaultAgents)}.`);
  }

  if (!obj.defaultParams || typeof obj.defaultParams !== 'object') {
    throw new Error('Scenario missing defaultParams object.');
  }
  const p = obj.defaultParams as Record<string, unknown>;
  const paramKeys: (keyof SimulationParams)[] = [
    'agentCount',
    'alpha',
    'beta',
    'lambda',
    'mu',
    'hCrit',
    'rerouteInterval',
    'rainRate',
    'gamma',
    'windX',
    'windY',
    'fireSpreadRate',
  ];
  for (const k of paramKeys) {
    if (typeof p[k] !== 'number' || !Number.isFinite(p[k] as number)) {
      throw new Error(`defaultParams.${k} must be a finite number.`);
    }
  }

  if (!Array.isArray(obj.layout) || obj.layout.length !== GRID_HEIGHT) {
    throw new Error(`layout must have exactly ${GRID_HEIGHT} rows.`);
  }
  let sinkCount = 0;
  for (let y = 0; y < GRID_HEIGHT; y++) {
    const row = obj.layout[y];
    if (typeof row !== 'string' || row.length !== GRID_WIDTH) {
      throw new Error(`layout[${y}] must be a ${GRID_WIDTH}-character string.`);
    }
    for (let x = 0; x < GRID_WIDTH; x++) {
      const ch = row[x];
      if (!(ch in CHAR_TO_CELL)) {
        throw new Error(`Invalid layout char "${ch}" at (${x}, ${y}).`);
      }
      if (ch === 'E' || ch === 'S') {
        sinkCount++;
      }
    }
  }
  if (sinkCount === 0) {
    throw new Error('Scenario must contain at least one EXIT (E) or SHELTER (S) cell.');
  }

  const validateMatrix = (name: string, mat: unknown) => {
    if (!Array.isArray(mat) || mat.length !== GRID_HEIGHT) {
      throw new Error(`${name} must be a ${GRID_HEIGHT}x${GRID_WIDTH} matrix.`);
    }
    for (let y = 0; y < GRID_HEIGHT; y++) {
      const row = mat[y];
      if (!Array.isArray(row) || row.length !== GRID_WIDTH) {
        throw new Error(`${name}[${y}] must have length ${GRID_WIDTH}.`);
      }
      for (let x = 0; x < GRID_WIDTH; x++) {
        if (typeof row[x] !== 'number' || !Number.isFinite(row[x])) {
          throw new Error(`${name}[${y}][${x}] must be a finite number.`);
        }
      }
    }
  };

  validateMatrix('elevation', obj.elevation);
  validateMatrix('drainageOrFuel', obj.drainageOrFuel);

  if (!Array.isArray(obj.initialHazards)) {
    throw new Error('initialHazards must be an array.');
  }
  for (const hz of obj.initialHazards) {
    if (
      !hz ||
      typeof hz !== 'object' ||
      typeof (hz as { x: unknown }).x !== 'number' ||
      typeof (hz as { y: unknown }).y !== 'number' ||
      typeof (hz as { intensity: unknown }).intensity !== 'number'
    ) {
      throw new Error('Invalid entry in initialHazards.');
    }
  }

  return raw as ScenarioDefinition;
}

export function createGridStateFromScenario(scenario: ScenarioDefinition): GridState {
  const cellType = new Uint8Array(GRID_SIZE);
  const elevation = new Float32Array(GRID_SIZE);
  const drainageOrFuel = new Float32Array(GRID_SIZE);
  const hazard = new Float32Array(GRID_SIZE);
  const hazardNext = new Float32Array(GRID_SIZE);
  const inflowSource = new Float32Array(GRID_SIZE);
  const exitOpen = new Uint8Array(GRID_SIZE);
  const exitGroupId = new Int16Array(GRID_SIZE);
  exitGroupId.fill(-1);

  for (let y = 0; y < GRID_HEIGHT; y++) {
    const row = scenario.layout[y];
    const elevRow = scenario.elevation[y];
    const dfRow = scenario.drainageOrFuel[y];
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = y * GRID_WIDTH + x;
      const type = CHAR_TO_CELL[row[x]];
      cellType[idx] = type;
      elevation[idx] = elevRow[x];
      drainageOrFuel[idx] = dfRow[x];
      if (isEvacuationSink(type) || type === CellType.DOOR) {
        exitOpen[idx] = 1;
      }
    }
  }

  // Group contiguous EXIT / SHELTER clusters so tapping any cell of an exit toggles that whole exit
  let nextGroup = 0;
  const queue = new Int32Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    if (isEvacuationSink(cellType[i]) && exitGroupId[i] === -1) {
      const groupId = nextGroup++;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      exitGroupId[i] = groupId;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % GRID_WIDTH;
        const cy = (cur - cx) / GRID_WIDTH;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
            const nIdx = ny * GRID_WIDTH + nx;
            if (isEvacuationSink(cellType[nIdx]) && exitGroupId[nIdx] === -1) {
              exitGroupId[nIdx] = groupId;
              queue[tail++] = nIdx;
            }
          }
        }
      }
    }
  }

  for (const h of scenario.initialHazards) {
    if (h.x >= 0 && h.x < GRID_WIDTH && h.y >= 0 && h.y < GRID_HEIGHT) {
      const idx = h.y * GRID_WIDTH + h.x;
      if (cellType[idx] !== CellType.WALL) {
        hazard[idx] = Math.max(0, Math.min(1, h.intensity));
      }
    }
  }

  if (scenario.inflowEdges) {
    for (const inf of scenario.inflowEdges) {
      if (inf.x >= 0 && inf.x < GRID_WIDTH && inf.y >= 0 && inf.y < GRID_HEIGHT) {
        const idx = inf.y * GRID_WIDTH + inf.x;
        if (cellType[idx] !== CellType.WALL) {
          inflowSource[idx] = Math.max(0, Math.min(1, inf.intensity));
          hazard[idx] = Math.max(hazard[idx], Math.min(1, inf.intensity * 2));
        }
      }
    }
  }

  return {
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    cellType,
    elevation,
    drainageOrFuel,
    hazard,
    hazardNext,
    inflowSource,
    exitOpen,
    exitGroupId,
    crowdCount: new Uint8Array(GRID_SIZE),
    localDensity: new Float32Array(GRID_SIZE),
    congestionHeat: new Float32Array(GRID_SIZE),
  };
}

export function exportScenarioFromGrid(
  base: ScenarioDefinition,
  grid: GridState,
  params: SimulationParams
): ScenarioDefinition {
  const layout: string[] = [];
  const elevation: number[][] = [];
  const drainageOrFuel: number[][] = [];
  const initialHazards: { x: number; y: number; intensity: number }[] = [];

  for (let y = 0; y < GRID_HEIGHT; y++) {
    let rowChars = '';
    const elevRow: number[] = [];
    const dfRow: number[] = [];
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = y * GRID_WIDTH + x;
      rowChars += CELL_TO_CHAR[grid.cellType[idx]] ?? '.';
      elevRow.push(Number(grid.elevation[idx].toFixed(3)));
      dfRow.push(Number(grid.drainageOrFuel[idx].toFixed(4)));
      if (grid.hazard[idx] > 0.05) {
        initialHazards.push({ x, y, intensity: Number(grid.hazard[idx].toFixed(3)) });
      }
    }
    layout.push(rowChars);
    elevation.push(elevRow);
    drainageOrFuel.push(dfRow);
  }

  return {
    ...base,
    defaultAgents: params.agentCount,
    defaultParams: { ...params },
    layout,
    elevation,
    drainageOrFuel,
    initialHazards,
  };
}
