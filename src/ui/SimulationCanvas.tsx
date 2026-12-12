import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import {
  CellType,
  GRID_HEIGHT,
  GRID_WIDTH,
} from '../engine/types.ts';
import { SimulationInstance } from '../engine/simulation.ts';

export type BrushTool = 'hazard' | 'exit' | 'inspect';

export interface SimulationCanvasHandle {
  redraw: (interp?: number) => void;
}

interface SimulationCanvasProps {
  sim: SimulationInstance;
  renderVersion: number;
  brushTool: BrushTool;
  showHeatmap: boolean;
  showFlowVectors: boolean;
  selectedCell: { x: number; y: number } | null;
  onCellInteract: (x: number, y: number, isDrag: boolean) => void;
  ariaLabel: string;
}

function lerpHexColor(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
  t: number
): string {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  const r = Math.round(r1 + (r2 - r1) * c);
  const g = Math.round(g1 + (g2 - g1) * c);
  const b = Math.round(b1 + (b2 - b1) * c);
  return `rgb(${r},${g},${b})`;
}

// Precomputed 32-step color ramps for zero-alloc 60fps canvas rendering
const FLOOD_RAMP: string[] = Array.from({ length: 33 }, (_, i) =>
  lerpHexColor(14, 165, 233, 30, 58, 138, i / 32)
);

const FIRE_RAMP: string[] = Array.from({ length: 33 }, (_, i) =>
  lerpHexColor(245, 158, 11, 185, 28, 28, i / 32)
);

const DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;

