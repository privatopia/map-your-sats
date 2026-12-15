import { useId, useState } from 'react';
import type { Network } from '../../../../Core/Bitcoin';
import { MAX_WALLET_NAME_LENGTH } from '../../../../Core/Workspace/Wallets/wallets';
import {
  ADDRESS_LIST_REJECTION_MESSAGES,
  AddressListError,
  parseAddressList,
  type AddressListEntry,
  type ParsedAddressList,
} from '../../../../Core/Workspace/Wallets/addressList';
import { useTranslation } from '../../../i18n';

type Parsed =
  | { kind: 'empty' }
  | { kind: 'error'; error: AddressListError }
  | { kind: 'ok'; result: ParsedAddressList };

/**
 * Add a wallet made of addresses, for wallets that export no public key (Muun, Bisq trade
 * addresses, Electrum address wallets). Unlike a confirmed own wallet in Provenance, it is a full
 * wallet: it is scanned, and its inflows ask for a sender like any wallet's.
 */
export function AddressListWalletImport({
  network,
  known,
  capacity,
  onAdd,
}: {
  network: Network;
  /** Script hashes already in address-list wallets. */
  known?: ReadonlySet<string>;
  /** Addresses the workspace may still take. */
  capacity?: number;
  /** Add the wallet; returns an error message to show, or nothing on success. */
  onAdd: (wallet: { name: string; addresses: AddressListEntry[] }) => string | undefined;
}) {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [failure, setFailure] = useState('');
  const errorId = useId();
  let parsed: Parsed = { kind: 'empty' };
  if (text.trim())
    try {
      parsed = { kind: 'ok', result: parseAddressList(text, network, { known, capacity }) };
    } catch (error) {
      if (!(error instanceof AddressListError)) throw error;
      parsed = { kind: 'error', error };
    }
  const error = failure || (parsed.kind === 'error' ? t(parsed.error.message) : '');
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.kind !== 'ok') return;
        if (!name.trim()) {
          setFailure(t('Enter a wallet name.'));
          return;
        }
        const result = onAdd({ name: name.trim(), addresses: parsed.result.addresses });
        if (result) {
          setFailure(t(result));
          return;
        }
        setText('');
        setName('');
      }}
    >
      <label>
        {t('Wallet name')}
        <input
          required
          data-autofocus
          maxLength={MAX_WALLET_NAME_LENGTH}
          value={name}
          onChange={(event) => {
            setFailure('');
            setName(event.target.value);
          }}
        />
      </label>
      <label>
        {t('Addresses')}
        <textarea
          className="mono"
          rows={8}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          required
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          value={text}
          onChange={(event) => {
            setFailure('');
            setText(event.target.value);
          }}
        />
      </label>
      <p className="muted small">
        {t(
          'One address per line, addr(…) descriptors, or the address export of Sparrow or Specter. Only addresses are read; labels can be imported as BIP329 labels afterwards.',
        )}
      </p>
      {parsed.kind === 'ok' && (
        <div className="stack" role="status">
          <p className="small">
            {t('{count} addresses found.', { count: parsed.result.addresses.length })}
            {parsed.result.duplicates > 0 &&
              ` ${t('{count} repeated.', { count: parsed.result.duplicates })}`}
          </p>
          {parsed.result.rejectedCount > 0 && (
            <>
              <p className="small">
                {t('{count} entries were left out:', { count: parsed.result.rejectedCount })}
              </p>
              <ul className="small">
                {parsed.result.rejected.map((entry, index) => (
                  <li key={index}>
                    {t('Line {line}: {reason}', {
                      line: entry.line,
                      reason: t(ADDRESS_LIST_REJECTION_MESSAGES[entry.reason]),
                    })}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="error-text" id={errorId}>
          {error}
        </p>
      )}
      <button type="submit" className="primary" disabled={parsed.kind !== 'ok'}>
        {t('Add address list')}
      </button>
    </form>
  );
}
