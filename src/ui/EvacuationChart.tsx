import React from 'react';
import { EvacuationSample } from '../engine/types.ts';

interface EvacuationChartProps {
  dynamicHistory: EvacuationSample[];
  staticHistory?: EvacuationSample[] | null;
}

export const EvacuationChart: React.FC<EvacuationChartProps> = ({
  dynamicHistory,
  staticHistory,
}) => {
  const w = 290;
  const h = 112;
  const padL = 28;
  const padR = 8;
  const padT = 8;
  const padB = 20;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const maxTick = Math.max(
    40,
    dynamicHistory[dynamicHistory.length - 1]?.tick ?? 0,
    staticHistory?.[staticHistory.length - 1]?.tick ?? 0
  );

  const toPath = (samples: EvacuationSample[]): string => {
    if (samples.length === 0) return '';
    return samples
      .map((s, idx) => {
        const x = padL + (s.tick / maxTick) * innerW;
        const y = padT + (1 - Math.min(100, Math.max(0, s.evacuatedPct)) / 100) * innerH;
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const dynPath = toPath(dynamicHistory);
  const statPath = staticHistory ? toPath(staticHistory) : '';
  const y95 = padT + (1 - 0.95) * innerH;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width="100%"
      height="112"
      role="img"
      aria-label="Live Evacuation Curve (% evacuated over simulation ticks)"
      style={{ display: 'block', background: '#F5F4F0', border: '1px solid #E2E0D8' }}
    >
      {/* Gridlines */}
      {[0, 50, 100].map((pct) => {
        const y = padT + (1 - pct / 100) * innerH;
        return (
          <g key={pct}>
            <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#E2E0D8" strokeWidth="1" />
            <text
              x={padL - 4}
              y={y + 3}
              textAnchor="end"
              fontSize="9"
              fill="#4A505B"
              fontFamily="JetBrains Mono, monospace"
            >
              {pct}
            </text>
          </g>
        );
      })}

      {/* T95 target line */}
      <line
        x1={padL}
        y1={y95}
        x2={w - padR}
        y2={y95}
        stroke="#15803D"
        strokeWidth="1"
        strokeDasharray="3 3"
      />

      {/* Axes */}
      <line x1={padL} y1={padT} x2={padL} y2={padT + innerH} stroke="#1C1F24" strokeWidth="1" />
      <line
        x1={padL}
        y1={padT + innerH}
        x2={w - padR}
        y2={padT + innerH}
        stroke="#1C1F24"
        strokeWidth="1"
      />

      {statPath && (
        <path d={statPath} fill="none" stroke="#B91C1C" strokeWidth="1.6" strokeDasharray="4 2" />
      )}
      {dynPath && <path d={dynPath} fill="none" stroke="#15803D" strokeWidth="2" />}

      {/* X axis tick readout */}
      <text
        x={padL}
        y={h - 5}
        fontSize="9"
        fill="#4A505B"
        fontFamily="JetBrains Mono, monospace"
      >
        t=0
      </text>
      <text
        x={w - padR}
        y={h - 5}
        textAnchor="end"
        fontSize="9"
        fill="#4A505B"
        fontFamily="JetBrains Mono, monospace"
      >
        t={maxTick}
      </text>
      <text
        x={(padL + w - padR) / 2}
        y={h - 5}
        textAnchor="middle"
        fontSize="9"
        fill="#4A505B"
        fontFamily="IBM Plex Sans, sans-serif"
      >
        Evacuation % vs. Ticks
      </text>
    </svg>
  );
};