export const SimulationCanvas = forwardRef<SimulationCanvasHandle, SimulationCanvasProps>(
  (
    {
      sim,
      renderVersion,
      brushTool,
      showHeatmap,
      showFlowVectors,
      selectedCell,
      onCellInteract,
      ariaLabel,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const draggingRef = useRef(false);
    const lastCellRef = useRef<{ x: number; y: number } | null>(null);
    const lastInterpRef = useRef(1);

    const draw = useCallback(
      (interp = 1) => {
        lastInterpRef.current = interp;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cellPx = 16; // 960 x 640 logical coordinates (exact 3:2)
        const widthPx = GRID_WIDTH * cellPx;
        const heightPx = GRID_HEIGHT * cellPx;

        if (canvas.width !== widthPx * dpr || canvas.height !== heightPx * dpr) {
          canvas.width = widthPx * dpr;
          canvas.height = heightPx * dpr;
        }

        ctx.save();
        ctx.scale(dpr, dpr);

        // 1. Technical paper base (#F5F4F0)
        ctx.fillStyle = '#F5F4F0';
        ctx.fillRect(0, 0, widthPx, heightPx);

        const { grid, agents, hazardMode, params, phiField } = sim;
        const { cellType, elevation, hazard, exitOpen, congestionHeat, localDensity } = grid;
        const hCrit = params.hCrit;

        // 2. Terrain, roads, elevation shading, exits, walls, hazards, heatmap
        for (let y = 0; y < GRID_HEIGHT; y++) {
          const py = y * cellPx;
          const row = y * GRID_WIDTH;
          for (let x = 0; x < GRID_WIDTH; x++) {
            const idx = row + x;
            const px = x * cellPx;
            const type = cellType[idx];

            if (type === CellType.WALL) {
              ctx.fillStyle = '#1C1F24';
              ctx.fillRect(px, py, cellPx, cellPx);
              continue;
            }

            if (type === CellType.ROAD) {
              ctx.fillStyle = '#E8E5DC';
              ctx.fillRect(px, py, cellPx, cellPx);
            } else if (hazardMode === 'flood') {
              const elevNorm = Math.min(1, Math.max(0, elevation[idx] / 3.2));
              if (elevNorm < 0.35) {
                ctx.fillStyle = '#ECEAE1';
                ctx.fillRect(px, py, cellPx, cellPx);
              }
            }

            if (type === CellType.EXIT || type === CellType.SHELTER) {
              const isOpen = exitOpen[idx] === 1;
              ctx.fillStyle = isOpen ? '#15803D' : '#991B1B';
              ctx.fillRect(px, py, cellPx, cellPx);
              ctx.strokeStyle = '#F5F4F0';
              ctx.lineWidth = 1.2;
              if (isOpen) {
                ctx.strokeRect(px + 2, py + 2, cellPx - 4, cellPx - 4);
              } else {
                ctx.beginPath();
                ctx.moveTo(px + 3, py + 3);
                ctx.lineTo(px + cellPx - 3, py + cellPx - 3);
                ctx.moveTo(px + cellPx - 3, py + 3);
                ctx.lineTo(px + 3, py + cellPx - 3);
                ctx.stroke();
              }
            } else if (type === CellType.DOOR) {
              ctx.fillStyle = exitOpen[idx] === 1 ? '#D8D4C7' : '#991B1B';
              ctx.fillRect(px + 1, py + 1, cellPx - 2, cellPx - 2);
            }

            const h = hazard[idx];
            if (h > 0.03) {
              const rampIdx = Math.min(32, Math.max(0, Math.round(h * 32)));
              ctx.fillStyle = hazardMode === 'flood' ? FLOOD_RAMP[rampIdx] : FIRE_RAMP[rampIdx];
              ctx.globalAlpha = 0.25 + 0.65 * Math.min(1, h);
              ctx.fillRect(px, py, cellPx, cellPx);
              ctx.globalAlpha = 1.0;

              if (h >= hCrit) {
                ctx.strokeStyle = hazardMode === 'flood' ? '#0C1E4A' : '#7F1D1D';
                ctx.lineWidth = 1;
                ctx.strokeRect(px + 0.5, py + 0.5, cellPx - 1, cellPx - 1);
              }
            }

            if (showHeatmap) {
              const heat = Math.max(congestionHeat[idx], localDensity[idx]);
              if (heat > 0.12) {
                ctx.fillStyle = '#DC2626';
                ctx.globalAlpha = Math.min(0.55, heat * 0.65);
                ctx.fillRect(px + 1, py + 1, cellPx - 2, cellPx - 2);
                ctx.globalAlpha = 1.0;
              }
            }
          }
        }

        // 3. Blueprint 1px gridlines (#E2E0D8)
        ctx.strokeStyle = '#E2E0D8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= GRID_WIDTH; x++) {
          const px = x * cellPx + 0.5;
          ctx.moveTo(px, 0);
          ctx.lineTo(px, heightPx);
        }
        for (let y = 0; y <= GRID_HEIGHT; y++) {
          const py = y * cellPx + 0.5;
          ctx.moveTo(0, py);
          ctx.lineTo(widthPx, py);
        }
        ctx.stroke();

        // 4. Optional Stage 2/3 Potential Flow Vectors
        if (showFlowVectors) {
          ctx.strokeStyle = '#0F4C81';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          for (let y = 1; y < GRID_HEIGHT - 1; y += 2) {
            for (let x = 1; x < GRID_WIDTH - 1; x += 2) {
              const idx = y * GRID_WIDTH + x;
              const t = cellType[idx];
              if (t === CellType.WALL || t === CellType.EXIT || t === CellType.SHELTER) continue;
              const curPhi = phiField[idx];
              if (!Number.isFinite(curPhi)) continue;

              let bestDx = 0;
              let bestDy = 0;
              let bestPhi = curPhi;
              for (let n = 0; n < 8; n++) {
                const nx = x + DX[n];
                const ny = y + DY[n];
                const nIdx = ny * GRID_WIDTH + nx;
                if (phiField[nIdx] < bestPhi) {
                  bestPhi = phiField[nIdx];
                  bestDx = DX[n];
                  bestDy = DY[n];
                }
              }
              if (bestDx !== 0 || bestDy !== 0) {
                const cx = x * cellPx + cellPx * 0.5;
                const cy = y * cellPx + cellPx * 0.5;
                const len = bestDx !== 0 && bestDy !== 0 ? 4.2 : 5.5;
                ctx.moveTo(cx, cy);
                ctx.lineTo(cx + bestDx * len, cy + bestDy * len);
              }
            }
          }
          ctx.stroke();
        }

        // 5. Agents (moving #111827 vs congested/trapped #DC2626) with smooth 60 FPS interpolation
        const r = cellPx * 0.33;
        const t = interp < 0 ? 0 : interp > 1 ? 1 : interp;
        for (let i = 0; i < agents.length; i++) {
          const a = agents[i];
          if (a.status === 'evacuated') continue;

          const drawX = a.prevX + (a.x - a.prevX) * t;
          const drawY = a.prevY + (a.y - a.prevY) * t;
          const cx = drawX * cellPx + cellPx * 0.5;
          const cy = drawY * cellPx + cellPx * 0.5;

          if (a.status === 'trapped') {
            ctx.fillStyle = '#DC2626';
            ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
            ctx.strokeStyle = '#FAF9F6';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
          } else {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = a.congested ? '#DC2626' : '#111827';
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = '#F5F4F0';
            ctx.stroke();
          }
        }

        // 6. Inspected cell crosshair highlight
        if (selectedCell) {
          const px = selectedCell.x * cellPx;
          const py = selectedCell.y * cellPx;
          ctx.strokeStyle = '#0F4C81';
          ctx.lineWidth = 2;
          ctx.strokeRect(px + 1, py + 1, cellPx - 2, cellPx - 2);
        }

        ctx.restore();
      },
      [sim, showHeatmap, showFlowVectors, selectedCell]
    );

    useImperativeHandle(ref, () => ({ redraw: draw }), [draw]);

    useEffect(() => {
      draw(lastInterpRef.current);
    }, [draw, renderVersion]);

    const toGridCoords = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      const x = Math.max(0, Math.min(GRID_WIDTH - 1, Math.floor(relX * GRID_WIDTH)));
      const y = Math.max(0, Math.min(GRID_HEIGHT - 1, Math.floor(relY * GRID_HEIGHT)));
      return { x, y };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingRef.current = true;
      const pos = toGridCoords(e);
      if (pos) {
        lastCellRef.current = pos;
        onCellInteract(pos.x, pos.y, false);
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!draggingRef.current || brushTool === 'exit') return;
      const pos = toGridCoords(e);
      if (
        pos &&
        (!lastCellRef.current || lastCellRef.current.x !== pos.x || lastCellRef.current.y !== pos.y)
      ) {
        lastCellRef.current = pos;
        onCellInteract(pos.x, pos.y, true);
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (draggingRef.current) {
        draggingRef.current = false;
        lastCellRef.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }
    };

    return (
      <canvas
        ref={canvasRef}
        className="sim-canvas"
        aria-label={ariaLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
    );
  }
);
SimulationCanvas.displayName = 'SimulationCanvas';
