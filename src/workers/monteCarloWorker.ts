import { runMonteCarloSimulation } from '../engine/monteCarlo.ts';
import { WorkerRequest, WorkerResponse } from '../typesWorkerBridge.ts';

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'run') return;

  try {
    const result = runMonteCarloSimulation(msg.scenario, {
      trialsCount: msg.trialsCount,
      baseSeed: msg.baseSeed,
      paramsOverride: msg.paramsOverride,
      onProgress: (completed, total) => {
        if (completed % 2 === 0 || completed === total) {
          const progressMsg: WorkerResponse = {
            type: 'progress',
            requestId: msg.requestId,
            completed,
            total,
          };
          self.postMessage(progressMsg);
        }
      },
    });
    const doneMsg: WorkerResponse = {
      type: 'complete',
      requestId: msg.requestId,
      result,
    };
    self.postMessage(doneMsg);
  } catch (err) {
    const errMsg: WorkerResponse = {
      type: 'error',
      requestId: msg.requestId,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(errMsg);
  }
};
