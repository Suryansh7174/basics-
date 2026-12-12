import React, { useRef, useState } from 'react';
import {
  CellType,
  EvacuationSample,
  GRID_WIDTH,
  MonteCarloResult,
  ScenarioDefinition,
  SimulationParams,
  StageTelemetry,
} from '../engine/types.ts';
import { SimulationInstance } from '../engine/simulation.ts';
import { EvacuationChart } from './EvacuationChart.tsx';
import { DownloadIcon, UploadIcon } from './Icons.tsx';

export type RailTab = 'controls' | 'math' | 'montecarlo' | 'docs';

interface InspectorRailProps {
  scenario: ScenarioDefinition;
  params: SimulationParams;
  splitScreen: boolean;
  dynamicSim: SimulationInstance;
  staticSim: SimulationInstance | null;
  dynamicTelemetry: StageTelemetry;
  staticTelemetry: StageTelemetry | null;
  dynamicCurve: EvacuationSample[];
  staticCurve: EvacuationSample[] | null;
  selectedCell: { x: number; y: number } | null;
  mcRunning: boolean;
  mcProgress: { completed: number; total: number };
  mcResult: MonteCarloResult | null;
  mcTrialsChoice: number;
  importError: string | null;
  onChangeParams: (patch: Partial<SimulationParams>) => void;
  onSelectMcTrials: (m: number) => void;
  onRunMonteCarlo: () => void;
  onExportMcCsv: () => void;
  onExportScenarioJson: () => void;
  onImportScenarioFile: (file: File) => void;
}

const CELL_NAMES: Record<number, string> = {
  [CellType.FLOOR]: 'FLOOR',
  [CellType.WALL]: 'WALL',
  [CellType.EXIT]: 'EXIT',
  [CellType.DOOR]: 'DOOR',
  [CellType.ROAD]: 'ROAD',
  [CellType.SHELTER]: 'SHELTER',
};

