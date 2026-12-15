import { useState } from 'react';
import { parseExtendedPublicKey, type Network, type ScriptType } from '../../../../Core/Bitcoin';
import { MAX_WALLET_NAME_LENGTH, type Wallet } from '../../../../Core/Workspace/Wallets/wallets';
import {
  deriveWalletAddresses,
  inspectExtendedPublicKey,
  isAccountLevelKey,
} from '../../../../Core/Workspace/Wallets/walletDerivation';
import {
  directBranchDescriptor,
  looksLikeDescriptor,
  parseWalletDescriptor,
  walletWithDescriptor,
  type ParsedWalletDescriptor,
} from '../../../../Core/Workspace/Wallets/descriptorImport';
import {
  presetKeyWarning,
  walletPreset,
  WALLET_PRESETS,
  type WalletPresetAccount,
  type WalletSource,
} from '../../../../Core/Workspace/Wallets/walletPresets';
import { findPrivateMaterial } from '../../../../Core/Workspace/Wallets/privateMaterial';
import { Private } from '../../../Controls/Display/Private';

const scriptNames: Record<ScriptType, string> = {
  p2wpkh: 'Native SegWit · P2WPKH',
  'p2sh-p2wpkh': 'Nested SegWit · P2SH-P2WPKH',
  p2pkh: 'Legacy · P2PKH',
  p2tr: 'Taproot · BIP86',
};
const PREVIEW_COUNT = 3;
const PRIVATE_MESSAGE =
  'The text contains a private key or recovery phrase. Nothing was kept. Paste the watch-only key or descriptor.';

/** What the paste field holds. */
type Pasted =
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  | { kind: 'descriptor'; descriptor: ParsedWalletDescriptor }
  | { kind: 'key'; key: string; fixedType?: ScriptType; accountLevel: boolean };

function readPasted(text: string, network: Network): Pasted {
  const trimmed = text.trim();
  if (!trimmed) return { kind: 'empty' };
  try {
    if (looksLikeDescriptor(trimmed))
      return { kind: 'descriptor', descriptor: parseWalletDescriptor(trimmed, network) };
    const { encoding } = parseExtendedPublicKey(trimmed, network);
    return {
      kind: 'key',
      key: trimmed,
      fixedType: encoding.script,
      accountLevel: isAccountLevelKey(trimmed, network),
    };
  } catch (cause) {
    return {
      kind: 'invalid',
      message: cause instanceof Error ? cause.message : 'Invalid extended public key.',
    };
  }
}

