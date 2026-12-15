import { networks, payments } from 'bitcoinjs-lib';
import {
  addressToScriptHash,
  derivePublicChild,
  parseExtendedPublicKey,
} from '../../src/Core/Bitcoin';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import { deriveAddresses } from '../../src/Core/Workspace/Wallets/walletDerivation';
import type { WalletAddress } from '../../src/Core/Workspace/Wallets/wallets';
import { PUBLIC_ZPUB } from './bitcoin';
import {
  LIGHTNING_ACCOUNT_ID,
  LIQUID_TEST_XPUB,
  liquidLightningWorkspace,
} from './liquidLightningWorkspace';

/** BIP32 test vector 1, chain m/0'H (depth 1, parent fingerprint 3442193e). */
export const TV1_CHILD_XPUB =
  'xpub68Gmy5EdvgibQVfPdqkBBCHxA5htiqg55crXYuXoQRKfDBFA1WEjWgP6LHhwBZeNK1VTsfTFUHCdrfp1bgwQ9xv5ski8PX9rL2dZXvgGDnw';
/** Master key fingerprint of BIP32 test vector 1. */
export const TV1_FINGERPRINT = '3442193e';
/** Master key fingerprint of the BIP84 test mnemonic ("abandon ... about"). */
export const BIP84_FINGERPRINT = '73c5da0a';

export const SINGLE_WALLET_ID = '71000000-0000-4000-8000-000000000001';
export const MULTISIG_WALLET_ID = '71000000-0000-4000-8000-000000000002';
export const ADDRESS_SET_ID = '71000000-0000-4000-8000-000000000003';
export const SECOND_LIGHTNING_ACCOUNT_ID = '71000000-0000-4000-8000-000000000004';
export const MONERO_ACCOUNT_ID = '71000000-0000-4000-8000-000000000005';
export const SELLER_ID = '71000000-0000-4000-8000-000000000006';
export const TAG_ID = '71000000-0000-4000-8000-000000000007';
export const ROUND_TRIP_ID = '71000000-0000-4000-8000-000000000008';
export const BANK_MATCH_TRADE_ID = '71000000-0000-4000-8000-000000000011';
export const LIGHTNING_TRADE_ID = '71000000-0000-4000-8000-000000000012';
export const STRIKE_TRADE_ID = '71000000-0000-4000-8000-000000000013';
export const ASSET_SWAP_TRADE_ID = '71000000-0000-4000-8000-000000000014';
export const TAX_CONFIRMED_TRADE_ID = '71000000-0000-4000-8000-000000000015';
export const MATCHED_PAYMENT_ID = '71000000-0000-4000-8000-000000000021';
export const OPEN_PAYMENT_ID = '71000000-0000-4000-8000-000000000022';
export const CONFIRMED_TRANSFER_ID = '71000000-0000-4000-8000-000000000031';
export const REJECTED_TRANSFER_ID = '71000000-0000-4000-8000-000000000032';

const hash = (char: string) => char.repeat(64);

/** A 2-of-2 `wsh(sortedmulti(...))` address at `branch/index`, built with bitcoinjs-lib. */
export function multisigAddress(
  keys: readonly string[],
  branch: 0 | 1,
  index: number,
): WalletAddress {
  const pubkeys = keys
    .map((key) => {
      const { node } = parseExtendedPublicKey(key, 'mainnet');
      return derivePublicChild(derivePublicChild(node, branch), index).publicKey!;
    })
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const redeem = payments.p2ms({ m: 2, pubkeys, network: networks.bitcoin });
  const address = payments.p2wsh({ redeem, network: networks.bitcoin }).address!;
  return {
    address,
    scripthash: addressToScriptHash(address, 'mainnet'),
    path: `account/${branch}/${index}`,
    index,
    branch,
  };
}

/** A synthetic P2WPKH address over a made-up hash; no key exists for it. */
export function syntheticAddress(byte: number): string {
  return payments.p2wpkh({ hash: Buffer.alloc(20, byte), network: networks.bitcoin }).address!;
}

