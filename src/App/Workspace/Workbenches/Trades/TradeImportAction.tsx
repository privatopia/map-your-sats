import { KIND_NAMES, displayDay } from './tradesView';
import { useTradesFormat } from './useTradesFormat';
import { useTranslation, useLocale } from '../../../i18n';
import { useId, useState } from 'react';
import { Upload } from 'lucide-react';
import {
  enteredCoveringPurchases,
  importTradeDrafts,
  ledgerTradeIdentities,
  type TradeDraftResult,
} from '../../../../Core/Workspace/Trades/addTradeDrafts';
import { counterpartyClass } from '../../../../Core/Workspace/Counterparties/rampProfiles';
import { counterpartyReference } from '../../../../Core/Workspace/annotationReferences';
import { setProvenanceClass } from '../../../../Core/Workspace/Provenance/provenanceTags';
import { createVenueAccount } from '../../../../Core/Workspace/Trades/tradeEdits';
import { knownEntities } from '../../../../Core/Workspace/Trades/import/entityLinks';
import {
  removeImportTemplate,
  renameImportTemplate,
} from '../../../../Core/Workspace/Trades/import/templates';
import type { TradeDraft } from '../../../../Core/Workspace/Trades/tradeDraft';
import { tradeNames } from '../../../../Core/Workspace/Trades/tradeExports';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { AnchoredPopover } from '../../../Controls/AnchoredPopover';
import { PROVENANCE_CLASS_COLORS } from '../../../Controls/Display/provenanceStatus';
import {
  ImportTradesDialog,
  type TradeImportExtras,
  type TradeImportTarget,
} from './import/ImportTradesDialog';
import { bitcoinWalletViews } from '../../../../Core/Workspace/Wallets/walletKinds';

/** IDs drawn once and handed out again in the same order on each replay, so a dry run and the
 * applied edit create the same records. */
function replayableIds() {
  const ids: string[] = [];
  return () => {
    let position = 0;
    return () => {
      if (position === ids.length) ids.push(crypto.randomUUID());
      return ids[position++];
    };
  };
}

/** The Import CSV button of Buys & sells and its dialog. Reviewed drafts, the entities their
 * links create and a saved template become one undoable edit through `importTradeDrafts`;
 * rows the ledger rejects are listed afterwards. */
