import { Amount } from '../../../../Controls/Display/Amount';
import { listWalletAddresses } from '../../../../../Core/Workspace/Wallets/walletRecords';
import {
  matchingWalletUtxoObservation,
  type WalletUtxoObservation,
} from '../../../../../Core/Workspace/Wallets/WalletUtxos/walletUtxoObservation';
import { useUtxoStatus } from './useUtxoStatus';
import './utxo-status.css';
import { useTranslation } from '../../../../i18n';
import { HOSTED_MODE } from '../../../../../buildMode';
import {
  TransactionBlockTime,
  TransactionFeeLabel,
} from '../../../../Controls/Display/TransactionBlockTime';
import { transactionStatus } from '../../../../Controls/Display/transactionStatus';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Crosshair,
  EyeOff,
  Pencil,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import {
  outpointReference,
  transactionReference,
  addressReference,
} from '../../../../../Core/Workspace/entityReferences';
import {
  MAX_ANNOTATION_LABEL_LENGTH,
  MAX_ANNOTATION_NOTE_LENGTH,
  type Annotation,
} from '../../../../../Core/Workspace/Annotations/annotations';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import type { AddressBalanceObservation, Transaction } from '../../../../../Core/ChainData';

import type { GraphNode, GraphData } from '../../../GraphState/types';
import { addressBalanceSats } from '../../../../../Core/ChainData/observations';
import { formatLocalTimestamp } from '../../../../Controls/Display/transactionTime';
import { equalOutputCount } from '../../../../../Core/Workspace/Analysis/analysis';
import { isProvablyUnspendable, outputAddress } from '../../../../../Core/Bitcoin';
import { walletCheckAge } from '../../../../../Core/Workspace/Wallets/walletActivity';
import { CopyButton } from '../../../../Controls/CopyButton';
import { VisibilityActions, type VisibilityProps } from '../../../Selection/VisibilityActions';
import { emptyAnnotation } from '../../../../../Core/Workspace/Annotations/emptyAnnotation';
import { IconPicker } from '../../../../Controls/Metadata/IconPicker';
import { OpReturnData } from '../../../../Controls/Display/OpReturnData';
import { indexLoadedSpends } from '../TransactionFlow/transactionFlow';
import type { WalletMatch } from '../../../../../Core/Workspace/Wallets/walletMatches';
import { WalletHelp } from '../../../../Controls/Display/WalletHelp';
import { ResponsiveIdentifier } from '../../../../Controls/Display/ResponsiveIdentifier';
import { usePrivate } from '../../../../privacyMode';
import { bitcoinWalletViews } from '../../../../../Core/Workspace/Wallets/walletKinds';

