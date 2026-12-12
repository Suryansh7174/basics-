import { ScenarioDefinition, SimulationParams, MonteCarloResult } from './engine/types.ts';

export interface WorkerRequest {
  type: 'run';
  requestId: number;
  scenario: ScenarioDefinition;
  trialsCount: number;
  baseSeed: number;
  paramsOverride?: Partial<SimulationParams>;
}

export type WorkerResponse =
  | { type: 'progress'; requestId: number; completed: number; total: number }
  | { type: 'complete'; requestId: number; result: MonteCarloResult }
  | { type: 'error'; requestId: number; error: string };
