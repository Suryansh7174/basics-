import React from 'react';

interface IconProps {
  size?: number;
}

const baseProps = (size: number): React.SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
});

export const PlayIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <polygon points="6 4 20 12 6 20 6 4" />
  </svg>
);

export const PauseIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <rect x="6" y="4" width="4" height="16" />
    <rect x="14" y="4" width="4" height="16" />
  </svg>
);

export const StepIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <polygon points="5 4 15 12 5 20 5 4" />
    <line x1="19" y1="5" x2="19" y2="19" />
  </svg>
);

export const ResetIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <polyline points="1 4 1 10 7 10" />
    <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
  </svg>
);

export const SplitIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <rect x="3" y="4" width="18" height="16" rx="1" />
    <line x1="12" y1="4" x2="12" y2="20" />
  </svg>
);

export const FlameIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <path d="M12 2c1.5 3.5 5 5.5 5 10a5 5 0 1 1-10 0c0-2.5 1.5-4.5 2.5-6 .5 1.5 1.5 2 2.5 2 0-2 0-4 0-6z" />
  </svg>
);

export const DropletIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
  </svg>
);

export const DoorIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <path d="M4 20h16" />
    <path d="M6 20V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v15" />
    <circle cx="14" cy="12" r="1" />
  </svg>
);

export const CrosshairIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <circle cx="12" cy="12" r="8" />
    <line x1="12" y1="2" x2="12" y2="6" />
    <line x1="12" y1="18" x2="12" y2="22" />
    <line x1="2" y1="12" x2="6" y2="12" />
    <line x1="18" y1="12" x2="22" y2="12" />
  </svg>
);

export const LayersIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <polygon points="12 2 2 7 12 12 22 7 12 2" />
    <polyline points="2 12 12 17 22 12" />
    <polyline points="2 17 12 22 22 17" />
  </svg>
);

export const DownloadIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

export const UploadIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...baseProps(size)}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);