/** Add one wallet from a preset source, an account key or a single-signature descriptor. */
export function SingleWalletForm({
  network,
  onAdd,
  onAddMany,
}: {
  network: Network;
  onAdd: (wallet: Wallet) => void;
  /** Adds the main wallet and its extra script types (Samourai postmix) at once. */
  onAddMany?: (wallets: Wallet[]) => void;
}) {
  const [source, setSource] = useState<WalletSource>('other');
  const preset = walletPreset(source);
  const [accountId, setAccountId] = useState('');
  const account: WalletPresetAccount | undefined =
    preset.accounts.find((item) => item.id === accountId) ?? preset.accounts[0];
  const [name, setName] = useState('Personal wallet');
  const [nameEdited, setNameEdited] = useState(false);
  const [key, setKey] = useState('');
  const [chosenScript, setChosenScript] = useState<ScriptType>('p2wpkh');
  const [direct, setDirect] = useState(false);
  const [alsoTypes, setAlsoTypes] = useState(false);
  const [error, setError] = useState('');
  const [previewRequested, setPreviewRequested] = useState(false);

  // A private key or phrase is cleared at once and never kept in state.
  const pasted = readPasted(key, network);
  const script: ScriptType =
    pasted.kind === 'descriptor'
      ? pasted.descriptor.scriptType
      : pasted.kind === 'key' && pasted.fixedType
        ? pasted.fixedType
        : (account?.scriptType ?? chosenScript);
  const scriptFixed =
    pasted.kind === 'descriptor' || (pasted.kind === 'key' && !!pasted.fixedType) || !!account;
  const needsDirectChoice = pasted.kind === 'key' && !pasted.accountLevel;
  const warning =
    account && pasted.kind === 'key' ? presetKeyWarning(account, pasted.key, network) : undefined;
  const presetMismatch =
    account && pasted.kind === 'key' && pasted.fixedType && pasted.fixedType !== account.scriptType
      ? `${account.label} uses ${scriptNames[account.scriptType]}; this key is encoded for ${scriptNames[pasted.fixedType]}.`
      : account &&
          pasted.kind === 'descriptor' &&
          pasted.descriptor.scriptType !== account.scriptType
        ? `${account.label} uses ${scriptNames[account.scriptType]}; this descriptor uses ${scriptNames[pasted.descriptor.scriptType]}.`
        : undefined;

  /** The wallet the form would add, or an error message. */
  function build(): { wallet: Wallet; extras: Wallet[] } | { error: string } {
    if (pasted.kind === 'empty') return { error: 'Paste an extended public key or descriptor.' };
    if (pasted.kind === 'invalid') return { error: pasted.message };
    if (presetMismatch) return { error: presetMismatch };
    let walletKey: string;
    let descriptor: string | undefined;
    if (pasted.kind === 'descriptor') {
      walletKey = pasted.descriptor.walletKey;
      descriptor = pasted.descriptor.text;
    } else if (!pasted.accountLevel) {
      if (!direct)
        return {
          error:
            'This key is not an account-level key. Confirm that it derives receive and change addresses directly, or paste a descriptor.',
        };
      walletKey = pasted.key;
      try {
        descriptor = directBranchDescriptor(pasted.key, script, network).text;
      } catch (cause) {
        return { error: cause instanceof Error ? cause.message : 'Could not import wallet.' };
      }
    } else {
      walletKey = pasted.key;
      try {
        inspectExtendedPublicKey(walletKey, network);
      } catch (cause) {
        return { error: cause instanceof Error ? cause.message : 'Could not import wallet.' };
      }
    }
    const base = {
      id: crypto.randomUUID(),
      name: name.trim(),
      key: walletKey,
      scriptType: script,
      ...(account?.scanFloor ? { scanFloor: { ...account.scanFloor } } : {}),
      color: '#f7931a',
      addresses: [],
    };
    const wallet: Wallet = walletWithDescriptor(base, descriptor);
    try {
      deriveWalletAddresses(wallet, network, 0, 0, 1);
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : 'Could not import wallet.' };
    }
    const extras: Wallet[] =
      alsoTypes && account?.alsoScriptTypes && !descriptor
        ? account.alsoScriptTypes.map((scriptType) => ({
            ...base,
            id: crypto.randomUUID(),
            name: `${name.trim()} (${scriptNames[scriptType].split(' · ')[0].toLowerCase()})`.slice(
              0,
              MAX_WALLET_NAME_LENGTH,
            ),
            // The zpub encoding fixes native SegWit; the same key in xpub form carries the others.
            key: parseExtendedPublicKey(walletKey, network).bip32Key,
            scriptType,
          }))
        : [];
    return { wallet, extras };
  }

  const built = build();
  const showPreview =
    previewRequested ||
    pasted.kind === 'descriptor' ||
    (needsDirectChoice && direct && !('error' in built));
  const preview =
    showPreview && !('error' in built)
      ? deriveWalletAddresses(built.wallet, network, 0, 0, PREVIEW_COUNT).map(
          (item) => item.address,
        )
      : [];

  function chooseSource(next: WalletSource) {
    setSource(next);
    setAccountId('');
    setPreviewRequested(false);
    setAlsoTypes(false);
    if (!nameEdited) setName(walletPreset(next).accounts[0]?.name ?? 'Personal wallet');
  }

  return (
    <>
      <p className="muted">
        Import an account-level extended public key or a single-signature descriptor. Receive and
        change addresses are derived in your browser.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError('Enter a wallet name.');
            return;
          }
          const result = build();
          if ('error' in result) {
            setError(result.error);
            return;
          }
          if (result.extras.length && onAddMany) onAddMany([result.wallet, ...result.extras]);
          else onAdd(result.wallet);
        }}
      >
        <label>
          Where is this wallet from?
          <select value={source} onChange={(e) => chooseSource(e.target.value as WalletSource)}>
            {WALLET_PRESETS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <ul className="wallet-preset-help muted small">
          {preset.help.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {preset.accounts.length > 1 && (
          <label>
            Account
            <select
              value={account?.id}
              onChange={(e) => {
                const next = preset.accounts.find((item) => item.id === e.target.value);
                setAccountId(e.target.value);
                setPreviewRequested(false);
                setAlsoTypes(false);
                if (next && !nameEdited) setName(next.name);
              }}
            >
              {preset.accounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {account && <p className="muted small">{account.hint}</p>}
        <label>
          Wallet name
          <input
            required
            data-autofocus
            maxLength={MAX_WALLET_NAME_LENGTH}
            value={name}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(e) => {
              setName(e.target.value);
              setNameEdited(true);
            }}
          />
        </label>
        <label>
          Extended public key or descriptor
          <textarea
            className="mono"
            rows={3}
            spellCheck={false}
            required
            placeholder={
              network === 'mainnet'
                ? 'xpub / ypub / zpub or wpkh([…]xpub…/<0;1>/*)'
                : 'tpub / upub / vpub or wpkh([…]tpub…/<0;1>/*)'
            }
            value={key}
            onChange={(e) => {
              const value = e.target.value;
              setPreviewRequested(false);
              setDirect(false);
              if (findPrivateMaterial(value, { rawHex: false })) {
                setKey('');
                setError(PRIVATE_MESSAGE);
                return;
              }
              setError('');
              setKey(value);
            }}
          />
        </label>
        <label>
          Address type
          <select
            value={script}
            disabled={scriptFixed}
            onChange={(e) => {
              setChosenScript(e.target.value as ScriptType);
              setPreviewRequested(false);
            }}
          >
            {(Object.keys(scriptNames) as ScriptType[]).map((type) => (
              <option key={type} value={type}>
                {scriptNames[type]}
              </option>
            ))}
          </select>
        </label>
        {pasted.kind === 'descriptor' && (
          <p className="muted small" data-testid="descriptor-summary">
            {scriptNames[pasted.descriptor.scriptType]} ·{' '}
            {pasted.descriptor.path
              ? `receive ${pasted.descriptor.path}/0/*, change ${pasted.descriptor.path}/1/*`
              : `key at depth ${pasted.descriptor.depth}, receive /0/*, change /1/*`}
          </p>
        )}
        {needsDirectChoice && (
          <label className="lnd-inline-option">
            <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />
            This key derives receive branch 0 and change branch 1 directly (for example an Electrum
            standard wallet). Compare the addresses below with your wallet.
          </label>
        )}
        {account?.alsoScriptTypes && onAddMany && pasted.kind === 'key' && (
          <label className="lnd-inline-option">
            <input
              type="checkbox"
              checked={alsoTypes}
              onChange={(e) => setAlsoTypes(e.target.checked)}
            />
            Also add the same key as{' '}
            {account.alsoScriptTypes
              .map((type) => scriptNames[type].split(' · ')[0].toLowerCase())
              .join(' and ')}{' '}
            wallets
          </label>
        )}
        <button type="button" onClick={() => setPreviewRequested(true)}>
          Preview first receive addresses
        </button>
        {showPreview && 'error' in built && pasted.kind !== 'empty' && (
          <p role="alert" className="error-text">
            {built.error}
          </p>
        )}
        {preview.length > 0 && (
          <ol className="wallet-preview-list" aria-label="First receive addresses">
            {preview.map((address, index) => (
              <li key={address}>
                <p
                  className={`mono wrap ${index === 0 ? 'preview-address' : 'preview-address-more'}`}
                >
                  <Private>{address}</Private>
                </p>
              </li>
            ))}
          </ol>
        )}
        {warning && <p className="muted small">{warning}</p>}
        <p className="muted small">
          Single-signature keys and descriptors only. Confirm the preview against your wallet.
          Multisig is not supported yet.
        </p>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <button type="submit" className="primary">
          Add wallet
        </button>
      </form>
    </>
  );
}
