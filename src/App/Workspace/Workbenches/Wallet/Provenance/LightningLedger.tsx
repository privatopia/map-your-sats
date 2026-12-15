import { useMemo, useState } from 'react';
import { ArrowUpRight, Trash2, Upload } from 'lucide-react';
import { assignOwnAccountTransaction } from '../../../../../Core/Workspace/Counterparties/ownAccounts';
import {
  importLightningEntries,
  lightningLedger,
  lightningOwnTransfers,
  lightningSteps,
  lightningTransactionSuggestions,
  removeLightningLedger,
  type LightningOwnTransferSuggestion,
  type LightningTransactionSuggestion,
} from '../../../../../Core/Workspace/Lightning/ledger';
import type { LightningEntry } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import type { BlackBox } from '../../../../../Core/Workspace/Trades/blackBoxes';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { LIGHTNING_KIND_NAMES } from '../../../../Controls/Display/lightningEntryKind';
import { Private } from '../../../../Controls/Display/Private';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { LightningImportDialog } from './LightningImportDialog';
import { counterpartyName, transactionDate, type ProvenanceEditing } from './provenanceView';

const PAGE = 50;
const SHOWN_TRANSFERS = 5;

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const satsOf = (msat: number) => Math.round(msat / 1000);

/** What the ledgers of all accounts suggest; derived once for the black box list. */
export interface LightningSuggestions {
  transactions: LightningTransactionSuggestion[];
  transfers: LightningOwnTransferSuggestion[];
}

export function useLightningSuggestions(workspace: Workspace): LightningSuggestions {
  // Keyed on what the suggestions read, not the whole workspace: a label or note edit on a
  // node with many channels does not recompute them.
  const { lightning, counterparties, wallets, chainData, network } = workspace;
  const transactions = useMemo(
    () =>
      lightning
        ? lightningTransactionSuggestions({
            lightning,
            counterparties,
            wallets,
            chainData,
            network,
          })
        : [],
    [lightning, counterparties, wallets, chainData, network],
  );
  const transfers = useMemo(
    () => (lightning ? lightningOwnTransfers({ lightning }) : []),
    [lightning],
  );
  return useMemo(() => ({ transactions, transfers }), [transactions, transfers]);
}

/** Whether a box takes Lightning files: a Lightning wallet, or any account with a ledger. */
export function takesLightningFiles(workspace: Workspace, box: BlackBox) {
  return box.kind === 'lightning' || !!lightningLedger(workspace, box.counterpartyId);
}

