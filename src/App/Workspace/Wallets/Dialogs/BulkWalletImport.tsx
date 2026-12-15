import { useEffect, useRef, useState } from 'react';
import type { Network, ScriptType } from '../../../../Core/Bitcoin';
import { short } from '../../../../Core/Formatting';
import { Private } from '../../../Controls/Display/Private';
import { usePrivate } from '../../../privacyMode';
import {
  BulkImportPrivateKeyError,
  bulkWalletStatuses,
  createWalletKeyIndex,
  decideScriptType,
  detectWalletScriptTypes,
  firstReceiveAddress,
  inspectBulkWalletEntry,
  parseBip329Wallets,
  parseWalletLines,
  WALLET_SCRIPT_TYPES,
  MAX_BULK_TEXT_BYTES,
  MAX_BULK_WALLET_ENTRIES,
  type BulkWalletCandidate,
  type BulkWalletEntry,
  type BulkWalletStatus,
  type HistoryLookup,
} from '../../../../Core/Workspace/Wallets/walletBulkImport';
import { containsPrivateMaterial } from '../../../../Core/Workspace/Wallets/privateMaterial';
import { MAX_WALLET_NAME_LENGTH, type Wallet } from '../../../../Core/Workspace/Wallets/wallets';
import { walletWithDescriptor } from '../../../../Core/Workspace/Wallets/descriptorImport';
import {
  LND_HYBRID_NESTED,
  walletScriptPolicyKey,
  type WalletScriptPolicy,
} from '../../../../Core/Workspace/Wallets/walletDerivation';

const MAX_WALLETS = 100;
const PRIVATE_NAME_MESSAGE =
  'A wallet name contains a private key or seed phrase. Nothing was added or kept.';
const typeNames: Record<ScriptType, string> = {
  p2wpkh: 'Native SegWit',
  p2tr: 'Taproot',
  'p2sh-p2wpkh': 'Nested SegWit',
  p2pkh: 'Legacy',
};
const HYBRID_KEY = walletScriptPolicyKey(LND_HYBRID_NESTED);
const HYBRID_NAME = 'Nested, native change (LND)';

/** Type choices for a row: plain script types plus the LND hybrid where the key allows it. */
function typeChoices(row: Row): { value: string; label: string; policy: WalletScriptPolicy }[] {
  const plain = (row.fixedType ? [row.fixedType] : WALLET_SCRIPT_TYPES).map((type) => ({
    value: type as string,
    label: `${typeNames[type]}${row.activity?.includes(type) ? ' · activity' : ''}`,
    policy: { scriptType: type } as WalletScriptPolicy,
  }));
  // A descriptor fixes one script type for both branches.
  if (row.descriptor || (row.fixedType && row.fixedType !== LND_HYBRID_NESTED.scriptType))
    return plain;
  return [...plain, { value: HYBRID_KEY, label: HYBRID_NAME, policy: LND_HYBRID_NESTED }];
}

type Detection = 'checking' | 'detected' | 'ambiguous' | 'no-activity' | 'failed' | 'not-checked';
interface Row extends BulkWalletCandidate {
  id: number;
  selected: boolean;
  detection?: Detection;
  activity?: ScriptType[];
}

function statusText(status: BulkWalletStatus, row: Row, reveal: (text: string) => string): string {
  switch (status.kind) {
    case 'private-key':
      return 'Private key rejected · not kept';
    case 'invalid':
      return status.message;
    case 'duplicate':
      return status.existing
        ? `Already in workspace as ${reveal(status.existing)}`
        : `Same wallet as ${status.earlier ? reveal(status.earlier) : 'an earlier row'}`;
    case 'needs-type':
      return row.detection === 'checking'
        ? 'Checking activity…'
        : row.detection === 'ambiguous'
          ? 'Several types have activity · choose one'
          : row.detection === 'no-activity'
            ? 'No activity found · choose a type'
            : row.detection === 'failed'
              ? 'Activity check failed · choose a type'
              : 'Choose a type';
    case 'ready':
      return row.detection === 'no-activity' ? 'Ready · no activity found' : 'Ready';
  }
}

