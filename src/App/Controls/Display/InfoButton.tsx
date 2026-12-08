import { useId, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { AnchoredPopover } from '../AnchoredPopover';

/** Click, Enter or Space opens contextual help without resizing the surrounding panel. */
export function InfoButton({
  label,
  title,
  children,
}: {
  label: string;
  title?: string;
  children: ReactNode;
}) {
  const t = useTranslation();
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  return (
    <>
      <button
        type="button"
        className="icon-button info-button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-controls={anchor ? id : undefined}
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <Info size={15} aria-hidden="true" />
      </button>
      {anchor && (
        <AnchoredPopover
          id={id}
          anchor={anchor}
          title={title ?? label}
          closeLabel={t('Close')}
          width={360}
          onClose={() => setAnchor(undefined)}
        >
          {children}
        </AnchoredPopover>
      )}
    </>
  );
}
