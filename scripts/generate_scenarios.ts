import fs from 'node:fs';
import path from 'node:path';
import { GRID_HEIGHT, GRID_WIDTH, ScenarioDefinition } from '../src/engine/types.ts';
import { validateScenario } from '../src/scenarios/schema.ts';

function createGridBuffer(fillChar = '.'): string[][] {
  return Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => fillChar)
  );
}

function createMatrix(val = 0): number[][] {
  return Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => val)
  );
}

function fillRect(
  grid: string[][],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ch: string
): void {
  for (let y = Math.max(0, y0); y <= Math.min(GRID_HEIGHT - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(GRID_WIDTH - 1, x1); x++) {
      grid[y][x] = ch;
    }
  }
}

function fillMatrixRect(
  mat: number[][],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  val: number
): void {
  for (let y = Math.max(0, y0); y <= Math.min(GRID_HEIGHT - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(GRID_WIDTH - 1, x1); x++) {
      mat[y][x] = val;
    }
  }
}

function buildKvSchoolCampus(): ScenarioDefinition {
  const g = createGridBuffer('.');
  const elev = createMatrix(0.2);
  const fuel = createMatrix(0.32);

  // Outer perimeter walls
  fillRect(g, 0, 0, GRID_WIDTH - 1, 0, '#');
  fillRect(g, 0, GRID_HEIGHT - 1, GRID_WIDTH - 1, GRID_HEIGHT - 1, '#');
  fillRect(g, 0, 0, 0, GRID_HEIGHT - 1, '#');
  fillRect(g, GRID_WIDTH - 1, 0, GRID_WIDTH - 1, GRID_HEIGHT - 1, '#');

  // North classroom wing walls (y = 1..9)
  fillRect(g, 1, 9, 58, 9, '#');
  const northDividers = [11, 21, 31, 41, 50];
  for (const x of northDividers) {
    fillRect(g, x, 1, x, 9, '#');
  }
  // Doors into north classrooms (y = 9)
  fillRect(g, 5, 9, 6, 9, 'D');
  fillRect(g, 15, 9, 16, 9, 'D');
  fillRect(g, 25, 9, 26, 9, 'D');
  fillRect(g, 35, 9, 36, 9, 'D');
  fillRect(g, 45, 9, 46, 9, 'D');
  fillRect(g, 54, 9, 55, 9, 'D');

  // Narrow stair/corridor choke leading to North-West Exit
  fillRect(g, 11, 1, 11, 8, '#');
  fillRect(g, 14, 1, 14, 9, '#');
  fillRect(g, 12, 1, 13, 9, '.');

  // South classroom wing walls (y = 30..38)
  fillRect(g, 1, 30, 58, 30, '#');
  const southDividers = [11, 21, 27, 32, 42, 51];
  for (const x of southDividers) {
    fillRect(g, x, 30, x, 38, '#');
  }
  // Doors into south classrooms (y = 30)
  fillRect(g, 5, 30, 6, 30, 'D');
  fillRect(g, 15, 30, 16, 30, 'D');
  fillRect(g, 23, 30, 24, 30, 'D');
  fillRect(g, 36, 30, 37, 30, 'D');
  fillRect(g, 46, 30, 47, 30, 'D');
  fillRect(g, 54, 30, 55, 30, 'D');

  // West Science Lab Wing (x = 1..9, y = 13..26) with narrow 2-cell doorway choke
  fillRect(g, 9, 13, 9, 26, '#');
  fillRect(g, 1, 13, 9, 13, '#');
  fillRect(g, 1, 26, 9, 26, '#');
  fillRect(g, 9, 19, 9, 20, 'D');

  // Central Courtyard Pillars / Colonnade (low fuel concrete open courtyard x = 14..45, y = 14..25)
  fillRect(g, 14, 14, 44, 14, '#');
  fillRect(g, 14, 25, 44, 25, '#');
  // Openings from North & South corridors into central courtyard
  fillRect(g, 17, 14, 20, 14, '.');
  fillRect(g, 28, 14, 31, 14, '.');
  fillRect(g, 39, 14, 42, 14, '.');
  fillRect(g, 17, 25, 20, 25, '.');
  fillRect(g, 28, 25, 31, 25, '.');
  fillRect(g, 39, 25, 42, 25, '.');

  // East Wing Divider (separates courtyard from East Main Gate corridor) with 2 corridors
  fillRect(g, 48, 13, 48, 26, '#');
  fillRect(g, 48, 18, 48, 20, 'D'); // Main East passage
  fillRect(g, 48, 13, 48, 14, '.');
  fillRect(g, 48, 25, 48, 26, '.');

  // 3 Exits
  fillRect(g, 12, 0, 13, 0, 'E');   // Exit 1: North-West Stair Gate (2 cells)
  fillRect(g, 59, 18, 59, 20, 'E'); // Exit 2: Main East Gate (3 cells)
  fillRect(g, 28, 39, 30, 39, 'E'); // Exit 3: South Assembly Gate (3 cells)

  // Elevation & Fuel setup
  // Open courtyard concrete = low fuel (firebreak); classrooms = high fuel
  fillMatrixRect(fuel, 1, 1, 58, 8, 0.72);
  fillMatrixRect(fuel, 1, 31, 58, 38, 0.72);
  fillMatrixRect(fuel, 1, 14, 8, 25, 0.78); // Lab fuel
  fillMatrixRect(fuel, 12, 15, 46, 24, 0.12); // Open courtyard concrete
  fillMatrixRect(fuel, 49, 10, 58, 29, 0.55); // East foyer / notice boards
  fillMatrixRect(elev, 12, 1, 13, 8, 0.6);    // Slight stair rise

  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      if (g[y][x] === '#') fuel[y][x] = 0;
      if (g[y][x] === 'E') fuel[y][x] = 0.05;
    }
  }

  return validateScenario({
    id: 'kv_school_campus',
    name: 'PM Shri KV School Campus',
    subtitle: 'Multi-wing classrooms, central courtyard, stair choke points, 3 exits (Fire/Smoke CA)',
    hazardMode: 'fire',
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    defaultAgents: 200,
    defaultParams: {
      agentCount: 200,
      alpha: 8.5,
      beta: 1.8,
      lambda: 22.0,
      mu: 4.5,
      hCrit: 0.72,
      rerouteInterval: 5,
      rainRate: 0,
      gamma: 0.08,
      windX: 0.25,
      windY: 0.1,
      fireSpreadRate: 0.085,
    },
    layout: g.map((r) => r.join('')),
    elevation: elev,
    drainageOrFuel: fuel,
    initialHazards: [
      { x: 52, y: 19, intensity: 0.95 },
      { x: 53, y: 19, intensity: 0.9 },
    ],
    ignitionZones: [
      { x: 52, y: 19 },
      { x: 46, y: 11 },
      { x: 47, y: 28 },
      { x: 29, y: 31 },
      { x: 18, y: 11 },
    ],
    maxTicks: 280,
  });
}

