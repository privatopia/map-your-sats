import { useRef, useState } from 'react';
import { parseExtendedPublicKey, type Network } from '../../../../Core/Bitcoin';
import { short } from '../../../../Core/Formatting';
import { Private } from '../../../Controls/Display/Private';
import { usePrivate } from '../../../privacyMode';
import {
  createLndWallets,
  lndAddressBudget,
  lndWalletName,
  planManualLndAccounts,
  readLndAccounts,
  LndImportError,
  MAX_LND_EXPORT_BYTES,
  type LndAccountPlan,
} from '../../../../Core/Workspace/Wallets/lndAccounts';
import { createWalletKeyIndex } from '../../../../Core/Workspace/Wallets/walletBulkImport';
import { branchScriptType } from '../../../../Core/Workspace/Wallets/walletDerivation';
import {
  MAX_SCAN_FLOOR,
  MAX_WALLET_NAME_LENGTH,
  type Wallet,
} from '../../../../Core/Workspace/Wallets/wallets';
import type { ScriptType } from '../../../../Core/Bitcoin';

const MAX_WALLETS = 100;
const GROUP_COLOR = '#8e5cd9';
const typeNames: Record<ScriptType, string> = {
  p2wpkh: 'Native SegWit',
  p2tr: 'Taproot',
  'p2sh-p2wpkh': 'Nested SegWit',
  p2pkh: 'Legacy',
};
type WalletPlan = Extract<LndAccountPlan, { kind: 'wallet' }>;

function typeText(plan: WalletPlan): string {
  const change = branchScriptType(plan.policy, 1);
  return change === plan.policy.scriptType
    ? typeNames[plan.policy.scriptType]
    : `${typeNames[plan.policy.scriptType]} receive, ${typeNames[change]} change`;
}

