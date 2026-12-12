import kvSchoolRaw from './kv_school_campus.json';
import odishaFloodRaw from './odisha_flood_ward.json';
import crowdHallRaw from './crowd_hall.json';
import { ScenarioDefinition } from '../engine/types.ts';
import { validateScenario } from './schema.ts';

export const BUNDLED_SCENARIOS: ScenarioDefinition[] = [
  validateScenario(kvSchoolRaw),
  validateScenario(odishaFloodRaw),
  validateScenario(crowdHallRaw),
];

export function getScenarioById(id: string): ScenarioDefinition {
  return BUNDLED_SCENARIOS.find((s) => s.id === id) ?? BUNDLED_SCENARIOS[0];
}
