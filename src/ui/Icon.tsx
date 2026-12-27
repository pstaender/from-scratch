import { ICON_PATHS } from './icon-paths';
import { showCombo } from './keys';

export type IconName = keyof typeof ICON_PATHS;

export const Icon = ({ name, size = 20 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={ICON_PATHS[name]} />
  </svg>
);

export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  className = '',
  text,
  keys,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  text?: boolean;
  /** Shortcut to mention in the tooltip. */
  keys?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${text ? 'with-text' : ''} ${className}`}
      title={keys ? `${label} (${showCombo(keys)})` : label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
      {text && <span>{label}</span>}
    </button>
  );
}