export function LndWalletImport({
  network,
  existingWallets,
  addressesPerBranch,
  onAdd,
}: {
  network: Network;
  existingWallets: readonly Wallet[];
  /** The session's addresses checked per branch, which refresh raises to each scan floor. */
  addressesPerBranch: number;
  onAdd: (wallets: Wallet[]) => void;
}) {
  const [source, setSource] = useState<'json' | 'keys'>('json');
  const reveal = usePrivate();
  const [text, setText] = useState('');
  const [keys, setKeys] = useState({ nested: '', segwit: '', taproot: '' });
  const [hybrid, setHybrid] = useState(true);
  const [groupName, setGroupName] = useState('Umbrel LND');
  const [plans, setPlans] = useState<LndAccountPlan[]>();
  const [deselected, setDeselected] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const coin = network === 'mainnet' ? 0 : 1;

  function review(read: () => LndAccountPlan[]) {
    if (!groupName.trim()) {
      setError('Enter a name for these wallets.');
      return;
    }
    try {
      const planned = read();
      if (!planned.some((plan) => plan.kind === 'wallet')) {
        setError('No on-chain wallet accounts found.');
        setPlans(undefined);
        return;
      }
      setError('');
      setDeselected(new Set());
      setPlans(planned);
    } catch (cause) {
      // Private material is not kept anywhere, including the editable fields.
      if (cause instanceof LndImportError && cause.code === 'private-key') {
        setText('');
        setKeys({ nested: '', segwit: '', taproot: '' });
      }
      setError(cause instanceof Error ? cause.message : 'Could not read the accounts.');
    }
  }

  async function loadFile(file: File) {
    if (file.size > MAX_LND_EXPORT_BYTES) {
      setError('The account list exceeds 5 MB.');
      return;
    }
    try {
      const content = await file.text();
      review(() => readLndAccounts(content, network));
    } catch {
      setError('Could not read the file.');
    }
  }

  if (!plans)
    return (
      <div className="stack">
        <fieldset className="lnd-source" aria-label="Source">
          <label className="lnd-inline-option">
            <input
              type="radio"
              name="lnd-source"
              checked={source === 'json'}
              onChange={() => setSource('json')}
            />
            Account list (JSON)
          </label>
          <label className="lnd-inline-option">
            <input
              type="radio"
              name="lnd-source"
              checked={source === 'keys'}
              onChange={() => setSource('keys')}
            />
            Account keys
          </label>
        </fieldset>
        <label>
          Name
          <input
            maxLength={MAX_WALLET_NAME_LENGTH - 20}
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
          />
        </label>
        {source === 'json' ? (
          <>
            <label>
              Output of lncli wallet accounts list
              <textarea
                className="mono"
                rows={8}
                spellCheck={false}
                data-autofocus
                placeholder='{ "accounts": [ … ] }'
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <p className="muted small">
              The account list identifies your node&apos;s wallet. It is read in this browser and is
              not uploaded. Only the wallets you add are kept, inside the encrypted workspace.
            </p>
          </>
        ) : (
          <>
            {(
              [
                ['nested', 49, 'Nested SegWit'],
                ['segwit', 84, 'Native SegWit'],
                ['taproot', 86, 'Taproot'],
              ] as const
            ).map(([field, purpose, name]) => (
              <label key={field}>
                {name} account key (m/{purpose}&apos;/{coin}&apos;/0&apos;)
                <input
                  className="mono"
                  spellCheck={false}
                  value={keys[field]}
                  onChange={(e) => setKeys((current) => ({ ...current, [field]: e.target.value }))}
                />
              </label>
            ))}
            <label className="lnd-inline-option">
              <input
                type="checkbox"
                checked={hybrid}
                onChange={(e) => setHybrid(e.target.checked)}
              />
              Hybrid m/49&apos; (LND): native SegWit change
            </label>
            <p className="muted small">
              Without the account list, key counts are unknown and refresh uses the gap limit from
              Refresh settings. LND often leaves gaps longer than 20 addresses.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="button-row">
          {source === 'json' && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept=".json,.txt"
                hidden
                data-testid="lnd-accounts-file"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) await loadFile(file);
                }}
              />
              <button type="button" onClick={() => fileInput.current?.click()}>
                Load file
              </button>
            </>
          )}
          <button
            type="button"
            className="primary"
            disabled={source === 'json' ? !text.trim() : !Object.values(keys).some((k) => k.trim())}
            onClick={() =>
              review(() =>
                source === 'json'
                  ? readLndAccounts(text, network)
                  : planManualLndAccounts(keys, hybrid, network),
              )
            }
          >
            Review accounts
          </button>
        </div>
      </div>
    );

  const known = createWalletKeyIndex(existingWallets, network);
  const rows = plans.map((plan, index) => {
    if (plan.kind !== 'wallet') return { plan, index };
    const duplicate = known.find(parseExtendedPublicKey(plan.account.key, network).bip32Key, {
      scriptType: plan.policy.scriptType,
      changeScriptType: plan.policy.changeScriptType,
    });
    return { plan, index, duplicate };
  });
  const chosen = rows.flatMap((row) =>
    row.plan.kind === 'wallet' && !row.duplicate && !deselected.has(row.index) ? [row.plan] : [],
  );
  const channelKeys = plans.filter((plan) => plan.kind === 'channel-keys');
  const budget = lndAddressBudget(chosen, existingWallets, addressesPerBranch);
  const capacity = Math.max(0, MAX_WALLETS - existingWallets.length);
  const capped = chosen.some((plan) => plan.capped);
  const withoutCounts = chosen.some((plan) => !plan.scanFloor);
  return (
    <div className="stack">
      <div className="bulk-wallet-table-wrap">
        <table className="bulk-wallet-table">
          <caption>Accounts to add</caption>
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Add</span>
              </th>
              <th scope="col">Wallet</th>
              <th scope="col">Path</th>
              <th scope="col">Type</th>
              <th scope="col">Addresses checked</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((row) => row.plan.kind !== 'channel-keys')
              .map(({ plan, index, duplicate }) => {
                const ready = plan.kind === 'wallet' && !duplicate;
                const name =
                  plan.kind === 'wallet' ? lndWalletName(groupName, plan) : plan.account.name;
                return (
                  <tr key={index} className={ready ? undefined : 'is-skipped'}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Add ${(name && reveal(name)) || `account ${index + 1}`}`}
                        checked={ready && !deselected.has(index)}
                        disabled={!ready}
                        onChange={(e) =>
                          setDeselected((current) => {
                            const next = new Set(current);
                            if (e.target.checked) next.delete(index);
                            else next.add(index);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td title={plan.account.key ? reveal(plan.account.key) : undefined}>
                      {name && <Private>{name}</Private>}
                      {plan.account.key && (
                        <span className="mono muted">
                          {' '}
                          <Private>{short(plan.account.key)}</Private>
                        </span>
                      )}
                    </td>
                    <td className="mono">{plan.account.derivationPath}</td>
                    <td>{plan.kind === 'wallet' ? typeText(plan) : ''}</td>
                    <td>
                      {plan.kind === 'wallet' && plan.scanFloor
                        ? `${plan.scanFloor.receive.toLocaleString('en-US')} receive · ${plan.scanFloor.change.toLocaleString('en-US')} change`
                        : plan.kind === 'wallet'
                          ? 'Gap limit'
                          : ''}
                    </td>
                    <td className={ready ? undefined : 'muted'}>
                      {plan.kind === 'skipped'
                        ? plan.reason
                        : duplicate
                          ? `Already in workspace as ${reveal(duplicate.name)}`
                          : 'Ready'}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      {channelKeys.length > 0 && (
        <p className="muted small">
          Channel keys, not imported as wallets:{' '}
          <span className="mono">
            {channelKeys.map((plan) => plan.account.derivationPath).join(', ')}
          </span>
        </p>
      )}
      {budget.floor > 0 && budget.fits && (
        <p className="muted small">
          Every refresh checks at least {budget.floor.toLocaleString('en-US')} addresses for these
          wallets, beyond the usual gap limit, because LND skips addresses.
        </p>
      )}
      {!budget.fits && (
        <p className="error-text" role="alert">
          These wallets can need up to {budget.planned.toLocaleString('en-US')} addresses, but the
          workspace has room for{' '}
          {Math.max(0, budget.limit - budget.existing).toLocaleString('en-US')} of its{' '}
          {budget.limit.toLocaleString('en-US')}. Deselect accounts or use a separate workspace.
        </p>
      )}
      {capped && (
        <p className="muted small">
          Some accounts report more keys than the {MAX_SCAN_FLOOR.toLocaleString('en-US')} addresses
          per branch that are checked. Activity beyond that is not found.
        </p>
      )}
      {withoutCounts && (
        <p className="muted small">
          Key counts are unknown, so refresh uses the gap limit from Refresh settings.
        </p>
      )}
      {chosen.length > capacity && (
        <p role="alert" className="error-text">
          This workspace can hold {capacity} more wallets. Deselect {chosen.length - capacity} to
          continue.
        </p>
      )}
      <div className="button-row">
        <button type="button" onClick={() => setPlans(undefined)}>
          Back
        </button>
        <button
          type="button"
          className="primary"
          disabled={!chosen.length || chosen.length > capacity || !budget.fits}
          onClick={() => onAdd(createLndWallets(chosen, groupName, GROUP_COLOR))}
        >
          Add {chosen.length} {chosen.length === 1 ? 'wallet' : 'wallets'}
        </button>
      </div>
    </div>
  );
}