function buildOdishaFloodWard(): ScenarioDefinition {
  const g = createGridBuffer('.');
  const elev = createMatrix(1.2);
  const drain = createMatrix(0.014);

  // Outer perimeter walls (ward boundary), with drainage/river edge inside
  fillRect(g, 0, 0, GRID_WIDTH - 1, 0, '#');
  fillRect(g, 0, GRID_HEIGHT - 1, GRID_WIDTH - 1, GRID_HEIGHT - 1, '#');
  fillRect(g, 0, 0, 0, GRID_HEIGHT - 1, '#');
  fillRect(g, GRID_WIDTH - 1, 0, GRID_WIDTH - 1, GRID_HEIGHT - 1, '#');

  // Build residential housing blocks (#) with open street grid (R) & interior alleys (.)
  const blockX = [
    [5, 11],
    [16, 25],
    [30, 39],
    [44, 52],
  ];
  const blockY = [
    [10, 16],
    [22, 28],
    [34, 37],
  ];

  // Fill streets first
  fillRect(g, 1, 1, 58, 38, 'R');

  // Place concrete residential blocks with interior cut-through alleys
  for (const [x0, x1] of blockX) {
    for (const [y0, y1] of blockY) {
      fillRect(g, x0, y0, x1, y1, '#');
      // Carve narrow residential pedestrian courtyard / footpath inside blocks
      const midX = Math.floor((x0 + x1) / 2);
      const midY = Math.floor((y0 + y1) / 2);
      fillRect(g, x0 + 1, midY, x1 - 1, midY, '.');
      fillRect(g, midX, y0, midX, y1, '.');
    }
  }

  // North row housing blocks (y = 2..5)
  for (const [x0, x1] of blockX.slice(0, 3)) {
    fillRect(g, x0, 2, x1, 5, '#');
    const midX = Math.floor((x0 + x1) / 2);
    fillRect(g, midX, 2, midX, 5, '.');
  }

  // Two Elevated Shelters (S) in NE and SE high-ground zones
  fillRect(g, 55, 3, 57, 5, 'S');
  fillRect(g, 55, 33, 57, 35, 'S');

  // Elevation contours: Low-lying SW river basin (0.05m) rising toward NE ridge (3.2m) and SE terrace (2.7m)
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      const nx = x / (GRID_WIDTH - 1);
      const ny = y / (GRID_HEIGHT - 1);
      // Base slope from W -> E and slight depression along South Arterial (y = 29..33)
      let z = 0.1 + 2.2 * nx + 0.85 * (1 - ny);
      // Low-lying flood channel along SW bank & southern arterial (y = 29..33, x < 50)
      if (y >= 28 && y <= 34 && x < 52) {
        z -= 0.75 * (1 - x / 55);
      }
      // Elevated northern ridge (y = 6..9)
      if (y >= 5 && y <= 9 && x >= 10) {
        z += 0.55;
      }
      // Elevated shelter plinths
      if (g[y][x] === 'S') {
        z = Math.max(z, 3.1);
      }
      elev[y][x] = Math.max(0.05, Number(z.toFixed(3)));

      // Drainage channels along primary north-south drains (x=27..28, y=18..19)
      if (g[y][x] === '#') {
        drain[y][x] = 0;
      } else if (x === 27 || x === 28 || y === 18 || y === 19 || (y >= 5 && y <= 9)) {
        drain[y][x] = 0.048;
      } else if (y >= 28 && y <= 34 && x < 50) {
        // Low-lying southern basin drains poorly under monsoon surge
        drain[y][x] = 0.004;
      } else if (g[y][x] === 'R') {
        drain[y][x] = 0.015;
      } else {
        drain[y][x] = 0.01;
      }
    }
  }

  // River inflow edge along West & South-West bank
  const inflowEdges = [];
  for (let y = 18; y <= 38; y++) {
    inflowEdges.push({ x: 1, y, intensity: 0.22 });
  }
  for (let x = 2; x <= 28; x += 2) {
    inflowEdges.push({ x, y: 38, intensity: 0.22 });
  }

  return validateScenario({
    id: 'odisha_flood_ward',
    name: 'Odisha Coastal Flood Ward',
    subtitle: 'Low-lying street grid, elevation contours, storm drains, river inflow, 2 elevated shelters',
    hazardMode: 'flood',
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    defaultAgents: 200,
    defaultParams: {
      agentCount: 200,
      alpha: 6.5,
      beta: 1.8,
      lambda: 11.0,
      mu: 4.0,
      hCrit: 0.65,
      rerouteInterval: 5,
      rainRate: 0.016,
      gamma: 0.14,
      windX: 0,
      windY: 0,
      fireSpreadRate: 0,
    },
    layout: g.map((r) => r.join('')),
    elevation: elev,
    drainageOrFuel: drain,
    initialHazards: [
      { x: 18, y: 31, intensity: 0.92 },
      { x: 24, y: 31, intensity: 0.9 },
      { x: 32, y: 31, intensity: 0.88 },
    ],
    inflowEdges,
    ignitionZones: [
      { x: 20, y: 31 },
      { x: 32, y: 31 },
      { x: 38, y: 31 },
      { x: 28, y: 29 },
      { x: 43, y: 31 },
    ],
    maxTicks: 280,
  });
}

