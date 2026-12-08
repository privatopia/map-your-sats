import { addressToScriptHash } from '../../Bitcoin';
import { canonicalAddress } from '../entityReferences';
import { knownWalletScripts } from '../Provenance/possibleOwnWallets';
import type { Workspace } from '../workspace';
import { importerById } from './import/registry';
import { tradeNames } from './tradeExports';
import type { Trade } from './tradeRecords';

export function isStatementMovement(
  trade: Trade,
): trade is Trade & { source: string; kind: 'deposit' | 'withdrawal' } {
  return !!trade.source && (trade.kind === 'deposit' || trade.kind === 'withdrawal');
}

interface StatementAddress {
  script: string;
  address: string;
  wallets: string[];
  accounts: Map<string, number>;
  bookings: Trade[];
}

/** Statement associations only. A reported deposit address can belong to the receiving venue. */
export function statementAddresses(
  workspace: Pick<Workspace, 'trades' | 'annotations' | 'network' | 'wallets'>,
) {
  const addresses = new Map<string, StatementAddress>();
  const accounts = new Map<string, string>();
  const missing: Trade[] = [];
  const scripts = new Map<string, string | undefined>();
  const names = tradeNames(workspace);
  const walletScripts = knownWalletScripts(workspace);
  for (const trade of workspace.trades?.entries ?? []) {
    if (!isStatementMovement(trade)) continue;
    const account = trade.accountId ?? trade.source;
    if (!accounts.has(account))
      accounts.set(
        account,
        names.account(trade.accountId) || importerById(trade.source)?.label || trade.source,
      );
    const raw = trade.address;
    if (raw && !scripts.has(raw)) {
      try {
        scripts.set(raw, addressToScriptHash(raw, workspace.network));
      } catch {
        scripts.set(raw, undefined);
      }
    }
    const script = raw && scripts.get(raw);
    if (!script || !raw) {
      missing.push(trade);
      continue;
    }
    let node = addresses.get(script);
    if (!node) {
      node = {
        script,
        address: canonicalAddress(raw),
        accounts: new Map(),
        bookings: [],
        wallets: (walletScripts.get(script) ?? []).map((id) => names.location('wallet:' + id)),
      };
      addresses.set(script, node);
    }
    node.accounts.set(account, (node.accounts.get(account) ?? 0) + 1);
    node.bookings.push(trade);
  }
  return {
    accounts,
    missing,
    addresses: [...addresses.values()].sort(
      (a, b) =>
        a.wallets.join(', ').localeCompare(b.wallets.join(', ')) ||
        a.address.localeCompare(b.address),
    ),
  };
}