export function AnnotationEditor({
  annotation,
  onSave,
  editToken,
  editTarget,
  onEditHandled,
  children,
}: {
  annotation: Annotation;
  editToken?: number;
  editTarget?: 'label' | 'icon';
  onEditHandled?: () => void;
  onSave: (a: Annotation, group?: string) => void;
  children?: ReactNode;
}) {
  const t = useTranslation();
  const editGroup = useRef('');
  const labelRef = useRef<HTMLInputElement>(null);
  const previousEditToken = useRef<number | undefined>(undefined);
  const handleEditHandled = useEffectEvent(() => onEditHandled?.());
  useEffect(() => {
    if (editTarget !== 'icon' && editToken && editToken !== previousEditToken.current) {
      labelRef.current?.focus();
      handleEditHandled();
    }
    previousEditToken.current = editToken;
  }, [editToken, editTarget]);
  return (
    <section
      className="panel-section annotation-editor"
      data-tour="annotation-editor"
      aria-label={t('Annotations')}
      onFocusCapture={() => {
        editGroup.current = crypto.randomUUID();
      }}
    >
      <div className="annotation-heading">
        <h3>{t('Annotations')}</h3>
        <div className="annotation-utilities">
          <IconPicker
            compact
            value={annotation.icon}
            openToken={editTarget === 'icon' ? editToken : undefined}
            onOpenHandled={onEditHandled}
            onChange={(icon) => {
              onSave({ ...annotation, icon }, editGroup.current);
            }}
          />
          <label className="annotation-bookmark">
            <input
              type="checkbox"
              checked={annotation.bookmarked}
              onChange={(e) => {
                onSave({ ...annotation, bookmarked: e.target.checked }, editGroup.current);
              }}
            />
            {t('Bookmark')}
          </label>
        </div>
      </div>
      <label>
        {t('Label')}
        <input
          ref={labelRef}
          aria-label={t('Node label')}
          maxLength={MAX_ANNOTATION_LABEL_LENGTH}
          placeholder={t('Add a label')}
          value={annotation.label}
          onChange={(e) => {
            onSave({ ...annotation, label: e.target.value }, editGroup.current);
          }}
        />
      </label>
      <label>
        {t('Notes')}
        <textarea
          aria-label={t('Node notes')}
          rows={3}
          maxLength={MAX_ANNOTATION_NOTE_LENGTH}
          placeholder={t('Add notes')}
          value={annotation.note}
          onChange={(e) => {
            onSave({ ...annotation, note: e.target.value }, editGroup.current);
          }}
        />
      </label>
      {children}
    </section>
  );
}
export function WalletInspector({
  wallet,
  workspace,
  busy,
  canLoadChainData,
  onScan,
  onShowWallet,
  onEdit,
  onRemove,
}: {
  wallet: Wallet;
  workspace: Workspace;
  busy: boolean;
  canLoadChainData: boolean;
  onScan: () => void;
  onShowWallet?: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useTranslation();
  const mask = usePrivate();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirmRemove) keepButton.current?.focus();
    else if (wasConfirming.current) removeButton.current?.focus();
    wasConfirming.current = confirmRemove;
  }, [confirmRemove]);
  const receivedOutputCount = listWalletAddresses(workspace, wallet).reduce(
    (total, address) => total + address.loadedOutputCount,
    0,
  );
  const histories = new Set(
    wallet.addresses.flatMap((a) => a.history?.map((h) => h.tx_hash) ?? []),
  );
  const knownHistory = wallet.addresses.some((address) => address.history !== undefined);
  const pendingCount = wallet.pendingTransactionIds?.length ?? 0;
  const coverage =
    wallet.scanComplete === true
      ? t('Gap limit reached on both branches.')
      : wallet.scanComplete === false
        ? t('Partial scan. Refresh, or raise the limits in Discovery settings.')
        : t('Scan coverage not recorded.');
  return (
    <div className="wallet-inspector">
      <section className="panel-section">
        <div className="wallet-inspector-heading compact-controls">
          <h2>{mask(wallet.name)}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Edit wallet name: {name}', { name: mask(wallet.name) })}
            title={t('Edit wallet name')}
            onClick={onEdit}
          >
            <Pencil size={13} aria-hidden="true" />
          </button>
        </div>
        <p className="wallet-inspector-kind">
          {wallet.changeScriptType
            ? t('Watch-only · {type}, change {change}', {
                type: wallet.scriptType.toUpperCase(),
                change: wallet.changeScriptType.toUpperCase(),
              })
            : t('Watch-only · {type}', { type: wallet.scriptType.toUpperCase() })}
        </p>
        <div className="wallet-refresh-summary compact-controls">
          <button className="primary" disabled={busy || !canLoadChainData} onClick={onScan}>
            <RefreshCw size={13} aria-hidden="true" />
            {t(wallet.scannedAt ? 'Refresh wallet' : 'Scan wallet')}
          </button>
          <p
            className="wallet-inspector-check-age"
            title={wallet.scannedAt ? formatLocalTimestamp(wallet.scannedAt) : undefined}
          >
            {walletCheckAge(wallet.scannedAt)}
          </p>
          {!!wallet.lastActivity?.missingTransactionCount && (
            <p className="wallet-inspector-notice">
              {t(
                '{count} previously recorded transactions were absent from the latest histories. Saved transactions and annotations are retained.',
                { count: wallet.lastActivity.missingTransactionCount },
              )}
            </p>
          )}
        </div>
      </section>
      <section className="panel-section" aria-label={t('Discovery')}>
        <h3>{t('Discovery')}</h3>
        {wallet.scannedAt && (
          <p
            className={
              wallet.scanComplete === false
                ? 'wallet-inspector-notice'
                : 'wallet-inspector-coverage'
            }
          >
            {coverage}
          </p>
        )}
        {pendingCount > 0 && (
          <p className="wallet-inspector-notice" role="status">
            {t(
              pendingCount === 1
                ? '{count} transaction waiting to load. Refresh to continue.'
                : '{count} transactions waiting to load. Refresh to continue.',
              { count: pendingCount },
            )}
          </p>
        )}
        <dl className="details">
          <div>
            <dt>{t('Discovered addresses')}</dt>
            <dd>{wallet.addresses.length}</dd>
          </div>
          <div>
            <dt>{t('Transactions in this wallet')}</dt>
            <dd>
              {knownHistory ? histories.size : t(wallet.scannedAt ? 'Not recorded' : 'Not checked')}
            </dd>
          </div>
          <div>
            <dt>
              {t('Loaded received outputs')}{' '}
              <WalletHelp title={t('About received outputs')}>
                <p>
                  {t(
                    'Loaded outputs matching this wallet, including spent outputs. This count is not an unspent balance.',
                  )}
                </p>
              </WalletHelp>
            </dt>
            <dd>{receivedOutputCount}</dd>
          </div>
        </dl>
        {onShowWallet && (
          <button className="text-button wallet-inspector-show" onClick={onShowWallet}>
            {t('Show wallet matches')}
          </button>
        )}
      </section>
      {(wallet.scannedAt || wallet.lastActivity) && (
        <section className="panel-section wallet-inspector-last-check" aria-label={t('Last check')}>
          <h3>{t('Last check')}</h3>
          {wallet.scannedAt && (
            <p className="wallet-inspector-timestamp">
              {t('Last checked')}{' '}
              <time dateTime={wallet.scannedAt}>
                {formatLocalTimestamp(wallet.scannedAt) ?? t('Unknown time')}
              </time>
            </p>
          )}
          <dl className="details">
            {wallet.lastActivity && (
              <>
                <div>
                  <dt>{t('Added to workspace')}</dt>
                  <dd>{wallet.lastActivity.addedTransactionCount}</dd>
                </div>
                <div>
                  <dt>{t('Transactions refreshed')}</dt>
                  <dd>{wallet.lastActivity.refreshedTransactionCount}</dd>
                </div>
              </>
            )}
            {wallet.scanGap !== undefined && (
              <div>
                <dt>{t('Gap limit used')}</dt>
                <dd>{wallet.scanGap}</dd>
              </div>
            )}
            {wallet.scanLimit !== undefined && (
              <div>
                <dt>{t('Address limit used')}</dt>
                <dd>{t('{count} per branch', { count: wallet.scanLimit.toLocaleString() })}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
      <details className="panel-section selection-evidence wallet-inspector-key">
        <summary>
          <span>{t('Extended public key')}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="evidence-body">
          <p className="mono wrap">{wallet.key}</p>
        </div>
      </details>
      <div
        className="panel-section wallet-inspector-removal compact-controls"
        onKeyDown={(event) => {
          if (confirmRemove && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setConfirmRemove(false);
          }
        }}
      >
        {confirmRemove ? (
          <>
            <p className="small">
              {t('Remove {name}? Loaded transactions and annotations stay in the workspace.', {
                name: mask(wallet.name),
              })}
            </p>
            <div className="wallet-inspector-remove-actions">
              <button ref={keepButton} onClick={() => setConfirmRemove(false)}>
                {t('Keep wallet')}
              </button>
              <button className="danger" disabled={busy} onClick={onRemove}>
                {t('Remove wallet')}
              </button>
            </div>
          </>
        ) : (
          <button
            ref={removeButton}
            className="text-button danger"
            disabled={busy}
            onClick={() => setConfirmRemove(true)}
          >
            {t('Remove wallet')}
          </button>
        )}
      </div>
    </div>
  );
}

interface NodeInspectorProps extends VisibilityProps {
  tagsPanel?: ReactNode;
  walletMatch?: WalletMatch;
  onSelectWallet: (id: string) => void;
  onNotify: (message: string) => void;
  walletUtxoObservation?: WalletUtxoObservation;
  addressBalance?: AddressBalanceObservation;
  activeWorkspace: Workspace;
  selected: GraphNode;
  tx?: Transaction;
  graph: GraphData;
  busy: boolean;
  canLoadChainData: boolean;
  annotationKey: string;
  chainDataDisabledReason?: string;
  editToken?: number;
  editTarget?: 'label' | 'icon';
  onEditHandled?: () => void;
  onExpand: (direction: 'funding' | 'spending') => void;
  onSelectNode?: (id: string) => void;
  /** Opens the entity in Flow, adding it back to the workspace if it was hidden or removed. */
  onShowInFlow?: () => void;
  canRemove?: boolean;
  onRefresh: () => void;
  onRefreshAddressBalance?: () => void;
  onRemove: () => void;
  onSave: (annotation: Annotation, group?: string) => void;
}
export function NodeInspector({
  tagsPanel,
  walletMatch,
  onSelectWallet,
  onNotify,
  walletUtxoObservation,
  addressBalance,
  activeWorkspace,
  selected,
  tx,
  graph,
  busy,
  canLoadChainData,
  annotationKey,
  chainDataDisabledReason,
  editToken,
  editTarget,
  onEditHandled,
  onExpand,
  onSelectNode,
  onShowInFlow,
  canRemove,
  graphNodeIds,
  hiddenNodeIds = [],
  onSetHidden,
  onRefresh,
  onRefreshAddressBalance,
  onRemove,
  onSave,
}: NodeInspectorProps) {
  const t = useTranslation();
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const mask = usePrivate();
  const loadedSpends = useMemo(
    () => indexLoadedSpends(activeWorkspace.chainData.transactions),
    [activeWorkspace.chainData.transactions],
  );
  const spendingByNode = useMemo(() => {
    const creatingNodes = new Map(
      graph.nodes
        .filter((node) => node.kind === 'output' && node.txid)
        .map((node) => [node.id, transactionReference(node.txid!)]),
    );
    const index = new Map<string, Set<string>>();
    // Retain the graph's exact scope and link order for transaction-level navigation.
    for (const link of graph.links) {
      if (link.kind !== 'spends') continue;
      for (const id of [link.source, creatingNodes.get(link.source)]) {
        if (!id) continue;
        const targets = index.get(id) ?? new Set<string>();
        targets.add(link.target);
        index.set(id, targets);
      }
    }
    return index;
  }, [graph]);
  const spendingNodes = useMemo(
    () =>
      [...(spendingByNode.get(selected.id) ?? [])].filter(
        (id) => id.startsWith('tx:') && !!activeWorkspace.chainData.transactions[id.slice(3)],
      ),
    [spendingByNode, selected.id, activeWorkspace.chainData.transactions],
  );
  const selectedHidden = hiddenNodeIds.includes(selected.id);
  const selectedNotOnGraph = graphNodeIds !== undefined && !graphNodeIds.includes(selected.id);
  const unavailable = busy
    ? t('Wait for the current operation to finish.')
    : chainDataDisabledReason ||
      (!canLoadChainData
        ? activeWorkspace.demo
          ? t('Live lookups are disabled for this legacy synthetic workspace.')
          : t('Connect to a node on this workspace network to expand its paths.')
        : undefined);
  const hasPrevious = !tx || tx.vin.some((input) => !!input.txid);
  const hasSavedFunding =
    !!tx &&
    (selected.kind === 'output' ||
      tx.vin.some((input) => input.txid && activeWorkspace.chainData.transactions[input.txid]));
  const previousReason =
    (hasSavedFunding && !busy ? undefined : unavailable) ||
    (selected.kind === 'address' || !selected.txid
      ? t('Select a transaction or output to load its previous transactions.')
      : !hasPrevious && selected.kind !== 'output'
        ? t('Coinbase transactions do not have previous transactions.')
        : undefined);
  const selectedOutput =
    selected.kind === 'output' ? tx?.vout.find((output) => output.n === selected.vout) : undefined;
  const address = selected.address ?? (selectedOutput ? outputAddress(selectedOutput) : undefined);
  const utxo = useUtxoStatus(
    activeWorkspace.id,
    activeWorkspace.network,
    selected.kind === 'output' ? selected.txid : undefined,
    selected.kind === 'output' ? selected.vout : undefined,
    selectedOutput,
  );
  const walletObservation =
    selected.kind === 'output'
      ? matchingWalletUtxoObservation(
          walletUtxoObservation,
          activeWorkspace,
          selected.txid,
          selected.vout,
        )
      : undefined;
  const showWalletObservation =
    !!walletObservation &&
    (!utxo.observation ||
      Date.parse(walletObservation.checkedAt) > Date.parse(utxo.observation.checkedAt));
  const unspendable = selectedOutput !== undefined && isProvablyUnspendable(selectedOutput);
  const hasSavedSpending =
    selected.kind === 'output'
      ? loadedSpends.has(selected.id)
      : !!tx?.vout.some((output) => loadedSpends.has(outpointReference(tx.txid, output.n)));
  const spendingReason =
    (hasSavedSpending && !busy ? undefined : unavailable) ||
    // Spender lookups walk foreign addresses: the hosted site does not ask a public server.
    (HOSTED_MODE && !hasSavedSpending
      ? t('Finding spending transactions needs your own Map Your Sats installation.')
      : undefined) ||
    (unspendable ? t('OP_RETURN outputs are unspendable.') : undefined) ||
    (selected.kind === 'address'
      ? t('Select a transaction or output to find spending transactions.')
      : !tx
        ? t('Load the transaction that created this output before finding its spends.')
        : undefined);
  const spendingCount = spendingNodes.length;
  const identifier = selected.id.replace(/^(tx|out|addr):/, '');
  const previousHint = !tx
    ? t('Load the transaction that created this output.')
    : selected.kind === 'output'
      ? t('Open only the transaction that created this output.')
      : t("Load the source transactions of this transaction's inputs.");
  const spendingHint =
    selected.kind === 'output'
      ? t('Find transactions that spend this specific output.')
      : t('Find transactions that spend any output of this transaction.');
  const traceReasons = [...new Set([previousReason, spendingReason].filter(Boolean) as string[])];
  const cautions: string[] = [];
  if (tx) {
    if ((tx.status?.confirmations ?? 0) < 0) cautions.push(t('Conflicted at fetch'));
    const equal = equalOutputCount(tx);
    if (equal >= 3) cautions.push(t('{count} equal outputs, inspect carefully', { count: equal }));
  }
  const relatedNav = !!onSelectNode && spendingCount > 0;
  const hasEvidence = selected.kind === 'output' || !!tx || !!selected.address;
  const showRefresh = !!selected.txid && !!tx && !activeWorkspace.demo;
  const showRemove =
    selected.kind === 'transaction'
      ? !!tx && canRemove !== false
      : selected.kind === 'address' && canRemove === true;
  return (
    <>
      <div className="panel-section selection-heading">
        <div className="selection-top">
          <span className="eyebrow">
            {selected.kind === 'output' ? 'TRANSACTION OUTPUT' : selected.kind.toUpperCase()}
            {selected.kind === 'transaction' && tx && (
              <span
                className="selection-title-io"
                title={`${tx.vin.length} inputs / ${tx.vout.length} outputs`}
                aria-label={`${tx.vin.length} inputs / ${tx.vout.length} outputs`}
              >
                {' '}
                ({tx.vin.length}/{tx.vout.length})
              </span>
            )}
          </span>
          <div className="selection-node-actions">
            {selected.kind === 'output' && selected.txid && selected.vout !== undefined && (
              <button
                type="button"
                className="icon-button"
                aria-label={t('Check current UTXO status')}
                aria-busy={!!utxo.loading}
                disabled={!!unavailable || utxo.loading}
                title={
                  unavailable ||
                  (utxo.loading
                    ? t('Checking UTXO status…')
                    : t('Check current UTXO status, including mempool spends'))
                }
                onClick={async () => {
                  const result = await utxo.check();
                  if (!result) return;
                  // The toast masks the outpoint as a whole while privacy mode is on.
                  const outpoint = `${short(selected.txid!)}:${selected.vout}`;
                  if (result.error) {
                    onNotify(t('{outpoint}: UTXO status check failed. Try again.', { outpoint }));
                  } else if (result.observation) {
                    const observation = result.observation;
                    const status = t(
                      observation.status === 'unspent'
                        ? 'Unspent at check'
                        : 'Not in current UTXO set',
                    );
                    const detail = t(
                      observation.status === 'unspent'
                        ? 'Status can change.'
                        : 'May be spent or absent from this node’s chain and mempool. This does not identify a spending transaction.',
                    );
                    onNotify(
                      t('{outpoint}: {status} ({time}). Mempool included. {detail}', {
                        outpoint,
                        status,
                        time: formatLocalTimestamp(observation.checkedAt) ?? t('Unknown time'),
                        detail,
                      }),
                    );
                  }
                }}
              >
                <RefreshCw size={15} className={utxo.loading ? 'spin' : undefined} />
              </button>
            )}
            <VisibilityActions
              nodeId={selected.id}
              transaction={selected.kind === 'transaction' ? tx : undefined}
              graphNodeIds={graphNodeIds}
              hiddenNodeIds={hiddenNodeIds}
              onSetHidden={onSetHidden}
            />
            {onShowInFlow && !selectedHidden && !selectedNotOnGraph && (
              <button
                type="button"
                className="icon-button"
                title={t('Show in Flow')}
                aria-label={t('Show in Flow')}
                onClick={onShowInFlow}
              >
                <Crosshair size={15} />
              </button>
            )}
          </div>
        </div>
        {(selectedHidden || selectedNotOnGraph) && (
          <div className="selection-hidden-state">
            <span className="entity-hidden-badge">
              <EyeOff size={12} /> {t(selectedNotOnGraph ? 'Not in workspace' : 'Hidden')}
            </span>
            {onShowInFlow && (
              <button type="button" className="text-button" onClick={onShowInFlow}>
                {t(selectedNotOnGraph ? 'Add and show in Flow' : 'Unhide and show in Flow')}
              </button>
            )}
          </div>
        )}
        {activeWorkspace.annotations.entities[selected.id]?.label && (
          <h2>{mask(activeWorkspace.annotations.entities[selected.id].label)}</h2>
        )}
        <dl className="selection-facts">
          <div>
            <dt>
              {t(
                selected.kind === 'output'
                  ? 'Outpoint'
                  : selected.kind === 'address'
                    ? 'Address'
                    : 'Transaction',
              )}
            </dt>
            <dd>
              <code
                title={mask(identifier)}
                className={selected.kind === 'output' ? 'outpoint-identity' : undefined}
              >
                <ResponsiveIdentifier value={identifier} preferFull />
              </code>
              <CopyButton
                value={identifier}
                label={t(
                  selected.kind === 'output'
                    ? 'Copy outpoint'
                    : selected.kind === 'address'
                      ? 'Copy address'
                      : 'Copy transaction ID',
                )}
              />
            </dd>
          </div>
          {selected.kind === 'output' && selected.txid && (
            <div>
              <dt>{t('Transaction')}</dt>
              <dd>
                <button
                  type="button"
                  className="text-button"
                  disabled={!!previousReason}
                  title={
                    previousReason ||
                    t('Open creating transaction: {txid}', { txid: mask(selected.txid) })
                  }
                  aria-label={t('Open creating transaction: {txid}', {
                    txid: mask(selected.txid),
                  })}
                  onClick={() => {
                    if (tx && onSelectNode) onSelectNode(transactionReference(tx.txid));
                    else onExpand('funding');
                  }}
                >
                  <code>
                    <ResponsiveIdentifier value={selected.txid} preferFull />
                  </code>
                </button>
                <CopyButton value={selected.txid} label={t('Copy transaction ID')} />
              </dd>
            </div>
          )}
          {selected.kind !== 'address' && (selected.kind === 'output' || address) && (
            <div>
              <dt>{t('Address')}</dt>
              <dd>
                {address ? (
                  <>
                    <button
                      type="button"
                      className="text-button"
                      disabled={!onSelectNode}
                      title={t('Add and select address: {address}', { address: mask(address) })}
                      aria-label={t('Add and select address: {address}', {
                        address: mask(address),
                      })}
                      onClick={() => onSelectNode?.(addressReference(address))}
                    >
                      <code>
                        <ResponsiveIdentifier value={address} preferFull />
                      </code>
                    </button>
                    <CopyButton value={address} label={t('Copy address')} />
                  </>
                ) : (
                  <span className="muted">{t(selectedOutput ? 'None' : 'Unknown')}</span>
                )}
              </dd>
            </div>
          )}
          {(tx || selected.kind === 'output') && (
            <div>
              <dt>{t('Block')}</dt>
              <dd>
                <TransactionBlockTime transaction={tx} workspace={activeWorkspace} />
              </dd>
            </div>
          )}
          <div>
            <dt>{t(selected.kind === 'address' ? 'Balance' : 'Value')}</dt>
            {selected.kind === 'address' ? (
              <dd>
                <Amount value={addressBalanceSats(addressBalance)} unknown={t('Unknown')} />
                {onRefreshAddressBalance && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={!!unavailable}
                      onClick={onRefreshAddressBalance}
                    >
                      {t('Refresh')}
                    </button>
                  </>
                )}
              </dd>
            ) : (
              <Amount as="dd" value={selected.value} />
            )}
          </div>
          {selected.kind === 'address' && addressBalance && (
            <div className="selection-facts-unlabeled">
              <span aria-hidden="true" />
              <span className="selection-observation">
                {addressBalance && (
                  <small className="selection-observation-time">
                    {t('Checked {time}', {
                      time: formatLocalTimestamp(addressBalance.checkedAt) ?? t('Unknown time'),
                    })}
                  </small>
                )}
              </span>
            </div>
          )}
          {selected.kind === 'transaction' && tx && transactionStatus(tx).kind === 'confirmed' && (
            <div>
              <dt>{t('Fee')}</dt>
              <dd>
                <TransactionFeeLabel transaction={tx} workspace={activeWorkspace} />
              </dd>
            </div>
          )}
        </dl>
        {selectedOutput && <OpReturnData hex={selectedOutput.scriptPubKey.hex} />}
        {cautions.length > 0 && (
          <p className="selection-caution">
            <TriangleAlert size={13} />
            {cautions.join(' · ')}
          </p>
        )}
        {selected.kind !== 'address' && (
          <>
            <div className="selection-trace">
              <button
                disabled={!!previousReason}
                title={previousReason || previousHint}
                onClick={() => onExpand('funding')}
              >
                <ArrowDownLeft size={13} />
                {t(selected.kind === 'output' ? 'Open creating tx' : 'Load previous txs')}
              </button>
              <button
                disabled={!!spendingReason}
                title={spendingReason || spendingHint}
                onClick={() => onExpand('spending')}
              >
                <ArrowUpRight size={13} />
                {t('Find spending txs')}
              </button>
            </div>
            {traceReasons.map((reason) => (
              <p key={reason} className="small muted trace-reason">
                {reason}
              </p>
            ))}
          </>
        )}
        {relatedNav && (
          <div className="related-transactions">
            {spendingNodes.slice(0, 5).map((id) => (
              <button
                key={id}
                type="button"
                className="text-button"
                title={mask(id.slice(3))}
                onClick={() => onSelectNode?.(id)}
              >
                <span>{t('Spending tx:')}</span>{' '}
                <code>
                  <ResponsiveIdentifier value={id.slice(3)} preferFull />
                </code>
              </button>
            ))}
            {spendingCount > 5 && (
              <small className="muted">
                {t('Showing 5 of {count} loaded spending transactions.', {
                  count: spendingCount,
                })}
              </small>
            )}
          </div>
        )}
      </div>
      <AnnotationEditor
        key={annotationKey}
        annotation={activeWorkspace.annotations.entities[selected.id] ?? emptyAnnotation}
        editToken={editToken}
        editTarget={editTarget}
        onEditHandled={onEditHandled}
        onSave={onSave}
      >
        {tagsPanel}
      </AnnotationEditor>
      {walletMatch && (
        <section className="panel-section selection-wallet" aria-label={t('Wallet')}>
          <div className="section-title">
            <h3>{t('Wallet')}</h3>
            <WalletHelp title={t('About wallet association')}>
              {t(
                walletMatch.kind === 'transaction'
                  ? 'A loaded input or output matches a derived address in a listed watch-only wallet. This does not assign the whole transaction to that wallet.'
                  : 'This address or output script matches a derived address in a listed watch-only wallet. This is a local script match, independent of labels and tags.',
              )}
            </WalletHelp>
          </div>
          <span className="small muted">
            {t(
              walletMatch.kind === 'transaction'
                ? 'Matching input or output'
                : 'Address/script match',
            )}
          </span>
          {bitcoinWalletViews(activeWorkspace.wallets)
            .filter((wallet) => walletMatch.walletIds.includes(wallet.id))
            .map((wallet) => (
              <button
                key={wallet.id}
                type="button"
                className="text-button selection-wallet-link"
                onClick={() => onSelectWallet(wallet.id)}
              >
                <span className="tag-dot" style={{ backgroundColor: wallet.color }} />
                <span>{mask(wallet.name)}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            ))}
        </section>
      )}
      {hasEvidence && (
        <details
          className="panel-section selection-evidence"
          open={evidenceOpen}
          onToggle={(event) => setEvidenceOpen((event.currentTarget as HTMLDetailsElement).open)}
        >
          <summary>
            <span>{t('More details')}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <div className="evidence-body">
            {(walletObservation || utxo.observation) && (
              <section className="utxo-status" aria-label={t('Current UTXO status')}>
                {showWalletObservation && walletObservation ? (
                  <div>
                    <strong>{t('Unspent at wallet check')}</strong>
                    <small>
                      <time dateTime={walletObservation.checkedAt}>
                        {formatLocalTimestamp(walletObservation.checkedAt) ?? t('Unknown time')}
                      </time>
                      {' · '}
                      {t('Status can change')}
                    </small>
                  </div>
                ) : (
                  utxo.observation && (
                    <div>
                      <strong>
                        {t(
                          utxo.observation.status === 'unspent'
                            ? 'Unspent at check'
                            : 'Not in current UTXO set',
                        )}
                      </strong>
                      <small>
                        {t('Checked')}{' '}
                        <time dateTime={utxo.observation.checkedAt}>
                          {formatLocalTimestamp(utxo.observation.checkedAt) ?? t('Unknown time')}
                        </time>
                        {' · '}
                        {t('Mempool included')}
                      </small>
                      <small>
                        {t(
                          utxo.observation.status === 'unspent'
                            ? 'Snapshot from your node; status can change.'
                            : 'May be spent or absent from this node’s chain and mempool. This does not identify a spending transaction.',
                        )}
                      </small>
                    </div>
                  )
                )}
              </section>
            )}
            {selected.kind === 'output' && (
              <dl className="details">
                <div>
                  <dt>{t('Output index')}</dt>
                  <dd>{selected.vout ?? t('Unknown')}</dd>
                </div>
                <div>
                  <dt>{t('Script type')}</dt>
                  <dd>{selectedOutput?.scriptPubKey.type ?? t('Unknown')}</dd>
                </div>
              </dl>
            )}
            {tx && (
              <dl className="details">
                <div>
                  <dt>{t('Inputs / outputs')}</dt>
                  <dd>
                    {tx.vin.length} / {tx.vout.length}
                  </dd>
                </div>
                <div>
                  <dt>{t('State at fetch')}</dt>
                  {/* A block height identifies the transaction; a plain status does not. */}
                  <dd title={transactionStatus(tx).title}>
                    {tx.status?.confirmations && tx.status?.confirmations > 0
                      ? t('{count} confirmations', {
                          count: mask(String(tx.status?.confirmations)),
                        })
                      : transactionStatus(tx).label.startsWith('#')
                        ? mask(transactionStatus(tx).label)
                        : t(transactionStatus(tx).label)}
                  </dd>
                </div>
                {typeof tx.vsize === 'number' ? (
                  <div>
                    <dt>{t('Virtual size')}</dt>
                    <dd>{tx.vsize.toLocaleString()} vB</dd>
                  </div>
                ) : null}
                {equalOutputCount(tx) >= 3 && (
                  <div>
                    <dt>{t('Equal outputs')}</dt>
                    <dd>{t('{count} · inspect carefully', { count: equalOutputCount(tx) })}</dd>
                  </div>
                )}
              </dl>
            )}
          </div>
        </details>
      )}
      {(showRefresh || showRemove) && (
        <div className="panel-section selection-footer">
          {showRefresh && (
            <button
              className="text-button"
              disabled={!!unavailable}
              title={unavailable}
              onClick={onRefresh}
            >
              <RefreshCw size={13} />
              {t('Refresh transaction')}
            </button>
          )}
          {showRemove && (
            <button className="text-button danger" disabled={busy} onClick={onRemove}>
              {t(
                selected.kind === 'address'
                  ? 'Stop watching address'
                  : 'Remove transaction from workspace',
              )}
            </button>
          )}
        </div>
      )}
    </>
  );
}