export function BulkWalletImport({
  network,
  existingWallets,
  canDetect,
  lookup,
  onAdd,
}: {
  network: Network;
  existingWallets: readonly Wallet[];
  canDetect: boolean;
  lookup?: HistoryLookup;
  onAdd: (wallets: Wallet[]) => void;
}) {
  const [text, setText] = useState('');
  const reveal = usePrivate();
  const [rows, setRows] = useState<Row[]>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const detection = useRef<AbortController | undefined>(undefined);
  const nextId = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => detection.current?.abort(), []);

  const update = (id: number, change: (row: Row) => Row) =>
    setRows((current) => current?.map((row) => (row.id === id ? change(row) : row)));

  async function detect(pending: Row[]) {
    detection.current?.abort();
    if (!pending.length) return;
    const controller = new AbortController();
    detection.current = controller;
    for (const row of pending) {
      if (controller.signal.aborted) break;
      try {
        const found = await detectWalletScriptTypes(row.key, network, {
          signal: controller.signal,
          lookup,
        });
        if (controller.signal.aborted) break;
        const decision = decideScriptType(found);
        update(row.id, (current) => ({
          ...current,
          detection: decision.kind,
          activity: found,
          scriptType:
            current.scriptType ?? (decision.kind === 'detected' ? decision.scriptType : undefined),
        }));
      } catch {
        if (controller.signal.aborted) break;
        update(row.id, (current) => ({ ...current, detection: 'failed' }));
      }
    }
    // A newer check owns any rows still marked as checking.
    if (detection.current !== controller) return;
    detection.current = undefined;
    setRows((current) =>
      current?.map((row) =>
        row.detection === 'checking' ? { ...row, detection: 'not-checked' } : row,
      ),
    );
  }

  /** Private material is not kept anywhere: the list, the reviewed rows and the names. */
  function rejectPrivate(message: string) {
    detection.current?.abort();
    setText('');
    setRows(undefined);
    setNotice('');
    setError(message);
  }

  function addEntries(entries: BulkWalletEntry[], skipped: number, source: 'text' | 'file') {
    const keys = createWalletKeyIndex(existingWallets, network);
    const candidates = entries.map((entry) => inspectBulkWalletEntry(entry, network));
    if (candidates.some((candidate) => candidate.privateKey)) {
      rejectPrivate(new BulkImportPrivateKeyError(source).message);
      return;
    }
    const added: Row[] = candidates.map((candidate) => {
      // A key already in the workspace keeps its existing type; no lookups needed.
      const existing =
        candidate.bip32Key && !candidate.scriptType ? keys.find(candidate.bip32Key) : undefined;
      const needsDetection = !!candidate.bip32Key && !candidate.scriptType && !existing;
      return {
        ...candidate,
        name: candidate.name || `Wallet ${nextId.current + 1}`,
        scriptType: candidate.scriptType ?? existing?.scriptType,
        changeScriptType: candidate.scriptType
          ? candidate.changeScriptType
          : existing?.changeScriptType,
        id: nextId.current++,
        selected: true,
        detection: needsDetection ? (canDetect ? 'checking' : 'not-checked') : undefined,
      };
    });
    const combined = [...(rows ?? []), ...added];
    if (combined.length > MAX_BULK_WALLET_ENTRIES) {
      setError(`Review at most ${MAX_BULK_WALLET_ENTRIES} wallets at a time.`);
      return;
    }
    setError('');
    setNotice(skipped ? `${skipped} non-wallet records skipped.` : '');
    setRows(combined);
    if (canDetect) void detect(combined.filter((row) => row.detection === 'checking'));
  }

  function review() {
    try {
      const entries = parseWalletLines(text);
      if (!entries.length) {
        setError('Enter at least one wallet.');
        return;
      }
      addEntries(entries, 0, 'text');
    } catch (cause) {
      if (cause instanceof BulkImportPrivateKeyError) rejectPrivate(cause.message);
      else setError(cause instanceof Error ? cause.message : 'Could not read the wallet list.');
    }
  }

  async function loadFile(file: File) {
    if (file.size > MAX_BULK_TEXT_BYTES) {
      setError('The label file exceeds 5 MB.');
      return;
    }
    try {
      const { entries, ignored } = parseBip329Wallets(await file.text());
      if (!entries.length) {
        setError('No public key records found in this file.');
        return;
      }
      addEntries(entries, ignored, 'file');
    } catch (cause) {
      if (cause instanceof BulkImportPrivateKeyError) rejectPrivate(cause.message);
      else setError(cause instanceof Error ? cause.message : 'Could not read the label file.');
    }
  }

  const fileControl = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".jsonl,.json,.txt"
        hidden
        data-testid="bulk-wallet-file"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) await loadFile(file);
        }}
      />
      <button type="button" onClick={() => fileInput.current?.click()}>
        Load BIP329 file
      </button>
    </>
  );

  if (!rows)
    return (
      <div className="stack">
        <label>
          Wallets
          <textarea
            className="mono"
            rows={8}
            spellCheck={false}
            data-autofocus
            placeholder={`Savings | ${network === 'mainnet' ? 'zpub' : 'vpub'}…\nSpending | ${network === 'mainnet' ? 'xpub' : 'tpub'}… | taproot`}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <p className="muted small">
          One wallet per line: name and key separated by |, tab or ;. Add legacy, nested, segwit,
          taproot or hybrid (LND m/49') as a third field to set the type. A single-signature
          descriptor ending in /&lt;0;1&gt;/* can stand in for the key. Lines starting with # are
          ignored.
        </p>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="button-row">
          {fileControl}
          <button type="button" className="primary" onClick={review} disabled={!text.trim()}>
            Review wallets
          </button>
        </div>
      </div>
    );

  const statuses = bulkWalletStatuses(rows, existingWallets, network);
  const chosen = rows.filter((row, index) => row.selected && statuses[index].kind === 'ready');
  const capacity = Math.max(0, MAX_WALLETS - existingWallets.length);
  const checking = rows.some((row) => row.detection === 'checking');
  return (
    <div className="stack">
      <div className="bulk-wallet-table-wrap">
        <table className="bulk-wallet-table">
          <caption>Wallets to add</caption>
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Add</span>
              </th>
              <th scope="col">Name</th>
              <th scope="col">Key</th>
              <th scope="col">Type</th>
              <th scope="col">First receive address</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const status = statuses[index];
              const usable =
                status.kind === 'ready' ||
                status.kind === 'needs-type' ||
                status.kind === 'invalid';
              const ready = status.kind === 'ready';
              const address =
                row.scriptType && row.bip32Key
                  ? firstReceiveAddress(row.key, network, row.scriptType, row.descriptor)
                  : undefined;
              const label = (row.name.trim() && reveal(row.name.trim())) || `row ${index + 1}`;
              const choices = typeChoices(row);
              const choice = row.scriptType
                ? walletScriptPolicyKey({
                    scriptType: row.scriptType,
                    changeScriptType: row.changeScriptType,
                  })
                : '';
              return (
                <tr key={row.id} className={ready ? undefined : 'is-skipped'}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Add ${label}`}
                      checked={ready && row.selected}
                      disabled={!ready}
                      onChange={(e) =>
                        update(row.id, (current) => ({ ...current, selected: e.target.checked }))
                      }
                    />
                  </td>
                  <td>
                    {row.privateKey ? (
                      '—'
                    ) : (
                      <input
                        aria-label={`Name for row ${index + 1}`}
                        maxLength={MAX_WALLET_NAME_LENGTH}
                        value={row.name}
                        onChange={(e) =>
                          update(row.id, (current) => ({ ...current, name: e.target.value }))
                        }
                      />
                    )}
                  </td>
                  <td className="mono" title={row.key ? reveal(row.key) : undefined}>
                    {row.key ? <Private>{short(row.key)}</Private> : '—'}
                  </td>
                  <td>
                    {row.bip32Key && usable ? (
                      <select
                        aria-label={`Type for ${label}`}
                        value={choice}
                        disabled={choices.length < 2}
                        onChange={(e) => {
                          const policy = choices.find(
                            (item) => item.value === e.target.value,
                          )?.policy;
                          if (!policy) return;
                          update(row.id, (current) => ({
                            ...current,
                            scriptType: policy.scriptType,
                            changeScriptType: policy.changeScriptType,
                            selected: true,
                          }));
                        }}
                      >
                        {!row.scriptType && (
                          <option value="" disabled>
                            Choose type
                          </option>
                        )}
                        {choices.map((item) => (
                          <option key={item.value} value={item.value}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    ) : row.bip32Key && row.scriptType ? (
                      choice === HYBRID_KEY ? (
                        HYBRID_NAME
                      ) : (
                        typeNames[row.scriptType]
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="mono" title={address && reveal(address)}>
                    {address ? <Private>{short(address)}</Private> : '—'}
                  </td>
                  <td className={status.kind === 'ready' ? undefined : 'muted'}>
                    {statusText(status, row, reveal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {notice && <p className="muted small">{notice}</p>}
      {chosen.length > capacity && (
        <p role="alert" className="error-text">
          This workspace can hold {capacity} more wallets. Deselect {chosen.length - capacity} to
          continue.
        </p>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          onClick={() => {
            detection.current?.abort();
            setRows(undefined);
            setNotice('');
            setError('');
          }}
        >
          Edit list
        </button>
        {fileControl}
        {checking && (
          <button type="button" onClick={() => detection.current?.abort()}>
            Stop checking
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={!chosen.length || chosen.length > capacity}
          onClick={() => {
            if (chosen.some((row) => containsPrivateMaterial(row.name))) {
              rejectPrivate(PRIVATE_NAME_MESSAGE);
              return;
            }
            detection.current?.abort();
            onAdd(
              chosen.map((row) =>
                walletWithDescriptor(
                  {
                    id: crypto.randomUUID(),
                    name: row.name.trim(),
                    key: row.key,
                    scriptType: row.scriptType!,
                    ...(row.changeScriptType ? { changeScriptType: row.changeScriptType } : {}),
                    color: '#f7931a',
                    addresses: [],
                  },
                  row.descriptor,
                ),
              ),
            );
          }}
        >
          Add {chosen.length} {chosen.length === 1 ? 'wallet' : 'wallets'}
        </button>
      </div>
    </div>
  );
}