export const InspectorRail: React.FC<InspectorRailProps> = ({
  scenario,
  params,
  splitScreen,
  dynamicSim,
  staticSim,
  dynamicTelemetry,
  staticTelemetry,
  dynamicCurve,
  staticCurve,
  selectedCell,
  mcRunning,
  mcProgress,
  mcResult,
  mcTrialsChoice,
  importError,
  onChangeParams,
  onSelectMcTrials,
  onRunMonteCarlo,
  onExportMcCsv,
  onExportScenarioJson,
  onImportScenarioFile,
}) => {
  const [activeTab, setActiveTab] = useState<RailTab>('controls');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cellIdx = selectedCell ? selectedCell.y * GRID_WIDTH + selectedCell.x : null;
  const inspectedInfo =
    cellIdx !== null && selectedCell
      ? {
          x: selectedCell.x,
          y: selectedCell.y,
          type: CELL_NAMES[dynamicSim.grid.cellType[cellIdx]] ?? 'FLOOR',
          z: dynamicSim.grid.elevation[cellIdx],
          d: dynamicSim.grid.drainageOrFuel[cellIdx],
          h: dynamicSim.grid.hazard[cellIdx],
          rho: dynamicSim.grid.localDensity[cellIdx],
          phiExit: dynamicSim.dynamicDistField[cellIdx],
          phi: dynamicSim.phiField[cellIdx],
        }
      : null;

  return (
    <aside className="inspector-rail" aria-label="Simulation Inspector and Parameters">
      <div className="rail-tabs" role="tablist" aria-label="Inspector sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'controls'}
          className={`rail-tab-btn ${activeTab === 'controls' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('controls')}
        >
          Controls
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'math'}
          className={`rail-tab-btn ${activeTab === 'math' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('math')}
        >
          Math &amp; ms
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'montecarlo'}
          className={`rail-tab-btn ${activeTab === 'montecarlo' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('montecarlo')}
        >
          Monte Carlo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'docs'}
          className={`rail-tab-btn ${activeTab === 'docs' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('docs')}
        >
          Map / Docs
        </button>
      </div>

      <div className="rail-content">
        {activeTab === 'controls' && (
          <>
            <section className="panel-block" aria-label="Live Telemetry">
              <h2 className="panel-heading">
                <span>Live Telemetry</span>
                <span className="tabular">{scenario.hazardMode === 'flood' ? 'FLOOD CA' : 'FIRE CA'}</span>
              </h2>
              <div className="kpi-grid">
                <div className="kpi-cell">
                  <span className="kpi-label">Safe Evacuated</span>
                  <span className="kpi-value tabular">
                    {dynamicTelemetry.evacuationRatePct.toFixed(1)}%
                    {splitScreen && staticTelemetry
                      ? ` / ${staticTelemetry.evacuationRatePct.toFixed(1)}%`
                      : ''}
                  </span>
                </div>
                <div className="kpi-cell">
                  <span className="kpi-label">T95 / T100 (ticks)</span>
                  <span className="kpi-value tabular">
                    {dynamicTelemetry.t95Tick ?? '--'} / {dynamicTelemetry.t100Tick ?? '--'}
                  </span>
                </div>
                <div className="kpi-cell">
                  <span className="kpi-label">Trapped Agents</span>
                  <span
                    className="kpi-value tabular"
                    style={{
                      color: dynamicTelemetry.trappedCount > 0 ? '#DC2626' : '#15803D',
                    }}
                  >
                    {dynamicTelemetry.trappedCount}
                    {splitScreen && staticTelemetry ? ` vs ${staticTelemetry.trappedCount}` : ''}
                  </span>
                </div>
                <div className="kpi-cell">
                  <span className="kpi-label">Peak Density</span>
                  <span className="kpi-value tabular">
                    {dynamicTelemetry.peakBottleneckDensity.toFixed(2)} /m²
                  </span>
                </div>
              </div>

              <div className="latency-row tabular">
                <span>S1 {dynamicTelemetry.stage1Ms.toFixed(2)}ms</span>
                <span>S2 {dynamicTelemetry.stage2Ms.toFixed(2)}ms</span>
                <span>S3 {dynamicTelemetry.stage3Ms.toFixed(2)}ms</span>
              </div>
            </section>

            <section className="panel-block" aria-label="Live Evacuation Curve">
              <h2 className="panel-heading">
                <span>Evacuation Curve</span>
                <span className="tabular" style={{ fontSize: '10.5px', fontWeight: 500 }}>
                  {splitScreen ? 'BASICs vs Static' : 'BASICs'}
                </span>
              </h2>
              <EvacuationChart dynamicHistory={dynamicCurve} staticHistory={staticCurve} />
            </section>

            <section className="panel-block" aria-label="Model Parameters">
              <h2 className="panel-heading">
                <span>Stage 1-3 Parameters</span>
                <span className="tabular">N={params.agentCount}</span>
              </h2>

              <label className="slider-row">
                <span className="slider-header">
                  <span>Agents (N)</span>
                  <span className="tabular">{params.agentCount}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={50}
                  max={400}
                  step={10}
                  value={params.agentCount}
                  onChange={(e) => onChangeParams({ agentCount: Number(e.target.value) })}
                />
              </label>

              <label className="slider-row">
                <span className="slider-header">
                  <span>PEF Hazard Repulsion (alpha)</span>
                  <span className="tabular">{params.alpha.toFixed(1)}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={0}
                  max={20}
                  step={0.5}
                  value={params.alpha}
                  onChange={(e) => onChangeParams({ alpha: Number(e.target.value) })}
                />
              </label>

              <label className="slider-row">
                <span className="slider-header">
                  <span>PEF Crowd Repulsion (beta)</span>
                  <span className="tabular">{params.beta.toFixed(1)}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={0}
                  max={10}
                  step={0.2}
                  value={params.beta}
                  onChange={(e) => onChangeParams({ beta: Number(e.target.value) })}
                />
              </label>

              <label className="slider-row">
                <span className="slider-header">
                  <span>Dijkstra Hazard Weight (lambda)</span>
                  <span className="tabular">{params.lambda.toFixed(1)}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  value={params.lambda}
                  onChange={(e) => onChangeParams({ lambda: Number(e.target.value) })}
                />
              </label>

              <label className="slider-row">
                <span className="slider-header">
                  <span>Dijkstra Density Weight (mu)</span>
                  <span className="tabular">{params.mu.toFixed(1)}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={params.mu}
                  onChange={(e) => onChangeParams({ mu: Number(e.target.value) })}
                />
              </label>

              <label className="slider-row">
                <span className="slider-header">
                  <span>Re-route Interval (k ticks)</span>
                  <span className="tabular">{params.rerouteInterval}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={1}
                  max={15}
                  step={1}
                  value={params.rerouteInterval}
                  onChange={(e) => onChangeParams({ rerouteInterval: Number(e.target.value) })}
                />
              </label>

              {scenario.hazardMode === 'flood' ? (
                <>
                  <label className="slider-row">
                    <span className="slider-header">
                      <span>Rain Inflow Rate (R)</span>
                      <span className="tabular">{params.rainRate.toFixed(3)}</span>
                    </span>
                    <input
                      className="slider-input"
                      type="range"
                      min={0}
                      max={0.04}
                      step={0.002}
                      value={params.rainRate}
                      onChange={(e) => onChangeParams({ rainRate: Number(e.target.value) })}
                    />
                  </label>
                  <label className="slider-row">
                    <span className="slider-header">
                      <span>Runoff Transfer (gamma)</span>
                      <span className="tabular">{params.gamma.toFixed(2)}</span>
                    </span>
                    <input
                      className="slider-input"
                      type="range"
                      min={0.02}
                      max={0.2}
                      step={0.01}
                      value={params.gamma}
                      onChange={(e) => onChangeParams({ gamma: Number(e.target.value) })}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="slider-row">
                    <span className="slider-header">
                      <span>Fire Spread Rate</span>
                      <span className="tabular">{params.fireSpreadRate.toFixed(3)}</span>
                    </span>
                    <input
                      className="slider-input"
                      type="range"
                      min={0.01}
                      max={0.2}
                      step={0.005}
                      value={params.fireSpreadRate}
                      onChange={(e) => onChangeParams({ fireSpreadRate: Number(e.target.value) })}
                    />
                  </label>
                  <label className="slider-row">
                    <span className="slider-header">
                      <span>Wind Vector X (vw.x)</span>
                      <span className="tabular">{params.windX.toFixed(2)}</span>
                    </span>
                    <input
                      className="slider-input"
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={params.windX}
                      onChange={(e) => onChangeParams({ windX: Number(e.target.value) })}
                    />
                  </label>
                </>
              )}
            </section>
          </>
        )}

        {activeTab === 'math' && (
          <>
            <section className="panel-block" aria-label="Stage 1-4 Equations and Latency">
              <h2 className="panel-heading">
                <span>Stage 1-4 Live Equations</span>
                <span className="tabular">{dynamicTelemetry.totalTickMs.toFixed(2)} ms/tick</span>
              </h2>

              <div className="eq-box">
                <div>
                  <strong>Stage 1 ({scenario.hazardMode === 'flood' ? 'Flood CA' : 'Fire CA'}):</strong>{' '}
                  {dynamicTelemetry.stage1Ms.toFixed(3)} ms
                </div>
                {scenario.hazardMode === 'flood' ? (
                  <div>
                    h(t+1) = clamp(h + {params.rainRate.toFixed(3)} - d + {params.gamma.toFixed(2)} *
                    sum max(0, (zn+hn)-(z+h)), 0, 1)
                  </div>
                ) : (
                  <div>
                    h(t+1) = clamp(h + {params.fireSpreadRate.toFixed(3)}*fuel * sum(h_n *
                    exp(0.85*vw.u) * slope), 0, 1); vw=({params.windX.toFixed(2)},
                    {params.windY.toFixed(2)})
                  </div>
                )}
              </div>

              <div className="eq-box">
                <div>
                  <strong>Stage 2 (Composite PEF):</strong> {dynamicTelemetry.stage2Ms.toFixed(3)} ms
                </div>
                <div>
                  Phi = Phi_exit + {params.alpha.toFixed(1)}*Phi_h + {params.beta.toFixed(1)}*Phi_c
                  (8-Moore, sqrt(2) diag)
                </div>
              </div>

              <div className="eq-box">
                <div>
                  <strong>Stage 3 (Dynamic Dijkstra):</strong>{' '}
                  {dynamicTelemetry.stage3Ms.toFixed(3)} ms (every k={params.rerouteInterval} ticks)
                </div>
                <div>
                  w(u-&gt;v) = dist + {params.lambda.toFixed(1)}*h_v + {params.mu.toFixed(1)}*rho_v;
                  h &gt;= {params.hCrit.toFixed(2)} =&gt; inf
                </div>
              </div>

              <div className="eq-box">
                <div>
                  <strong>Stage 4 (Monte Carlo):</strong> Non-blocking Web Worker
                </div>
                <div>
                  Empirical T95, T100, Safe %, Peak rho across M={mcTrialsChoice} paired trials.
                </div>
              </div>
            </section>

            <section className="panel-block" aria-label="Cell Inspector">
              <h2 className="panel-heading">
                <span>Cell Inspector</span>
                <span className="tabular">
                  {inspectedInfo ? `(${inspectedInfo.x}, ${inspectedInfo.y})` : 'Tap Inspect tool'}
                </span>
              </h2>
              {inspectedInfo ? (
                <table className="data-table tabular">
                  <tbody>
                    <tr>
                      <td>Type</td>
                      <td>{inspectedInfo.type}</td>
                    </tr>
                    <tr>
                      <td>Elevation z</td>
                      <td>{inspectedInfo.z.toFixed(2)} m</td>
                    </tr>
                    <tr>
                      <td>{scenario.hazardMode === 'flood' ? 'Drainage d' : 'Fuel d'}</td>
                      <td>{inspectedInfo.d.toFixed(3)}</td>
                    </tr>
                    <tr>
                      <td>Hazard h(i,j,t)</td>
                      <td>{inspectedInfo.h.toFixed(3)}</td>
                    </tr>
                    <tr>
                      <td>Local Density rho</td>
                      <td>{inspectedInfo.rho.toFixed(3)} /m²</td>
                    </tr>
                    <tr>
                      <td>Phi_exit (Dijkstra)</td>
                      <td>
                        {Number.isFinite(inspectedInfo.phiExit)
                          ? inspectedInfo.phiExit.toFixed(2)
                          : 'INF'}
                      </td>
                    </tr>
                    <tr>
                      <td>Composite Phi</td>
                      <td>
                        {Number.isFinite(inspectedInfo.phi) ? inspectedInfo.phi.toFixed(2) : 'INF'}
                      </td>
                    </tr>
                    {staticSim && cellIdx !== null && (
                      <tr>
                        <td>Static Phi_exit</td>
                        <td>
                          {Number.isFinite(staticSim.staticDistField[cellIdx])
                            ? staticSim.staticDistField[cellIdx].toFixed(2)
                            : 'INF'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
                  Select the Inspect brush under the canvas and tap any cell to inspect elevation,
                  drainage/fuel, hazard intensity, and Dijkstra potential.
                </p>
              )}
            </section>
          </>
        )}

        {activeTab === 'montecarlo' && (
          <section className="panel-block" aria-label="Stage 4 Monte Carlo Worker">
            <h2 className="panel-heading">
              <span>Stage 4 Monte Carlo Worker</span>
              <span className="tabular">{mcTrialsChoice} paired trials</span>
            </h2>

            <div className="tool-group">
              {[30, 50, 100].map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={mcRunning}
                  className={`ctrl-btn tabular ${mcTrialsChoice === m ? 'is-active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => onSelectMcTrials(m)}
                >
                  M={m}
                </button>
              ))}
            </div>

            <div className="tool-group">
              <button
                type="button"
                className="ctrl-btn is-primary"
                style={{ flex: 1 }}
                disabled={mcRunning}
                onClick={onRunMonteCarlo}
              >
                {mcRunning
                  ? `Running ${mcProgress.completed}/${mcProgress.total}...`
                  : `Run ${mcTrialsChoice} Trials`}
              </button>
              <button
                type="button"
                className="ctrl-btn"
                disabled={!mcResult || mcRunning}
                onClick={onExportMcCsv}
                title="Export trial-by-trial CSV"
              >
                <DownloadIcon />
                <span>CSV</span>
              </button>
            </div>

            {mcRunning && (
              <div className="progress-track" aria-label="Monte Carlo progress">
                <div
                  className="progress-fill"
                  style={{
                    width: `${
                      mcProgress.total > 0
                        ? Math.round((mcProgress.completed / mcProgress.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            )}

            {mcResult ? (
              <>
                <div style={{ fontSize: '11.5px', color: 'var(--ink-muted)' }} className="tabular">
                  Computed {mcResult.trialsCount} paired runs in {mcResult.elapsedMs.toFixed(0)} ms
                  (Web Worker)
                </div>
                <table className="data-table tabular">
                  <thead>
                    <tr>
                      <th>Metric</th>
                      <th>Static</th>
                      <th>BASICs</th>
                      <th>Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Mean T95 (ticks)</td>
                      <td>{mcResult.staticSummary.meanT95.toFixed(1)}</td>
                      <td>{mcResult.dynamicSummary.meanT95.toFixed(1)}</td>
                      <td style={{ color: '#15803D', fontWeight: 700 }}>
                        {mcResult.t95TimeReductionPct >= 0 ? '-' : '+'}
                        {Math.abs(mcResult.t95TimeReductionPct).toFixed(1)}%
                      </td>
                    </tr>
                    <tr>
                      <td>Mean T100 (ticks)</td>
                      <td>{mcResult.staticSummary.meanT100.toFixed(1)}</td>
                      <td>{mcResult.dynamicSummary.meanT100.toFixed(1)}</td>
                      <td>
                        {mcResult.t100TimeReductionPct >= 0 ? '-' : '+'}
                        {Math.abs(mcResult.t100TimeReductionPct).toFixed(1)}%
                      </td>
                    </tr>
                    <tr>
                      <td>Safe Evac (%)</td>
                      <td>{mcResult.staticSummary.meanSafeEvacRatePct.toFixed(1)}%</td>
                      <td>{mcResult.dynamicSummary.meanSafeEvacRatePct.toFixed(1)}%</td>
                      <td style={{ color: '#15803D', fontWeight: 700 }}>
                        +
                        {(
                          mcResult.dynamicSummary.meanSafeEvacRatePct -
                          mcResult.staticSummary.meanSafeEvacRatePct
                        ).toFixed(1)}
                        %
                      </td>
                    </tr>
                    <tr>
                      <td>Mean Trapped</td>
                      <td>{mcResult.staticSummary.meanTrappedCount.toFixed(1)}</td>
                      <td>{mcResult.dynamicSummary.meanTrappedCount.toFixed(1)}</td>
                      <td>
                        {mcResult.trappedReductionPct >= 0 ? '-' : '+'}
                        {Math.abs(mcResult.trappedReductionPct).toFixed(1)}%
                      </td>
                    </tr>
                    <tr>
                      <td>Peak rho (/m²)</td>
                      <td>{mcResult.staticSummary.meanPeakDensity.toFixed(3)}</td>
                      <td>{mcResult.dynamicSummary.meanPeakDensity.toFixed(3)}</td>
                      <td>
                        {mcResult.densityReductionPct >= 0 ? '-' : '+'}
                        {Math.abs(mcResult.densityReductionPct).toFixed(1)}%
                      </td>
                    </tr>
                  </tbody>
                </table>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
                Runs randomized spawns and hazard ignitions inside a background Web Worker without
                blocking the 60 FPS canvas.
              </p>
            )}
          </section>
        )}

        {activeTab === 'docs' && (
          <>
            <section className="panel-block" aria-label="Custom JSON Scenario Import and Export">
              <h2 className="panel-heading">Scenario JSON I/O (60x40)</h2>
              <div className="tool-group">
                <button type="button" className="ctrl-btn" style={{ flex: 1 }} onClick={onExportScenarioJson}>
                  <DownloadIcon />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  className="ctrl-btn"
                  style={{ flex: 1 }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadIcon />
                  <span>Import JSON</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onImportScenarioFile(file);
                    e.target.value = '';
                  }}
                />
              </div>
              {importError && (
                <div
                  role="alert"
                  style={{
                    fontSize: '12px',
                    color: '#B91C1C',
                    border: '1px solid #B91C1C',
                    padding: '6px',
                    background: '#FAF9F6',
                  }}
                >
                  {importError}
                </div>
              )}
            </section>

            <section className="panel-block" aria-label="Academic Grounding and Limitations">
              <h2 className="panel-heading">Research Basis &amp; Limitations</h2>
              <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12px', display: 'grid', gap: '5px' }}>
                <li>
                  <strong>Stage 1 Fire CA:</strong> Weinhouse et al. (2025), arXiv:2510.09708 (wind
                  vector, slope, local fuel).
                </li>
                <li>
                  <strong>Stage 1 &amp; 3 Flood CA-DERO:</strong> Taylor &amp; Francis (2026)
                  coupled elevation-runoff feeding dynamic routing.
                </li>
                <li>
                  <strong>Stage 2 PEF Crowd:</strong> MDPI Buildings 12(6):718 (2022) 8-way
                  potential field mobility.
                </li>
                <li>
                  <strong>Stage 3 Dynamic Dijkstra:</strong> Lammel, Rieser &amp; Nagel (TU Berlin)
                  time-dependent link weights.
                </li>
                <li>
                  <strong>Pedagogy:</strong> Dhaliwal, Ghosh &amp; Mansukhani (Azim Premji Univ.)
                  corridor arching framing.
                </li>
              </ul>
              <div style={{ fontSize: '11.5px', color: 'var(--ink-muted)', borderTop: '1px solid var(--gridline)', paddingTop: '6px' }}>
                <strong>Model Limitations (RSBVP):</strong> 1 m² 2D discretization (not 3D Navier-Stokes CFD); behavioral panic approximated via PEF weights &amp; reaction delay; fidelity depends on digitized maps/DEMs. Public-domain algorithms (Indian Patents Act Sec. 3(k) context).
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