export function TradeImportAction({
  workspace,
  active,
  onChange,
  onNotice,
  onImported,
  openRequest = 0,
}: {
  workspace: Workspace;
  active: boolean;
  /** Each increase opens the import dialog, for example from the tax area. */
  openRequest?: number;
  onChange: (update: (workspace: Workspace) => Workspace) => void;
  onNotice: (message: string) => void;
  onImported?: () => void;
}) {
  const locale = useLocale();
  const t = useTranslation();
  // References of rows not added are masked while privacy mode is on.
  const { privateText } = useTradesFormat();
  const [open, setOpen] = useState(false);
  const [handledRequest, setHandledRequest] = useState(openRequest);
  if (openRequest !== handledRequest) {
    setHandledRequest(openRequest);
    if (active) setOpen(true);
  }
  const [rejected, setRejected] = useState<{
    anchor: HTMLElement;
    rows: TradeDraftResult<Workspace>['rejected'];
  }>();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const popoverId = useId();
  if (rejected && !active) setRejected(undefined);
  const names = tradeNames(workspace);
  const targets: TradeImportTarget[] = [
    ...(workspace.trades?.venueAccounts ?? []).map((account) => ({
      id: account.id,
      label: names.account(account.id),
      kind: 'venue' as const,
      kycClass: counterpartyClass(workspace, account.counterpartyId),
    })),
    ...bitcoinWalletViews(workspace.wallets).map((wallet) => ({
      id: wallet.id,
      label: wallet.name,
      kind: 'wallet' as const,
    })),
  ];
  const confirm = (drafts: TradeDraft[], target: TradeImportTarget, extras: TradeImportExtras) => {
    // Fixed IDs, so the dry run below and the applied edit create the same records.
    const sequence = replayableIds();
    const now = new Date();
    const counterpartyId = extras.newVenueName && crypto.randomUUID();
    const run = (current: Workspace) => {
      let destination = counterpartyId
        ? createVenueAccount(current, {
            id: target.id,
            name: extras.newVenueName,
            counterpartyId,
            kycClass: extras.kycClass,
            colors: PROVENANCE_CLASS_COLORS,
          })
        : current;
      const account = current.trades?.venueAccounts?.find((venue) => venue.id === target.id);
      if (
        target.kind === 'venue' &&
        account &&
        extras.kycClass &&
        counterpartyClass(current, account.counterpartyId) !== extras.kycClass
      ) {
        destination = setProvenanceClass(
          current,
          [counterpartyReference(account.counterpartyId)],
          extras.kycClass,
          PROVENANCE_CLASS_COLORS,
        );
      }
      return importTradeDrafts(
        destination,
        {
          drafts,
          target: target.kind === 'venue' ? { accountId: target.id } : { walletId: target.id },
          links: extras.links,
          template: extras.template,
          replace: extras.replace,
        },
        // The dialog flagged duplicates; rows still chosen were kept on purpose.
        { colors: PROVENANCE_CLASS_COLORS, createId: sequence(), keepDuplicates: true, now },
      );
    };
    const result = run(workspace);
    if (!result.added.length)
      throw new Error(
        result.rejected[0]?.reason ?? 'None of the chosen rows could be added to the ledger.',
      );
    onChange((current) => run(current).workspace);
    onImported?.();
    const added = t(result.added.length === 1 ? 'Added {count} trade' : 'Added {count} trades', {
      count: result.added.length,
    });
    const skipped = result.rejected.length
      ? t(
          result.rejected.length === 1
            ? '{count} row was not added'
            : '{count} rows were not added',
          { count: result.rejected.length },
        )
      : '';
    onNotice([added, skipped].filter(Boolean).join('; ') + '.');
    if (result.rejected.length && button) setRejected({ anchor: button, rows: result.rejected });
  };
  return (
    <>
      <button
        type="button"
        className="primary"
        ref={setButton}
        disabled={!active}
        onClick={() => setOpen(true)}
      >
        <Upload size={14} aria-hidden="true" />
        {' ' + t('Import CSV')}
      </button>
      {open && (
        <ImportTradesDialog
          targets={targets}
          existing={ledgerTradeIdentities(workspace)}
          covering={enteredCoveringPurchases(workspace)}
          known={knownEntities(workspace)}
          templates={workspace.trades?.importTemplates ?? []}
          onRenameTemplate={(id, name) =>
            onChange((current) => renameImportTemplate(current, id, name))
          }
          onRemoveTemplate={(id) => onChange((current) => removeImportTemplate(current, id))}
          onConfirm={confirm}
          onClose={() => setOpen(false)}
        />
      )}
      {rejected && (
        <AnchoredPopover
          id={popoverId}
          anchor={rejected.anchor}
          title={t('Rows not added')}
          width={380}
          onClose={() => setRejected(undefined)}
        >
          <ul className="trade-rejected">
            {rejected.rows.slice(0, 50).map(({ draft, reason }, index) => (
              <li key={index}>
                <span>
                  {displayDay(draft.occurredAt, locale)} {t(KIND_NAMES[draft.kind])}
                  {draft.externalRef ? ` ${privateText(draft.externalRef)}` : ''}
                </span>
                <small className="muted">{t(reason)}</small>
              </li>
            ))}
          </ul>
          {rejected.rows.length > 50 && (
            <p className="small muted">
              {rejected.rows.length - 50}
              {' ' + t('more not shown.')}
            </p>
          )}
        </AnchoredPopover>
      )}
    </>
  );
}