/**
 * A version 11 workspace holding every optional record version 11 adds, on top of the
 * Liquid and Lightning fixture: a single-key wallet with a key origin, a 2-of-2 multisig
 * wallet, an address-list wallet, a second Lightning account, Lightning settings, answers and
 * transfers, outside payments, trades on a Lightning entry, with a payment hash, for a round
 * trip and counted for tax, a round-trip link with a Lightning side, and an own account of
 * kind `other-asset`. Keys are BIP32 and BIP84 test vectors; everything else is made up.
 */
export function nextFeaturesWorkspace(): Workspace {
  const workspace = liquidLightningWorkspace();
  workspace.name = 'Version 11 fixture';
  const cosigners = [LIQUID_TEST_XPUB, TV1_CHILD_XPUB];
  workspace.wallets.definitions = [
    {
      id: SINGLE_WALLET_ID,
      name: 'BIP84 wallet',
      key: PUBLIC_ZPUB,
      scriptType: 'p2wpkh',
      color: '#1f77b4',
      addresses: [
        ...deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 0, 2),
        ...deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 1, 0, 1),
      ],
      origin: { fingerprint: BIP84_FINGERPRINT, path: "84'/0'/0'" },
    },
  ];
  workspace.wallets.multisig = [
    {
      id: MULTISIG_WALLET_ID,
      name: 'Shared vault',
      color: '#2ca02c',
      scriptType: 'p2wsh',
      threshold: 2,
      sorted: true,
      cosigners: [
        { key: LIQUID_TEST_XPUB, origin: { fingerprint: TV1_FINGERPRINT, path: '' } },
        { key: TV1_CHILD_XPUB, origin: { fingerprint: TV1_FINGERPRINT, path: "0'" } },
      ],
      addresses: [multisigAddress(cosigners, 0, 0), multisigAddress(cosigners, 1, 0)],
      scanGap: 20,
    },
  ];
  workspace.wallets.addressSets = [
    {
      id: ADDRESS_SET_ID,
      name: 'Bisq trade addresses',
      color: '#ff7f0e',
      addresses: [0x11, 0x12].map((byte) => {
        const address = syntheticAddress(byte);
        return { address, scripthash: addressToScriptHash(address, 'mainnet') };
      }),
    },
  ];

  const party = (id: string, label: string) => {
    workspace.annotations.entities[`party:${id}`] = {
      label,
      note: '',
      icon: '',
      bookmarked: false,
    };
  };
  workspace.counterparties!.definitions.push(
    { id: SECOND_LIGHTNING_ACCOUNT_ID, rampKind: 'own-account', boxKind: 'lightning' },
    { id: MONERO_ACCOUNT_ID, rampKind: 'own-account', boxKind: 'other-asset' },
    { id: SELLER_ID, rampKind: 'p2p-online', platform: 'RoboSats' },
  );
  party(SECOND_LIGHTNING_ACCOUNT_ID, 'Blink');
  party(MONERO_ACCOUNT_ID, 'Monero wallet');
  party(SELLER_ID, 'RoboSats');
  workspace.annotations.tags = [{ id: TAG_ID, name: 'Via Monero', color: '#9467bd', nodeIds: [] }];

  const phoenix = workspace.lightning!.ledgers[0];
  phoenix.entries.push({
    id: 'phoenix:receipt',
    time: '2026-12-03T12:00:00.000Z',
    msat: 50_000_000,
    feeMsat: 0,
    kind: 'receipt',
    paymentHash: hash('d'),
    source: 'phoenix-csv',
  });
  workspace.lightning!.ledgers.push({
    counterpartyId: SECOND_LIGHTNING_ACCOUNT_ID,
    entries: [
      {
        id: 'blink:receipt',
        time: '2026-12-02T12:00:30.000Z',
        msat: 1_500_000,
        feeMsat: 0,
        kind: 'receipt',
        source: 'blink-csv',
      },
      {
        id: 'blink:receipt-2',
        time: '2026-12-04T12:00:00.000Z',
        msat: 2_000_000,
        feeMsat: 0,
        kind: 'receipt',
        paymentHash: hash('e'),
        source: 'blink-csv',
      },
    ],
  });
  workspace.lightning!.settings = { ignoreBelowEur: 100 };
  workspace.lightning!.explanations = [
    { counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'phoenix:receipt', senderId: SELLER_ID },
  ];
  workspace.lightning!.transfers = [
    {
      id: CONFIRMED_TRANSFER_ID,
      from: { counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'phoenix:payment' },
      to: { counterpartyId: SECOND_LIGHTNING_ACCOUNT_ID, entryId: 'blink:receipt' },
      basis: 'amount-time',
      status: 'confirmed',
    },
    {
      id: REJECTED_TRANSFER_ID,
      from: { tradeId: STRIKE_TRADE_ID },
      to: { counterpartyId: SECOND_LIGHTNING_ACCOUNT_ID, entryId: 'blink:receipt-2' },
      basis: 'payment-hash',
      status: 'rejected',
    },
  ];

  workspace.annotations.bridges!.push({
    id: ROUND_TRIP_ID,
    kind: 'link',
    outflowOutputIds: [],
    inflowTransactionIds: [hash('5')],
    provider: 'other',
    viaCounterpartyId: MONERO_ACCOUNT_ID,
    medium: 'monero',
    mediumName: 'Monero',
    inherit: false,
    tagId: TAG_ID,
    outflowEntries: [{ counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'phoenix:payment' }],
  });

  workspace.trades!.entries.push(
    {
      id: BANK_MATCH_TRADE_ID,
      kind: 'buy',
      txid: hash('4'),
      fiatAmount: 500,
      fiatCurrency: 'EUR',
      premiumPercent: 4.1,
      method: 'sepa',
      counterpartyId: SELLER_ID,
      source: 'bank-match',
    },
    {
      id: LIGHTNING_TRADE_ID,
      kind: 'buy',
      sats: 50_000,
      occurredAt: '2026-12-03T12:00:00.000Z',
      lightningEntry: { counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'phoenix:receipt' },
      fiatAmount: 40,
      fiatCurrency: 'EUR',
      source: 'bank-match',
    },
    {
      id: STRIKE_TRADE_ID,
      kind: 'withdrawal',
      sats: 2_000,
      occurredAt: '2026-12-04T11:59:00.000Z',
      paymentHash: hash('e'),
      source: 'strike',
    },
    {
      id: ASSET_SWAP_TRADE_ID,
      kind: 'buy',
      sats: 90_000,
      txid: hash('5'),
      fiatAmount: 81.5,
      fiatCurrency: 'EUR',
      fiatAmountSource: 'market-price',
      bridgeId: ROUND_TRIP_ID,
      source: 'asset-swap',
    },
    {
      id: TAX_CONFIRMED_TRADE_ID,
      txid: hash('3'),
      fiatAmount: 120,
      fiatCurrency: 'EUR',
      source: 'tax-confirmed',
    },
  );
  workspace.trades!.fiatPayments = [
    {
      id: MATCHED_PAYMENT_ID,
      date: '2026-12-01',
      amount: 500,
      currency: 'EUR',
      direction: 'paid',
      platform: 'RoboSats',
      counterpartyId: SELLER_ID,
      source: 'revolut-csv',
      externalRef: 'synthetic-row-1',
      status: 'matched',
      tradeId: BANK_MATCH_TRADE_ID,
      rejectedCandidates: [`btc:${hash('6')}`, `ln:${LIGHTNING_ACCOUNT_ID}:phoenix:channel`],
    },
    {
      id: OPEN_PAYMENT_ID,
      date: '2026-12-05T09:30:00+01:00',
      amount: 99.99,
      currency: 'EUR',
      direction: 'received',
      note: 'Paid by a friend',
      source: 'manual',
      status: 'open',
    },
  ];
  return workspace;
}