function buildCrowdHall(): ScenarioDefinition {
  const g = createGridBuffer('.');
  const elev = createMatrix(0.0);
  const fuel = createMatrix(0.28);

  // Outer perimeter walls
  fillRect(g, 0, 0, GRID_WIDTH - 1, 0, '#');
  fillRect(g, 0, GRID_HEIGHT - 1, GRID_WIDTH - 1, GRID_HEIGHT - 1, '#');
  fillRect(g, 0, 0, 0, GRID_HEIGHT - 1, '#');
  fillRect(g, GRID_WIDTH - 1, 0, GRID_WIDTH - 1, GRID_HEIGHT - 1, '#');

  // Structural auditorium / temple hall pillars creating lane splits
  fillRect(g, 14, 10, 16, 12, '#');
  fillRect(g, 14, 27, 16, 29, '#');
  fillRect(g, 26, 10, 28, 12, '#');
  fillRect(g, 26, 27, 28, 29, '#');

  // Main East Partition Wall at x = 38 dividing hall from exit concourse
  fillRect(g, 38, 1, 38, 38, '#');

  // Asymmetric doorway openings in partition wall:
  // 1) Central narrow choke corridor (2 cells wide, directly ahead of hall center!)
  fillRect(g, 38, 19, 38, 20, 'D');
  // Funnel wall creating narrow central corridor bottleneck
  fillRect(g, 39, 17, 45, 17, '#');
  fillRect(g, 39, 22, 45, 22, '#');

  // 2) North relief passage (3 cells wide)
  fillRect(g, 38, 5, 38, 8, 'D');
  // 3) South relief passage (3 cells wide)
  fillRect(g, 38, 31, 38, 34, 'D');

  // Guide dividers in concourse so central exit vs wide relief exits are distinct
  fillRect(g, 46, 12, 58, 12, '#');
  fillRect(g, 46, 27, 58, 27, '#');
  fillRect(g, 46, 13, 46, 15, '.'); // Cross connector north
  fillRect(g, 46, 24, 46, 26, '.'); // Cross connector south

  // Asymmetric Exits on East Wall (x = 59)
  fillRect(g, 59, 19, 59, 20, 'E'); // Primary Central Narrow Choke Exit (2 cells)
  fillRect(g, 59, 4, 59, 8, 'E');   // North-East Wide Relief Exit (5 cells)
  fillRect(g, 59, 31, 59, 35, 'E'); // South-East Wide Relief Exit (5 cells)

  fillMatrixRect(fuel, 3, 2, 37, 37, 0.45);
  fillMatrixRect(fuel, 39, 1, 58, 38, 0.35);
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      if (g[y][x] === '#') fuel[y][x] = 0;
      if (g[y][x] === 'E') fuel[y][x] = 0.05;
    }
  }

  return validateScenario({
    id: 'crowd_hall',
    name: 'High-Density Auditorium Hall',
    subtitle: 'Asymmetric exits demonstrating bottleneck arching & crowd load-balancing',
    hazardMode: 'fire',
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    defaultAgents: 300,
    defaultParams: {
      agentCount: 300,
      alpha: 7.5,
      beta: 2.4,
      lambda: 20.0,
      mu: 6.5,
      hCrit: 0.72,
      rerouteInterval: 4,
      rainRate: 0,
      gamma: 0.08,
      windX: 0.15,
      windY: 0,
      fireSpreadRate: 0.075,
    },
    layout: g.map((r) => r.join('')),
    elevation: elev,
    drainageOrFuel: fuel,
    initialHazards: [{ x: 43, y: 19, intensity: 0.92 }],
    ignitionZones: [
      { x: 42, y: 19 },
      { x: 44, y: 20 },
      { x: 35, y: 19 },
      { x: 41, y: 18 },
    ],
    maxTicks: 280,
  });
}

const outDir = path.resolve(process.cwd(), 'src', 'scenarios');
const scenarios = [
  { file: 'kv_school_campus.json', data: buildKvSchoolCampus() },
  { file: 'odisha_flood_ward.json', data: buildOdishaFloodWard() },
  { file: 'crowd_hall.json', data: buildCrowdHall() },
];

for (const item of scenarios) {
  const outPath = path.join(outDir, item.file);
  fs.writeFileSync(outPath, JSON.stringify(item.data, null, 2) + '\n', 'utf8');
  console.log(`Generated and validated ${item.file} (${item.data.width}x${item.data.height})`);
}
