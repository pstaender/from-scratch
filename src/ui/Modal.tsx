import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { closeDialog } from './dialogs';
import { IconButton } from './Icon';

export function Modal({
  title,
  wide,
  onClose = closeDialog,
  children,
}: {
  title: string;
  wide?: boolean;
  onClose?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'modal wide' : 'modal'}
      onCancel={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
    >
      <header>
        <h2>{title}</h2>
        <IconButton icon="close" label={t('Close')} onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
export function Actions({ ok, onCancel = closeDialog }: { ok: string; onCancel?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="actions">
      <button type="button" className="secondary" onClick={onCancel}>
        {t('Cancel')}
      </button>
      <button type="submit" className="primary">
        {ok}
      </button>
    </div>
  );
}
