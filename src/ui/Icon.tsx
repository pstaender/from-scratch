import { ICON_PATHS } from './icon-paths';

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
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  text?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${text ? 'with-text' : ''} ${className}`}
      title={label}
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
