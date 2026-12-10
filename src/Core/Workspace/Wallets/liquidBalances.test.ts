import { describe, expect, it } from 'vitest';
import { EURX_ASSET_ID } from '../../Liquid/assets';
import {
  LIQUID_WALLET_ID,
  liquidLightningWorkspace,
} from '../../../../tests/fixtures/liquidLightningWorkspace';
import { liquidWalletBalance, liquidWalletBalances } from './liquidBalances';

const hash = (char: string) => char.repeat(64);

describe('Liquid wallet balances', () => {
  it('sums unspent own outputs per asset, confirmed and unconfirmed apart', () => {
    const workspace = liquidLightningWorkspace();
    const [wallet] = workspace.wallets.liquid!;
    const chain = workspace.chainData.liquid!;
    // Only the first script has a history in the fixture; list the second transaction there too.
    chain.histories![wallet.addresses[1].scripthash] = {
      history: [{ tx_hash: hash('2'), height: 0 }],
      truncated: false,
    };
    const balance = liquidWalletBalance(wallet, chain);
    expect(balance.walletId).toBe(LIQUID_WALLET_ID);
    // Transaction 2 spends output 0 of transaction 1, so only its EURx output remains.
    expect(balance.assets).toEqual([
      expect.objectContaining({
        asset: EURX_ASSET_ID,
        confirmed: 0n,
        unconfirmed: 5_000_000_000n,
        outputs: 1,
      }),
    ]);
    expect(balance.assets[0].known?.ticker).toBe('EURx');
    expect(balance.unknownOutputs).toBe(0);
    expect(balance.complete).toBe(true);
  });

  it('marks unknown values and missing transactions as incomplete, never as zero', () => {
    const workspace = liquidLightningWorkspace();
    const [wallet] = workspace.wallets.liquid!;
    const chain = workspace.chainData.liquid!;
    const own = wallet.addresses[2].scriptPubKey;
    chain.transactions[hash('3')] = {
      txid: hash('3'),
      vin: [{ txid: hash('7'), vout: 0 }],
      vout: [
        { n: 0, kind: 'blinded', scriptPubKey: own },
        { n: 1, kind: 'unblinded', scriptPubKey: own, asset: hash('c') },
        { n: 2, kind: 'explicit', scriptPubKey: own, asset: hash('d'), amount: 12 },
      ],
      status: { kind: 'confirmed', blockHeight: 3_000_001 },
    };
    chain.histories![wallet.addresses[2].scripthash] = {
      history: [
        { tx_hash: hash('3'), height: 3_000_001 },
        { tx_hash: hash('4'), height: 3_000_002 },
      ],
      truncated: false,
    };
    const balance = liquidWalletBalance(wallet, chain);
    expect(balance.unknownOutputs).toBe(2);
    expect(balance.missingTransactions).toBe(1);
    expect(balance.complete).toBe(false);
    // An asset outside the known list is reported as other, after the known ones.
    const other = balance.assets.find((asset) => asset.asset === hash('d'))!;
    expect(other.known).toBeUndefined();
    expect(other.confirmed).toBe(12n);
    expect(balance.assets.map((asset) => asset.known?.ticker)).toEqual(['EURx', undefined]);
  });

  it('ignores transactions on inactive chains and wallets without chain data', () => {
    const workspace = liquidLightningWorkspace();
    const chain = workspace.chainData.liquid!;
    for (const id of [hash('1'), hash('2')])
      chain.transactions[id].status = { kind: 'inactive', confirmations: -1 };
    const [balance] = liquidWalletBalances(workspace.wallets.liquid, chain);
    expect(balance.assets).toEqual([]);
    expect(liquidWalletBalances(workspace.wallets.liquid, undefined)[0]).toMatchObject({
      assets: [],
      complete: true,
    });
  });
});
