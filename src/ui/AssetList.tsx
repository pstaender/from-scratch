import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { moveItem } from '../store/store';
import { IconButton } from './Icon';

/** The numbered column on the left of the Costumes and Sounds tabs. */
export function AssetList<T extends { id: string; name: string }>({
  label,
  items,
  index,
  preview,
  detail,
  onSelect,
  onReorder,
  onCopy,
  onSave,
  onDelete,
  add,
}: {
  label: string;
  items: readonly T[];
  index: number;
  preview: (x: T) => ReactNode;
  detail: (x: T) => string;
  onSelect: (i: number) => void;
  onReorder: (items: T[], index: number) => void;
  onCopy: (x: T) => void;
  onSave: (x: T) => void;
  onDelete: ((i: number) => void) | null;
  add: ReactNode;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = useState<number | null>(null);
  const drop = (to: number) => {
    if (from === null || from === to) return;
    const next = moveItem(items, from, to);
    onReorder(
      next,
      next.findIndex((x) => x.id === items[index]?.id),
    );
  };
  return (
    <nav className="assets" aria-label={label}>
      <ol>
        {items.map((x, i) => (
          <li
            key={x.id}
            className={i === index ? 'selected' : ''}
            draggable
            onDragStart={() => setFrom(i)}
            onDragOver={(e) => from !== null && e.preventDefault()}
            onDrop={() => drop(i)}
            onDragEnd={() => setFrom(null)}
          >
            <button className="tile" aria-pressed={i === index} onClick={() => onSelect(i)}>
              <i>{i + 1}</i>
              {preview(x)}
              <span>{x.name}</span>
              <small>{detail(x)}</small>
            </button>
            {i === index && (
              <span className="tile-actions">
                <IconButton icon="copy" label={t('Duplicate')} onClick={() => onCopy(x)} />
                <IconButton icon="download" label={t('Save to this computer')} onClick={() => onSave(x)} />
                {onDelete && <IconButton icon="trash" label={t('Delete')} onClick={() => onDelete(i)} />}
              </span>
            )}
          </li>
        ))}
      </ol>
      {add}
    </nav>
  );
}
