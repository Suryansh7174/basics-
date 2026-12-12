import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  EvacuationSample,
  MonteCarloResult,
  ScenarioDefinition,
  SimulationParams,
  StageTelemetry,
} from './engine/types.ts';
import { SimulationInstance, generateAgentSpawns } from './engine/simulation.ts';
import { trialsToCSV } from './engine/monteCarlo.ts';
import { createGridStateFromScenario, exportScenarioFromGrid, validateScenario } from './scenarios/schema.ts';
import { BUNDLED_SCENARIOS } from './scenarios/index.ts';
import { WorkerRequest, WorkerResponse } from './typesWorkerBridge.ts';
import MonteCarloWorker from './workers/monteCarloWorker.ts?worker&inline';
import { BrushTool, SimulationCanvas, SimulationCanvasHandle } from './ui/SimulationCanvas.tsx';
import { InspectorRail } from './ui/InspectorRail.tsx';
import {
  CrosshairIcon,
  DoorIcon,
  DropletIcon,
  FlameIcon,
  LayersIcon,
  PauseIcon,
  PlayIcon,
  ResetIcon,
  SplitIcon,
  StepIcon,
} from './ui/Icons.tsx';

const DEFAULT_SEED = 202627;
const TICK_INTERVAL_MS = 95; // ~10.5 sim ticks/sec while canvas draws at smooth 60 FPS

function buildPairedSims(
  scenario: ScenarioDefinition,
  params: SimulationParams,
  seed: number
): { dynamicSim: SimulationInstance; staticSim: SimulationInstance } {
  const baseGrid = createGridStateFromScenario(scenario);
  const spawns = generateAgentSpawns(baseGrid, params.agentCount, seed);
  const dynamicSim = new SimulationInstance(scenario, 'dynamic', seed, params, spawns);
  const staticSim = new SimulationInstance(scenario, 'static', seed, params, spawns);
  return { dynamicSim, staticSim };
}

