import { useId, useState } from 'react';
import { Upload } from 'lucide-react';
import {
  addTradeDrafts,
  ledgerTradeIdentities,
  type TradeDraftResult,
} from '../../../../Core/Workspace/Trades/addTradeDrafts';
import type { TradeDraft } from '../../../../Core/Workspace/Trades/tradeDraft';
import { tradeNames } from '../../../../Core/Workspace/Trades/tradeExports';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { AnchoredPopover } from '../../../Controls/AnchoredPopover';
import { ImportTradesDialog, type TradeImportTarget } from './import/ImportTradesDialog';

/** The Import CSV button of Buys & sells and its dialog. Reviewed drafts become trades in one
 * undoable edit through `addTradeDrafts`; rows the ledger rejects are listed afterwards. */
export function TradeImportAction({
  workspace,
  active,
  onChange,
  onNotice,
}: {
  workspace: Workspace;
  active: boolean;
  onChange: (update: (workspace: Workspace) => Workspace) => void;
  onNotice: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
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
    })),
    ...workspace.wallets.definitions.map((wallet) => ({
      id: wallet.id,
      label: wallet.name,
      kind: 'wallet' as const,
    })),
  ];
  const confirm = (drafts: TradeDraft[], target: TradeImportTarget) => {
    // Fixed IDs, so the preview below and the applied edit create the same trades.
    const ids = drafts.map(() => crypto.randomUUID());
    const run = (current: Workspace) => {
      const queue = ids.values();
      return addTradeDrafts(
        current,
        drafts,
        target.kind === 'venue' ? { accountId: target.id } : { walletId: target.id },
        // The dialog flagged duplicates; rows still chosen were kept on purpose.
        { keepDuplicates: true, createId: () => queue.next().value ?? crypto.randomUUID() },
      );
    };
    const result = run(workspace);
    if (!result.added.length)
      throw new Error(
        result.rejected[0]?.reason ?? 'None of the chosen rows could be added to the ledger.',
      );
    onChange((current) => run(current).workspace);
    onNotice(
      `Added ${result.added.length.toLocaleString()} trades${
        result.rejected.length
          ? `; ${result.rejected.length.toLocaleString()} rows were not added`
          : ''
      }.`,
    );
    if (result.rejected.length && button) setRejected({ anchor: button, rows: result.rejected });
  };
  return (
    <>
      <button
        type="button"
        ref={setButton}
        disabled={!active || !targets.length}
        title={targets.length ? undefined : 'Add a venue account or a wallet first'}
        onClick={() => setOpen(true)}
      >
        <Upload size={14} aria-hidden="true" /> Import CSV
      </button>
      {open && (
        <ImportTradesDialog
          targets={targets}
          existing={ledgerTradeIdentities(workspace)}
          onConfirm={confirm}
          onClose={() => setOpen(false)}
        />
      )}
      {rejected && (
        <AnchoredPopover
          id={popoverId}
          anchor={rejected.anchor}
          title="Rows not added"
          width={380}
          onClose={() => setRejected(undefined)}
        >
          <ul className="trade-rejected">
            {rejected.rows.slice(0, 50).map(({ draft, reason }, index) => (
              <li key={index}>
                <span>
                  {draft.occurredAt.slice(0, 10)} {draft.kind}
                  {draft.externalRef ? ` ${draft.externalRef}` : ''}
                </span>
                <small className="muted">{reason}</small>
              </li>
            ))}
          </ul>
          {rejected.rows.length > 50 && (
            <p className="small muted">{rejected.rows.length - 50} more not shown.</p>
          )}
        </AnchoredPopover>
      )}
    </>
  );
}
