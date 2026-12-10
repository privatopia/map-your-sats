import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { liquidTransactionSchema } from '../../ChainData/liquidTransaction';
import { LBTC_ASSET_ID } from '../../Liquid/assets';
import { loadLiquidPrimitives } from '../../Liquid/liquidPrimitivesImplementation';
import type { LiquidPrimitives } from '../../Liquid/primitives';
import { observeLiquidTransaction } from './liquidScanning';
import { createLiquidWallet, deriveLiquidScripts, liquidWalletDescriptor } from './liquidWallets';

/*
 * The real Liquid primitives through the wallet code that uses them, with Blockstream LWK's
 * public Liquid testnet wallet and its transaction 56f3dd52 (see docs/references.md).
 */
const DESCRIPTOR =
  "ct(slip77(b1ec7bea2eb2bb601a30988faaf573b6c6ff1675230448a368410260f0d164c4),elwpkh([5abf90c6/84'/1'/0']tpubDCizYVR8XSRjeBEhzmb1jY66pZrrR5y1jXtibzLv57y4HdqBPDzfEsDKA7cfaKJLqrU4g9Ps1ayWhTekCnde9bYENsFFugYHR7Ded9GEfEh/<0;1>/*))#0eyzu7yr";
const TRANSACTION = readFileSync(
  new URL('../../Liquid/testVectors/lwk-testnet-56f3dd52.hex', import.meta.url),
  'utf8',
).trim();

let primitives: LiquidPrimitives;
beforeAll(async () => {
  primitives = await loadLiquidPrimitives();
});

describe('Liquid wallet with the real primitives', () => {
  it('adds the wallet, unblinds its own output and leaves the foreign one blinded', () => {
    const wallet = createLiquidWallet(
      { id: 'liquid-lwk', name: 'LWK test wallet', color: '#336699', descriptor: DESCRIPTOR },
      { network: 'testnet4', wallets: { definitions: [] } },
      primitives,
    );
    // The saved canonical descriptor parses again without its checksum.
    const descriptor = liquidWalletDescriptor(wallet, 'testnet4', primitives);
    const scripts = new Map(
      [0, 1].flatMap((branch) =>
        deriveLiquidScripts(descriptor, primitives, branch as 0 | 1, 0, 5).map(
          (script) => [script.scriptPubKey, script] as const,
        ),
      ),
    );
    const decoded = primitives.decodeTransaction(TRANSACTION, 'liquidtestnet');
    const observed = observeLiquidTransaction(decoded, primitives, (scriptPubKey) =>
      scripts.has(scriptPubKey) ? primitives.blindingKeyFor(descriptor, scriptPubKey) : undefined,
    );
    expect(observed.txid).toBe('56f3dd5212b35ccf079b2d71aeb2af61b2779df8a20f2f400a0a9f35bcffc896');
    expect(observed.vout).toEqual([
      {
        n: 0,
        kind: 'unblinded',
        scriptPubKey: '0014b15328f92ac08a8ec8a231c2a62d3bff1dc4add6',
        asset: LBTC_ASSET_ID.liquidtestnet,
        amount: 100_000,
      },
      { n: 1, kind: 'blinded', scriptPubKey: '001482d12658d4548b73fde9c17c95dd3644de2b654c' },
      { n: 2, kind: 'fee', asset: LBTC_ASSET_ID.liquidtestnet, amount: 35 },
    ]);
    // The observation holds no commitments, proofs or keys and is valid workspace data.
    expect(liquidTransactionSchema.parse(observed)).toEqual(observed);
    expect(JSON.stringify(observed)).not.toContain(descriptor.masterBlindingKey);
  });
});
