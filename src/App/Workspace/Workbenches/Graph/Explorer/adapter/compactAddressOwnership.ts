import { sha256 } from '@noble/hashes/sha2.js';
import { unknownWalletId } from '../../../../../../Core/Workspace/Annotations/ownWallets';
import { knownWalletScripts } from '../../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { bitcoinWalletViews } from '../../../../../../Core/Workspace/Wallets/walletViews';

// The ID keeps the shade stable when wallets are renamed, imported, or reordered.
function walletGreen(id: string) {
  const bytes = sha256(new TextEncoder().encode(id));
  return `hsl(${105 + bytes[0]! / 5} ${40 + bytes[1]! / 8}% ${28 + bytes[2]! / 12}%)`;
}

export interface CompactOwnership {
  mine: boolean;
  /** Imported wallet addresses carry their wallet's colour and name. */
  imported?: boolean;
  ownershipLabel?: string;
  color?: string;
}

/** Imported wallets share a colour and name. An address the user confirmed outside them gets
 * neither: only a name the user gave its confirmed wallet is shown. */
export function compactAddressOwnership(workspace: Workspace) {
  const scripts = knownWalletScripts(workspace);
  const wallets = new Map(
    bitcoinWalletViews(workspace.wallets).map((w) => [
      w.id,
      { name: w.name, color: walletGreen(w.id) },
    ]),
  );
  const names = new Map(workspace.annotations.ownWallets?.map((d) => [unknownWalletId(d), d.name]));
  return (script: string): CompactOwnership => {
    const ids = scripts.get(script);
    if (!ids) return { mine: false };
    const imported = [...ids].sort().flatMap((id) => wallets.get(id) ?? []);
    if (imported.length)
      return {
        mine: true,
        imported: true,
        ownershipLabel: 'Mine · ' + imported.map((w) => w.name).join(' / '),
        color: imported[0]!.color,
      };
    const label = ids
      .map((id) => names.get(id))
      .filter(Boolean)
      .join(' / ');
    return label ? { mine: true, ownershipLabel: label } : { mine: true };
  };
}
