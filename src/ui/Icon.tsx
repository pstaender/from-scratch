/** The icon set, drawn for From Scratch on a 24-unit grid. */
const PATHS = {
  flag: 'M6 21V4M6 4.500h13l-3.500 4.500 3.500 4.500H6',
  stop: 'M8.500 3.500h7l5 5v7l-5 5h-7l-5-5v-7z',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4.500 7h15M9 7V4.500h6V7M6.500 7l1 13h9l1-13M10 11v5M14 11v5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  paste: 'M8 5H5v15h14V5h-3M9 3.500h6v3H9z',
  undo: 'M8.500 5L4.500 9l4 4M5 9h9a5 5 0 0 1 0 10h-4',
  redo: 'M15.500 5l4 4-4 4M19 9h-9a5 5 0 0 0 0 10h4',
  upload: 'M12 16V4.500M7.500 9L12 4.500 16.500 9M4.500 15v4.500h15V15',
  shapes: 'M4 13h7v7H4zM16.500 13a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7M12 3l4 6.500H8z',
  brush: 'M20 4L10.500 13.500M9 13c-3 0-3.500 2-3.500 4 0 1-.5 2-1.500 2.500 4 1.500 8 0 8-3.500z',
  eraser: 'M9 19.500l-5-5L14 4.500l6 6-9 9zM9 9.500l6 6M9 19.500h11',
  fill: 'M10 3.500l8 8-7 7-7.500-7.500zM4 11h13.500M20 15.500c1.500 2 1.500 4 0 4s-1.500-2 0-4z',
  text: 'M5 7V5h14v2M12 5v14M9 19h6',
  line: 'M5 19L19 5',
  circle: 'M12 4.500a7.500 7.500 0 1 1 0 15 7.500 7.500 0 0 1 0-15z',
  rect: 'M4.500 6h15v12h-15z',
  select: 'M6 3.500l12.500 9-6 1L9.500 19.500z',
  reshape: 'M5 18C6 9 11 6 19 6M3 16h4v4H3zM17 4h4v4h-4z',
  marquee: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4',
  flipH: 'M12 3v18M9 7v10H3zM15 7v10h6z',
  flipV: 'M3 12h18M7 9h10V3zM7 15h10v6z',
  front: 'M12 19V5M7 10l5-5 5 5M4 21h16',
  back: 'M12 5v14M7 14l5 5 5-5M4 3h16',
  group: 'M4 4h9v9H4zM11 11h9v9h-9z',
  ungroup: 'M4 4h6v6H4zM14 14h6v6h-6z',
  zoomIn: 'M10.500 4a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13M15.500 15.500L20 20M10.500 7.500v6M7.500 10.500h6',
  zoomOut: 'M10.500 4a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13M15.500 15.500L20 20M7.500 10.500h6',
  play: 'M7 4.500l12 7.500-12 7.500z',
  mic: 'M12 3.500a3 3 0 0 1 3 3V11a3 3 0 0 1-6 0V6.500a3 3 0 0 1 3-3M6 11a6 6 0 0 0 12 0M12 17v3.500',
  sound: 'M4 9.500h4L13 5v14l-5-4.500H4zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11',
  small: 'M4 5h16v14H4zM13 5v6h7',
  large: 'M4 5h16v14H4zM8 5v10h12',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  shrink: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  eye: 'M3 12c4-7 14-7 18 0-4 7-14 7-18 0zM12 9.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5z',
  hide: 'M4 4l16 16M3 12c2-3.500 5-5 8-5.200M21 12c-1.500 2.600-3.600 4.200-6 4.900',
  split: 'M4 5h16v14H4zM12 5v14',
  puzzle: 'M4 8h5a2.500 2.500 0 1 1 5 0h6v5a2.500 2.500 0 1 0 0 5v2H4z',
  close: 'M6 6l12 12M18 6L6 18',
  scissors: 'M7 15a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5M17 15a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5M8.500 15.500L17 4M15.500 15.500L7 4',
  folder: 'M3.500 6h6l2 2.500h9V19h-17z',
} as const;
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 20 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

export function IconButton({ icon, label, onClick, active, disabled, className = '', text }: {
  icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean; className?: string; text?: boolean;
}) {
  return (
    <button type="button" className={`icon-button ${text ? 'with-text' : ''} ${className}`} title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      {text && <span>{label}</span>}
    </button>
  );
}