/** The button that opens the import dialog for one account, and the import as one edit. */
export function LightningImportAction({
  box,
  editing,
}: {
  box: BlackBox;
  editing: ProvenanceEditing;
}) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  if (open && !editing.active) setOpen(false);
  const existing = lightningLedger(editing.workspace, box.counterpartyId)?.entries ?? [];
  const confirm = (entries: LightningEntry[]) => {
    // A dry run on the current workspace surfaces a budget or account error in the dialog.
    const result = importLightningEntries(editing.workspace, box.counterpartyId, entries);
    if (!result.added) throw new Error('Every entry of this file is already imported.');
    editing.onChange(
      (current) => importLightningEntries(current, box.counterpartyId, entries).workspace,
    );
    editing.onNotice(
      t(
        result.added === 1
          ? 'Added 1 Lightning entry to {name}.'
          : 'Added {count} Lightning entries to {name}.',
        { count: result.added.toLocaleString(), name: box.name },
      ),
    );
  };
  return (
    <>
      <button
        className="text-button"
        disabled={!editing.active || editing.busy}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Upload size={13} aria-hidden="true" /> {t('Import Lightning history')}
      </button>
      {open && (
        <LightningImportDialog
          workspace={editing.workspace}
          existing={existing}
          onConfirm={confirm}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * What a box's ledger says beyond its list, shown on the card while it applies: recorded
 * balances that disagree with the ledger, on-chain transactions the ledger names that can be
 * added to the account, and payments that went to another own account. Nothing here is
 * applied without the user; adding a transaction is the same edit as adding it by hand.
 */
export function LightningNotices({
  box,
  editing,
  suggestions,
}: {
  box: BlackBox;
  editing: ProvenanceEditing;
  suggestions: LightningSuggestions;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const { workspace } = editing;
  const disabled = !editing.active || editing.busy;
  const mismatches = box.checks.filter((check) => check.mismatchSats !== undefined);
  // A transaction that already moves the account in or out is settled: once one suggestion
  // for it is accepted, other directions suggested for the same transaction are not offered.
  // Channel outputs a later import added to an accepted deposit are still offered.
  const moved = new Set(
    box.movements.flatMap((entry) =>
      entry.txid && (entry.kind === 'deposit' || entry.kind === 'withdrawal') ? [entry.txid] : [],
    ),
  );
  const transactions = suggestions.transactions.filter(
    (entry) =>
      entry.counterpartyId === box.counterpartyId && (!moved.has(entry.txid) || !!entry.additional),
  );
  const transfers = suggestions.transfers.filter(
    (entry) =>
      entry.from.counterpartyId === box.counterpartyId ||
      entry.to.counterpartyId === box.counterpartyId,
  );
  const ledger = lightningLedger(workspace, box.counterpartyId);
  const entrySats = (ids: readonly string[]) => {
    const wanted = new Set(ids);
    return Math.abs(
      (ledger?.entries ?? [])
        .filter((entry) => wanted.has(entry.id))
        .reduce((sum, entry) => sum + entry.msat, 0),
    );
  };
  const nodeWalletChange = !!box.nodeWalletChangeSats;
  if (!mismatches.length && !transactions.length && !transfers.length && !nodeWalletChange)
    return null;
  return (
    <div className="lightning-notices">
      {nodeWalletChange && (
        <p className="small muted">
          <Amount value={box.nodeWalletChangeSats!} />{' '}
          {t('of channel-opening change stays in this account.')}{' '}
          {t(
            "Add your node's on-chain wallet as a Bitcoin wallet to track this change separately.",
          )}
        </p>
      )}
      {mismatches.map((check) => (
        <p key={check.check.date} className="black-box-issue small">
          {t('The balance recorded on {date} differs from the Lightning history by', {
            date: check.check.date,
          })}{' '}
          <Amount value={check.mismatchSats} signed />.
        </p>
      ))}
      {transactions.length > 0 && (
        <section aria-label={t('On-chain transactions in the Lightning history')}>
          <h4 className="small">{t('On-chain transactions in the Lightning history')}</h4>
          <ul className="black-box-movements">
            {transactions.map((suggestion) => {
              const deposit = suggestion.direction === 'sent';
              const label = `${t(LIGHTNING_KIND_NAMES[suggestion.kind])} ${transactionDate(workspace, suggestion.txid)}`;
              return (
                <li key={`${suggestion.txid}:${suggestion.direction}`}>
                  <span className="provenance-date">
                    {transactionDate(workspace, suggestion.txid)}
                  </span>
                  <span className="black-box-movement-kind">
                    {t(LIGHTNING_KIND_NAMES[suggestion.kind])}
                  </span>
                  <Amount value={satsOf(entrySats(suggestion.entryIds))} />
                  <span className="provenance-actions">
                    <button
                      className="icon-button"
                      aria-label={t('Inspect {label}', { label })}
                      title={t('Inspect')}
                      disabled={!editing.active}
                      onClick={() => editing.onOpenRecord([`tx:${suggestion.txid}`], 'inspect')}
                    >
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                    <button
                      disabled={disabled || suggestion.ambiguous}
                      title={
                        suggestion.ambiguous
                          ? t(
                              'This transaction also pays others. Inspect it and choose the outputs that went into the account.',
                            )
                          : undefined
                      }
                      aria-label={t(
                        deposit
                          ? 'Add {label} as a deposit into {name}'
                          : 'Add {label} as a withdrawal from {name}',
                        { label, name: reveal(box.name) },
                      )}
                      onClick={() => {
                        editing.onChange((current) =>
                          assignOwnAccountTransaction(
                            current,
                            suggestion.counterpartyId,
                            suggestion.txid,
                            suggestion.direction,
                            suggestion.outputIds,
                          ),
                        );
                        editing.onNotice(
                          t(
                            deposit
                              ? 'Deposit into {name} added.'
                              : 'Withdrawal from {name} added.',
                            { name: box.name },
                          ),
                        );
                      }}
                    >
                      {deposit ? t('Add as deposit') : t('Add as withdrawal')}
                    </button>
                  </span>
                  {suggestion.ambiguous && (
                    <p className="small muted">
                      {t(
                        'This transaction also pays others. Inspect it and choose the outputs that went into the account.',
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {transfers.length > 0 && (
        <section aria-label={t('Payments between your own accounts')}>
          <h4 className="small">{t('Payments between your own accounts')}</h4>
          <ul className="black-box-movements">
            {transfers.slice(0, SHOWN_TRANSFERS).map((transfer) => {
              const out = transfer.from.counterpartyId === box.counterpartyId;
              const other = out ? transfer.to.counterpartyId : transfer.from.counterpartyId;
              return (
                <li key={transfer.paymentHash}>
                  <span className="provenance-date">{dayOf(transfer.time)}</span>
                  <span className="black-box-movement-kind">
                    {out ? t('Paid to') : t('Received from')}{' '}
                    <Private>{counterpartyName(workspace, other)}</Private>
                  </span>
                  <Amount value={out ? -transfer.sats : transfer.sats} signed />
                </li>
              );
            })}
          </ul>
          {transfers.length > SHOWN_TRANSFERS && (
            <p className="small muted">
              {t('{count} more not shown.', {
                count: (transfers.length - SHOWN_TRANSFERS).toLocaleString(),
              })}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

/** The imported Lightning history of one account, newest first, and its removal. */
export function LightningLedgerPanel({
  box,
  editing,
}: {
  box: BlackBox;
  editing: ProvenanceEditing;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const [limit, setLimit] = useState(PAGE);
  const ledger = lightningLedger(editing.workspace, box.counterpartyId);
  const steps = useMemo(() => (ledger ? lightningSteps(ledger.entries) : []), [ledger]);
  if (!ledger || !steps.length)
    return (
      <p className="small muted">
        {t('Import the wallet’s payment history to see what happened inside it.')}
      </p>
    );
  const fees = steps.reduce((sum, step) => sum + step.feeSats, 0);
  const newest = steps.slice(-limit).reverse();
  return (
    <div className="lightning-ledger">
      <dl className="black-box-figures">
        <div className="black-box-figure">
          <dt>{t('Entries')}</dt>
          <dd>{steps.length.toLocaleString()}</dd>
        </div>
        <div className="black-box-figure">
          <dt>{t('Period')}</dt>
          <dd>
            {dayOf(steps[0].time)} – {dayOf(steps.at(-1)!.time)}
          </dd>
        </div>
        <div className="black-box-figure">
          <dt>{t('Fees')}</dt>
          <Amount value={fees} as="dd" />
        </div>
      </dl>
      <ol
        className="black-box-movements"
        aria-label={t('Lightning history of {name}', { name: reveal(box.name) })}
      >
        {newest.map(({ entry, time, sats, feeSats }) => {
          const kind = t(LIGHTNING_KIND_NAMES[entry.kind]);
          return (
            <li key={entry.id}>
              <span className="provenance-date">{dayOf(time)}</span>
              <span className="black-box-movement-kind">{kind}</span>
              <Amount value={sats} signed />
              {feeSats > 0 && (
                <span className="small muted">
                  {t('Fee')} <Amount value={feeSats} />
                </span>
              )}
              {entry.note && (
                <span className="small lightning-note" title={reveal(entry.note)}>
                  <Private>{entry.note}</Private>
                </span>
              )}
              {entry.txid && (
                <span className="provenance-actions">
                  <button
                    className="icon-button"
                    aria-label={t('Inspect {label}', { label: `${kind} ${dayOf(time)}` })}
                    title={t('Inspect')}
                    disabled={!editing.active}
                    onClick={() => editing.onOpenRecord([`tx:${entry.txid}`], 'inspect')}
                  >
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {steps.length > limit && (
        <button className="provenance-more" onClick={() => setLimit((current) => current + PAGE)}>
          {t('Show more ({count} remaining)', {
            count: (steps.length - limit).toLocaleString(),
          })}
        </button>
      )}
      <button
        className="text-button"
        disabled={!editing.active || editing.busy}
        onClick={() => {
          editing.onChange((current) => removeLightningLedger(current, box.counterpartyId));
          editing.onNotice(t('Lightning history of {name} removed.', { name: box.name }));
        }}
      >
        <Trash2 size={13} aria-hidden="true" /> {t('Remove Lightning history')}
      </button>
    </div>
  );
}