export const App: React.FC = () => {
  const [scenarios, setScenarios] = useState<ScenarioDefinition[]>(BUNDLED_SCENARIOS);
  const [activeScenarioId, setActiveScenarioId] = useState<string>(BUNDLED_SCENARIOS[0].id);
  const activeScenario =
    scenarios.find((s) => s.id === activeScenarioId) ?? scenarios[0];

  const [params, setParams] = useState<SimulationParams>(() => ({
    ...BUNDLED_SCENARIOS[0].defaultParams,
  }));
  const [splitScreen, setSplitScreen] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [brushTool, setBrushTool] = useState<BrushTool>('hazard');
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [showFlowVectors, setShowFlowVectors] = useState<boolean>(false);
  const [selectedCell, setSelectedCell] = useState<{ x: number; y: number } | null>(null);
  const [fps, setFps] = useState<number>(60);
  const [renderVersion, setRenderVersion] = useState<number>(0);
  const [importError, setImportError] = useState<string | null>(null);

  // Paired Simulation Instances stored in refs for 60 FPS loop without stale closures
  const simsRef = useRef<{ dynamicSim: SimulationInstance; staticSim: SimulationInstance } | null>(
    null
  );
  if (!simsRef.current) {
    simsRef.current = buildPairedSims(activeScenario, params, DEFAULT_SEED);
  }

  const [dynamicTelemetry, setDynamicTelemetry] = useState<StageTelemetry>(
    () => simsRef.current!.dynamicSim.lastTelemetry
  );
  const [staticTelemetry, setStaticTelemetry] = useState<StageTelemetry>(
    () => simsRef.current!.staticSim.lastTelemetry
  );
  const [dynamicCurve, setDynamicCurve] = useState<EvacuationSample[]>(
    () => [...simsRef.current!.dynamicSim.curveHistory]
  );
  const [staticCurve, setStaticCurve] = useState<EvacuationSample[]>(
    () => [...simsRef.current!.staticSim.curveHistory]
  );

  // Canvas imperative handles for locked 60 FPS interpolation redraws
  const dynamicCanvasRef = useRef<SimulationCanvasHandle | null>(null);
  const staticCanvasRef = useRef<SimulationCanvasHandle | null>(null);

  // Monte Carlo Web Worker state
  const workerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef(0);
  const [mcTrialsChoice, setMcTrialsChoice] = useState<number>(30);
  const [mcRunning, setMcRunning] = useState<boolean>(false);
  const [mcProgress, setMcProgress] = useState<{ completed: number; total: number }>({
    completed: 0,
    total: 30,
  });
  const [mcResult, setMcResult] = useState<MonteCarloResult | null>(null);

  const syncTelemetrySnapshots = useCallback(() => {
    const pair = simsRef.current;
    if (!pair) return;
    setDynamicTelemetry({ ...pair.dynamicSim.lastTelemetry });
    setStaticTelemetry({ ...pair.staticSim.lastTelemetry });
    setDynamicCurve([...pair.dynamicSim.curveHistory]);
    setStaticCurve([...pair.staticSim.curveHistory]);
    setRenderVersion((v) => v + 1);
  }, []);

  const resetSimulation = useCallback(
    (scenarioToUse: ScenarioDefinition, nextParams: SimulationParams) => {
      setRunning(false);
      simsRef.current = buildPairedSims(scenarioToUse, nextParams, DEFAULT_SEED);
      setSelectedCell(null);
      syncTelemetrySnapshots();
    },
    [syncTelemetrySnapshots]
  );

  const handleSelectScenario = (id: string) => {
    const next = scenarios.find((s) => s.id === id) ?? scenarios[0];
    const nextParams = { ...next.defaultParams };
    setActiveScenarioId(next.id);
    setParams(nextParams);
    setMcResult(null);
    resetSimulation(next, nextParams);
  };

  const handleChangeParams = useCallback(
    (patch: Partial<SimulationParams>) => {
      setParams((prev) => {
        const next = { ...prev, ...patch };
        if (patch.agentCount !== undefined && patch.agentCount !== prev.agentCount) {
          simsRef.current = buildPairedSims(activeScenario, next, DEFAULT_SEED);
          setDynamicTelemetry({ ...simsRef.current.dynamicSim.lastTelemetry });
          setStaticTelemetry({ ...simsRef.current.staticSim.lastTelemetry });
          setDynamicCurve([...simsRef.current.dynamicSim.curveHistory]);
          setStaticCurve([...simsRef.current.staticSim.curveHistory]);
          setRenderVersion((v) => v + 1);
        } else if (simsRef.current) {
          simsRef.current.dynamicSim.updateParams(patch);
          simsRef.current.staticSim.updateParams(patch);
        }
        return next;
      });
    },
    [activeScenario]
  );

  const stepBothOnce = useCallback(() => {
    const pair = simsRef.current;
    if (!pair) return;
    if (!pair.dynamicSim.isComplete) pair.dynamicSim.step();
    if (splitScreen && !pair.staticSim.isComplete) pair.staticSim.step();
    syncTelemetrySnapshots();
    if (pair.dynamicSim.isComplete && (!splitScreen || pair.staticSim.isComplete)) {
      setRunning(false);
    }
  }, [splitScreen, syncTelemetrySnapshots]);

  // Locked 60 FPS Render + Fixed-Interval Simulation Loop
  useEffect(() => {
    let rafId = 0;
    let lastFrameTime = performance.now();
    let tickAccum = 0;
    let fpsFrames = 0;
    let fpsWindowStart = lastFrameTime;

    const frame = (now: number) => {
      const dt = Math.min(100, now - lastFrameTime);
      lastFrameTime = now;

      fpsFrames++;
      if (now - fpsWindowStart >= 500) {
        const measured = Math.round((fpsFrames * 1000) / (now - fpsWindowStart));
        setFps(measured);
        fpsFrames = 0;
        fpsWindowStart = now;
      }

      const pair = simsRef.current;
      if (running && pair) {
        tickAccum += dt;
        let stepped = false;
        while (tickAccum >= TICK_INTERVAL_MS) {
          tickAccum -= TICK_INTERVAL_MS;
          if (!pair.dynamicSim.isComplete) {
            pair.dynamicSim.step();
            stepped = true;
          }
          if (splitScreen && !pair.staticSim.isComplete) {
            pair.staticSim.step();
            stepped = true;
          }
          if (pair.dynamicSim.isComplete && (!splitScreen || pair.staticSim.isComplete)) {
            setRunning(false);
            tickAccum = 0;
            break;
          }
        }

        if (stepped) {
          setDynamicTelemetry({ ...pair.dynamicSim.lastTelemetry });
          setStaticTelemetry({ ...pair.staticSim.lastTelemetry });
          setDynamicCurve([...pair.dynamicSim.curveHistory]);
          setStaticCurve([...pair.staticSim.curveHistory]);
        }

        const interp = Math.min(1, tickAccum / TICK_INTERVAL_MS);
        dynamicCanvasRef.current?.redraw(interp);
        if (splitScreen) {
          staticCanvasRef.current?.redraw(interp);
        }
      } else {
        // Keep 60 FPS canvas responsiveness even when paused/idle for telemetry continuity
        dynamicCanvasRef.current?.redraw(1);
        if (splitScreen) {
          staticCanvasRef.current?.redraw(1);
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [running, splitScreen]);

  // Judge Tap Hazard / Exit Toggle / Inspect Handler (mirrors symmetrically onto Split-Screen)
  const handleCellInteract = useCallback(
    (x: number, y: number, isDrag: boolean) => {
      const pair = simsRef.current;
      if (!pair) return;
      setSelectedCell({ x, y });

      if (brushTool === 'hazard') {
        const radius = isDrag ? 0 : 1;
        const changedDyn = pair.dynamicSim.applyJudgeHazard(x, y, radius);
        const changedStat = pair.staticSim.applyJudgeHazard(x, y, radius);
        if (changedDyn || changedStat) {
          syncTelemetrySnapshots();
        }
      } else if (brushTool === 'exit' && !isDrag) {
        const resDyn = pair.dynamicSim.applyJudgeExitToggle(x, y);
        const resStat = pair.staticSim.applyJudgeExitToggle(x, y);
        if (resDyn !== null || resStat !== null) {
          syncTelemetrySnapshots();
        }
      }
    },
    [brushTool, syncTelemetrySnapshots]
  );

  // Ensure Static catches up if user toggles Split-Screen mid-run
  const handleToggleSplit = () => {
    setSplitScreen((prev) => {
      const next = !prev;
      if (next && simsRef.current) {
        const targetTick = simsRef.current.dynamicSim.tick;
        while (simsRef.current.staticSim.tick < targetTick && !simsRef.current.staticSim.isComplete) {
          simsRef.current.staticSim.step();
        }
        syncTelemetrySnapshots();
      }
      return next;
    });
  };

  // Web Worker cleanup
  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const handleRunMonteCarlo = () => {
    if (mcRunning) return;
    workerRef.current?.terminate();
    const worker = new MonteCarloWorker();
    workerRef.current = worker;

    const reqId = ++workerReqIdRef.current;
    setMcRunning(true);
    setMcProgress({ completed: 0, total: mcTrialsChoice });

    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.requestId !== reqId) return;
      if (msg.type === 'progress') {
        setMcProgress({ completed: msg.completed, total: msg.total });
      } else if (msg.type === 'complete') {
        setMcResult(msg.result);
        setMcRunning(false);
        worker.terminate();
        workerRef.current = null;
      } else if (msg.type === 'error') {
        setMcRunning(false);
        worker.terminate();
        workerRef.current = null;
      }
    };

    const req: WorkerRequest = {
      type: 'run',
      requestId: reqId,
      scenario: activeScenario,
      trialsCount: mcTrialsChoice,
      baseSeed: DEFAULT_SEED,
      paramsOverride: params,
    };
    worker.postMessage(req);
  };

  const handleExportMcCsv = () => {
    if (!mcResult) return;
    const csv = trialsToCSV([mcResult]);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `basics_${mcResult.scenarioId}_${mcResult.trialsCount}trials.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportScenarioJson = () => {
    const pair = simsRef.current;
    if (!pair) return;
    const exported = exportScenarioFromGrid(activeScenario, pair.dynamicSim.grid, params);
    const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeScenario.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportScenarioFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const valid = validateScenario(parsed);
      setImportError(null);
      setScenarios((prev) => {
        const filtered = prev.filter((s) => s.id !== valid.id);
        return [...filtered, valid];
      });
      setActiveScenarioId(valid.id);
      const nextParams = { ...valid.defaultParams };
      setParams(nextParams);
      setMcResult(null);
      resetSimulation(valid, nextParams);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid scenario JSON.');
    }
  };

  const pair = simsRef.current!;

  return (
    <div className="app-shell">
      <header className="ops-header">
        <div className="ops-brand">
          <h1 className="ops-brand-title">BASICs</h1>
          <span className="ops-brand-sub">Bi-Layer Automata &amp; Shortest-path Crowd Simulator</span>
        </div>

        <div className="ops-transport">
          <label htmlFor="scenario-select" className="sr-only">
            Select Scenario
          </label>
          <select
            id="scenario-select"
            className="ctrl-select"
            value={activeScenario.id}
            onChange={(e) => handleSelectScenario(e.target.value)}
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="ctrl-btn is-primary"
            onClick={() => setRunning((r) => !r)}
            aria-label={running ? 'Pause simulation' : 'Start simulation'}
          >
            {running ? <PauseIcon /> : <PlayIcon />}
            <span>{running ? 'Pause' : 'Run'}</span>
          </button>

          <button
            type="button"
            className="ctrl-btn"
            disabled={running}
            onClick={stepBothOnce}
            aria-label="Step one tick"
          >
            <StepIcon />
            <span>Step</span>
          </button>

          <button
            type="button"
            className="ctrl-btn"
            onClick={() => resetSimulation(activeScenario, params)}
            aria-label="Reset simulation"
          >
            <ResetIcon />
            <span>Reset</span>
          </button>

          <button
            type="button"
            className={`ctrl-btn ${splitScreen ? 'is-active' : ''}`}
            aria-pressed={splitScreen}
            onClick={handleToggleSplit}
          >
            <SplitIcon />
            <span>Split-Screen</span>
          </button>
        </div>

        <div className="ops-metrics-strip">
          <div className="metric-chip">
            <span className="metric-chip-label">FPS</span>
            <span className="metric-chip-val tabular" data-testid="fps-readout">
              {fps}
            </span>
          </div>
          <div className="metric-chip">
            <span className="metric-chip-label">Tick</span>
            <span className="metric-chip-val tabular" data-testid="tick-readout">
              {dynamicTelemetry.tick}
            </span>
          </div>
          <div className="metric-chip">
            <span className="metric-chip-label">Safe Evac</span>
            <span className="metric-chip-val is-safe tabular">
              {dynamicTelemetry.evacuatedCount}/{dynamicTelemetry.totalAgents}
            </span>
          </div>
          <div className="metric-chip">
            <span className="metric-chip-label">Trapped</span>
            <span
              className={`metric-chip-val tabular ${
                dynamicTelemetry.trappedCount > 0 ? 'is-danger' : 'is-safe'
              }`}
            >
              {dynamicTelemetry.trappedCount}
            </span>
          </div>
        </div>
      </header>

      <div className="workspace-body">
        <main className="canvas-stage" aria-label="2D Evacuation Simulation Viewport">
          <div className={`canvas-viewport ${splitScreen ? 'is-split' : ''}`}>
            {splitScreen && (
              <div className="canvas-frame">
                <div className="canvas-box">
                  <div className="canvas-frame-header">
                    <span>Static Baseline (lambda=0, mu=0)</span>
                    <div className="canvas-frame-stats tabular">
                      <span>Evac: {staticTelemetry.evacuationRatePct.toFixed(1)}%</span>
                      <span>Trap: {staticTelemetry.trappedCount}</span>
                      <span>T95: {staticTelemetry.t95Tick ?? '--'}</span>
                    </div>
                  </div>
                  <SimulationCanvas
                    ref={staticCanvasRef}
                    sim={pair.staticSim}
                    renderVersion={renderVersion}
                    brushTool={brushTool}
                    showHeatmap={showHeatmap}
                    showFlowVectors={showFlowVectors}
                    selectedCell={selectedCell}
                    onCellInteract={handleCellInteract}
                    ariaLabel="Baseline Static Signage simulation canvas"
                  />
                </div>
              </div>
            )}

            <div className="canvas-frame">
              <div className="canvas-box">
                <div className="canvas-frame-header">
                  <span>BASICs Dynamic (CA+PEF+Dijkstra)</span>
                  <div className="canvas-frame-stats tabular">
                    <span>Evac: {dynamicTelemetry.evacuationRatePct.toFixed(1)}%</span>
                    <span>Trap: {dynamicTelemetry.trappedCount}</span>
                    <span>T95: {dynamicTelemetry.t95Tick ?? '--'}</span>
                    <span>{dynamicTelemetry.totalTickMs.toFixed(2)}ms</span>
                  </div>
                </div>
                <SimulationCanvas
                  ref={dynamicCanvasRef}
                  sim={pair.dynamicSim}
                  renderVersion={renderVersion}
                  brushTool={brushTool}
                  showHeatmap={showHeatmap}
                  showFlowVectors={showFlowVectors}
                  selectedCell={selectedCell}
                  onCellInteract={handleCellInteract}
                  ariaLabel="BASICs 4-Stage Dynamic simulation canvas"
                />
              </div>
            </div>
          </div>

          <div className="canvas-toolbar">
            <div className="tool-group" role="group" aria-label="Canvas Interaction Brush">
              <button
                type="button"
                className={`ctrl-btn ${brushTool === 'hazard' ? 'is-danger-active' : ''}`}
                aria-pressed={brushTool === 'hazard'}
                onClick={() => setBrushTool('hazard')}
              >
                {activeScenario.hazardMode === 'flood' ? <DropletIcon /> : <FlameIcon />}
                <span>Inject {activeScenario.hazardMode === 'flood' ? 'Flood' : 'Fire'} (h=1)</span>
              </button>

              <button
                type="button"
                className={`ctrl-btn ${brushTool === 'exit' ? 'is-active' : ''}`}
                aria-pressed={brushTool === 'exit'}
                onClick={() => setBrushTool('exit')}
              >
                <DoorIcon />
                <span>Toggle Exit</span>
              </button>

              <button
                type="button"
                className={`ctrl-btn ${brushTool === 'inspect' ? 'is-active' : ''}`}
                aria-pressed={brushTool === 'inspect'}
                onClick={() => setBrushTool('inspect')}
              >
                <CrosshairIcon />
                <span>Inspect Cell</span>
              </button>

              <button
                type="button"
                className={`ctrl-btn ${showHeatmap ? 'is-active' : ''}`}
                aria-pressed={showHeatmap}
                onClick={() => setShowHeatmap((v) => !v)}
              >
                <LayersIcon />
                <span>Heatmap</span>
              </button>

              <button
                type="button"
                className={`ctrl-btn ${showFlowVectors ? 'is-active' : ''}`}
                aria-pressed={showFlowVectors}
                onClick={() => setShowFlowVectors((v) => !v)}
              >
                <span>Vectors</span>
              </button>
            </div>

            <div className="legend-strip" aria-label="Cartographic Map Legend">
              <span className="legend-item">
                <span className="swatch" style={{ background: '#1C1F24' }} /> Wall
              </span>
              <span className="legend-item">
                <span className="swatch" style={{ background: '#15803D' }} /> Exit/Shelter
              </span>
              <span className="legend-item">
                <span
                  className="swatch"
                  style={{
                    background:
                      activeScenario.hazardMode === 'flood' ? '#0EA5E9' : '#F59E0B',
                  }}
                />{' '}
                {activeScenario.hazardMode === 'flood' ? 'Flood' : 'Fire'}
              </span>
              <span className="legend-item">
                <span className="swatch is-circle" style={{ background: '#111827' }} /> Moving
              </span>
              <span className="legend-item">
                <span className="swatch is-circle" style={{ background: '#DC2626' }} /> Congested
              </span>
            </div>
          </div>
        </main>

        <InspectorRail
          scenario={activeScenario}
          params={params}
          splitScreen={splitScreen}
          dynamicSim={pair.dynamicSim}
          staticSim={splitScreen ? pair.staticSim : null}
          dynamicTelemetry={dynamicTelemetry}
          staticTelemetry={splitScreen ? staticTelemetry : null}
          dynamicCurve={dynamicCurve}
          staticCurve={splitScreen ? staticCurve : null}
          selectedCell={selectedCell}
          mcRunning={mcRunning}
          mcProgress={mcProgress}
          mcResult={mcResult}
          mcTrialsChoice={mcTrialsChoice}
          importError={importError}
          onChangeParams={handleChangeParams}
          onSelectMcTrials={setMcTrialsChoice}
          onRunMonteCarlo={handleRunMonteCarlo}
          onExportMcCsv={handleExportMcCsv}
          onExportScenarioJson={handleExportScenarioJson}
          onImportScenarioFile={handleImportScenarioFile}
        />
      </div>
    </div>
  );
};
