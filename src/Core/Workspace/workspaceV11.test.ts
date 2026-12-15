import { describe, expect, it } from 'vitest';
import {
  ADDRESS_SET_ID,
  ASSET_SWAP_TRADE_ID,
  BANK_MATCH_TRADE_ID,
  BIP84_FINGERPRINT,
  CONFIRMED_TRANSFER_ID,
  LIGHTNING_TRADE_ID,
  MATCHED_PAYMENT_ID,
  MONERO_ACCOUNT_ID,
  MULTISIG_WALLET_ID,
  nextFeaturesWorkspace,
  ROUND_TRIP_ID,
  SECOND_LIGHTNING_ACCOUNT_ID,
  SELLER_ID,
  syntheticAddress,
  TV1_CHILD_XPUB,
} from '../../../tests/fixtures/nextFeaturesWorkspace';
import {
  LIGHTNING_ACCOUNT_ID,
  liquidLightningWorkspace,
} from '../../../tests/fixtures/liquidLightningWorkspace';
import { PUBLIC_ZPUB } from '../../../tests/fixtures/bitcoin';
import { addressToScriptHash } from '../Bitcoin';
import { assertWorkspaceBudget } from './budgets';
import { validateWorkspace, type Workspace } from './workspace';
import {
  linkInflowToOutflows,
  unlinkInflow,
  validateBridges,
  type BridgeLink,
} from './Annotations/bridges';
import {
  fiatPaymentCandidateKey,
  MAX_FIAT_PAYMENTS,
  parseFiatPaymentCandidateKey,
  withTradeRecords,
  type FiatPayment,
} from './Trades/tradeRecords';
import {
  DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR,
  MAX_LIGHTNING_TRANSFERS,
  smallPaymentThresholdEur,
} from './Lightning/lightningRecords';
import {
  MAX_ADDRESS_SETS,
  MAX_MULTISIG_WALLETS,
  MAX_WORKSPACE_WALLET_ADDRESSES,
  validateAddressSets,
} from './Wallets/wallets';

const change = (edit: (workspace: Workspace) => void) => {
  const workspace = nextFeaturesWorkspace();
  edit(workspace);
  return () => validateWorkspace(workspace);
};
const multisig = (workspace: Workspace) => workspace.wallets.multisig![0];
const payment = (workspace: Workspace) => workspace.trades!.fiatPayments![0];
const trade = (workspace: Workspace, id: string) =>
  workspace.trades!.entries.find((entry) => entry.id === id)!;
const roundTrip = (workspace: Workspace) =>
  workspace.annotations.bridges!.find((bridge) => bridge.id === ROUND_TRIP_ID)!;

describe('version 11 document', () => {
  it('keeps every optional record version 11 adds', () => {
    const workspace = nextFeaturesWorkspace();
    expect(validateWorkspace(structuredClone(workspace))).toEqual(workspace);
  });

  it('accepts a document without version 11 records unchanged', () => {
    const workspace = liquidLightningWorkspace();
    expect(validateWorkspace(structuredClone(workspace))).toEqual(workspace);
  });

  it('keeps one ID space for every kind of wallet', () => {
    expect(
      change((workspace) => {
        workspace.wallets.addressSets![0].id = MULTISIG_WALLET_ID;
      }),
    ).toThrow('duplicate wallet IDs');
    expect(
      change((workspace) => {
        multisig(workspace).id = workspace.wallets.liquid![0].id;
      }),
    ).toThrow('duplicate wallet IDs');
    expect(
      change((workspace) => {
        workspace.wallets.addressSets![0].id = workspace.wallets.definitions[0].id;
      }),
    ).toThrow('duplicate wallet IDs');
  });
});

describe('key origins', () => {
  it('must match the key they describe', () => {
    expect(
      change((workspace) => {
        workspace.wallets.definitions[0].origin = {
          fingerprint: BIP84_FINGERPRINT,
          path: "84'/0'",
        };
      }),
    ).toThrow('does not match');
    expect(
      change((workspace) => {
        workspace.wallets.definitions[0].origin = {
          fingerprint: BIP84_FINGERPRINT,
          path: "84'/0'/1'",
        };
      }),
    ).toThrow('does not match');
    expect(
      change((workspace) => {
        multisig(workspace).cosigners[0].origin = { fingerprint: '00000000', path: '' };
      }),
    ).toThrow('does not match');
    expect(
      change((workspace) => {
        multisig(workspace).cosigners[1].origin = { fingerprint: '00000000', path: "0'" };
      }),
    ).toThrow('does not match');
  });

  it('use a plain path with apostrophes', () => {
    for (const path of ["m/84'/0'/0'", '84h/0h/0h', "84'/0'/0'/", '2147483648']) {
      expect(
        change((workspace) => {
          workspace.wallets.definitions[0].origin = { fingerprint: BIP84_FINGERPRINT, path };
        }),
      ).toThrow();
    }
    expect(
      change((workspace) => {
        workspace.wallets.definitions[0].origin = { fingerprint: '73C5DA0A', path: "84'/0'/0'" };
      }),
    ).toThrow();
  });
});

describe('multisig wallets', () => {
  it('need a threshold the keys can meet and at most the keys the script allows', () => {
    expect(
      change((workspace) => {
        multisig(workspace).threshold = 3;
      }),
    ).toThrow('threshold');
    expect(
      change((workspace) => {
        multisig(workspace).threshold = 0;
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        multisig(workspace).scriptType = 'p2sh';
        multisig(workspace).addresses = [];
        multisig(workspace).cosigners = Array.from({ length: 16 }, (_, index) => ({
          key: index ? `${TV1_CHILD_XPUB}${index}` : TV1_CHILD_XPUB,
        }));
      }),
    ).toThrow();
  });

  it('list each key once, in its neutral encoding', () => {
    expect(
      change((workspace) => {
        multisig(workspace).cosigners[1] = { ...multisig(workspace).cosigners[0] };
      }),
    ).toThrow('twice');
    expect(
      change((workspace) => {
        multisig(workspace).cosigners[1] = { key: PUBLIC_ZPUB };
      }),
    ).toThrow('xpub or tpub');
  });

  it('hold addresses of their script type, each slot once', () => {
    expect(
      change((workspace) => {
        multisig(workspace).scriptType = 'p2sh-p2wsh';
      }),
    ).toThrow('script type');
    expect(
      change((workspace) => {
        const address = syntheticAddress(0x21);
        multisig(workspace).addresses[0] = {
          ...multisig(workspace).addresses[0],
          address,
          scripthash: addressToScriptHash(address, 'mainnet'),
        };
      }),
    ).toThrow('script type');
    expect(
      change((workspace) => {
        multisig(workspace).addresses[0].scripthash = 'f'.repeat(64);
      }),
    ).toThrow('script hash');
    expect(
      change((workspace) => {
        multisig(workspace).addresses[1] = { ...multisig(workspace).addresses[0] };
      }),
    ).toThrow('duplicate');
    expect(
      change((workspace) => {
        multisig(workspace).addresses[1].path = 'account/0/0';
      }),
    ).toThrow('path');
  });
});

describe('address-list wallets', () => {
  it('hold valid addresses matching their script hashes, each in one list once', () => {
    expect(
      change((workspace) => {
        workspace.wallets.addressSets![0].addresses[1].scripthash = 'f'.repeat(64);
      }),
    ).toThrow('script hash');
    expect(
      change((workspace) => {
        const set = workspace.wallets.addressSets![0];
        set.addresses.push({ ...set.addresses[0] });
      }),
    ).toThrow('at most one');
    expect(
      change((workspace) => {
        const set = workspace.wallets.addressSets![0];
        workspace.wallets.addressSets!.push({
          ...set,
          id: '71000000-0000-4000-8000-0000000000ff',
          addresses: [set.addresses[0]],
        });
      }),
    ).toThrow('at most one');
    expect(
      change((workspace) => {
        workspace.wallets.addressSets![0].addresses = [];
      }),
    ).toThrow();
    expect(() =>
      validateAddressSets(nextFeaturesWorkspace().wallets.addressSets!, 'testnet4'),
    ).toThrow('testnet4');
  });
});

describe('wallet budgets', () => {
  const addresses = (count: number) =>
    Array.from({ length: count }, () => ({ address: 'x', scripthash: 'y' }));

  it('limit multisig and address-list wallets', () => {
    expect(() =>
      assertWorkspaceBudget({ wallets: { multisig: Array(MAX_MULTISIG_WALLETS + 1).fill({}) } }),
    ).toThrow('multisig');
    expect(() =>
      assertWorkspaceBudget({ wallets: { addressSets: Array(MAX_ADDRESS_SETS + 1).fill({}) } }),
    ).toThrow('address-list');
  });

  it('count their addresses and histories towards the workspace wallet limits', () => {
    const half = MAX_WORKSPACE_WALLET_ADDRESSES / 2;
    expect(() =>
      assertWorkspaceBudget({
        wallets: {
          definitions: [{ addresses: addresses(half) }],
          addressSets: [{ addresses: addresses(half) }],
        },
      }),
    ).not.toThrow();
    expect(() =>
      assertWorkspaceBudget({
        wallets: {
          definitions: [{ addresses: addresses(half) }],
          multisig: [{ addresses: addresses(1) }],
          addressSets: [{ addresses: addresses(half) }],
        },
      }),
    ).toThrow('wallet address limit');
    const history = Array(25_001).fill({ tx_hash: 'a', height: 1 });
    expect(() =>
      assertWorkspaceBudget({
        wallets: {
          multisig: [{ addresses: [{ history }] }],
          addressSets: [{ addresses: [{ history }] }],
        },
      }),
    ).toThrow('history');
  });
});

describe('Lightning records (version 11)', () => {
  it('read the small-payment threshold as off until the user chooses', () => {
    expect(smallPaymentThresholdEur(undefined)).toBe(0);
    expect(smallPaymentThresholdEur(liquidLightningWorkspace().lightning)).toBe(0);
    expect(smallPaymentThresholdEur(nextFeaturesWorkspace().lightning)).toBe(100);
    expect(DEFAULT_SMALL_PAYMENT_THRESHOLD_EUR).toBe(100);
    expect(
      change((workspace) => {
        workspace.lightning!.settings = { ignoreBelowEur: 0 };
      }),
    ).not.toThrow();
    expect(
      change((workspace) => {
        workspace.lightning!.settings = { ignoreBelowEur: 50 as 10 };
      }),
    ).toThrow();
  });

  it('keep Lightning settings, answers and transfers when ledgers are empty', () => {
    const workspace = nextFeaturesWorkspace();
    workspace.lightning!.ledgers = [];
    const parsed = validateWorkspace(structuredClone(workspace));
    expect(parsed.lightning?.transfers).toHaveLength(2);
    expect(parsed.lightning?.explanations).toHaveLength(1);
  });

  it('fit an answer to its entry: a sender for a receipt, a recipient for a payment', () => {
    expect(
      change((workspace) => {
        workspace.lightning!.explanations![0] = {
          counterpartyId: LIGHTNING_ACCOUNT_ID,
          entryId: 'phoenix:payment',
          senderId: SELLER_ID,
        };
      }),
    ).toThrow('direction');
    expect(
      change((workspace) => {
        workspace.lightning!.explanations![0] = {
          counterpartyId: LIGHTNING_ACCOUNT_ID,
          entryId: 'phoenix:receipt',
          sentToSomeoneElse: true,
        };
      }),
    ).toThrow('direction');
    expect(
      change((workspace) => {
        workspace.lightning!.explanations![0] = {
          counterpartyId: LIGHTNING_ACCOUNT_ID,
          entryId: 'phoenix:payment',
          recipientId: SELLER_ID,
          sentToSomeoneElse: true,
        };
      }),
    ).not.toThrow();
    expect(
      change((workspace) => {
        workspace.lightning!.explanations![0] = {
          counterpartyId: LIGHTNING_ACCOUNT_ID,
          entryId: 'phoenix:receipt',
          senderId: SELLER_ID,
          recipientId: SELLER_ID,
        };
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        workspace.lightning!.explanations![0] = {
          counterpartyId: LIGHTNING_ACCOUNT_ID,
          entryId: 'phoenix:receipt',
        };
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        workspace.lightning!.explanations!.push({ ...workspace.lightning!.explanations![0] });
      }),
    ).toThrow('at most one explanation');
  });

  it('keep answers and transfers whose entry or account is gone', () => {
    expect(
      change((workspace) => {
        workspace.lightning!.explanations!.push({
          counterpartyId: '71000000-0000-4000-8000-0000000000aa',
          entryId: 'removed',
          senderId: '71000000-0000-4000-8000-0000000000ab',
        });
        workspace.lightning!.transfers!.push({
          id: '71000000-0000-4000-8000-0000000000ac',
          from: { counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'removed' },
          to: { tradeId: '71000000-0000-4000-8000-0000000000ad' },
          basis: 'manual',
          status: 'confirmed',
        });
      }),
    ).not.toThrow();
  });

  it('save a transfer from a payment to a receipt on another account, decided once', () => {
    const transfer = (workspace: Workspace) => workspace.lightning!.transfers![0];
    expect(
      change((workspace) => {
        const { from, to } = transfer(workspace);
        transfer(workspace).from = to;
        transfer(workspace).to = from;
      }),
    ).toThrow('payment to a receipt');
    expect(
      change((workspace) => {
        transfer(workspace).to = {
          counterpartyId: LIGHTNING_ACCOUNT_ID,
          entryId: 'phoenix:receipt',
        };
      }),
    ).toThrow('two accounts');
    expect(
      change((workspace) => {
        transfer(workspace).to = transfer(workspace).from;
      }),
    ).toThrow('two different sides');
    expect(
      change((workspace) => {
        transfer(workspace).basis = 'payment-hash';
      }),
    ).toThrow('only when rejected');
    expect(
      change((workspace) => {
        workspace.lightning!.transfers!.push({
          ...transfer(workspace),
          id: '71000000-0000-4000-8000-0000000000ae',
          status: 'rejected',
        });
      }),
    ).toThrow('saved once');
    expect(
      change((workspace) => {
        workspace.lightning!.transfers!.push({
          ...transfer(workspace),
          id: '71000000-0000-4000-8000-0000000000af',
          to: { counterpartyId: SECOND_LIGHTNING_ACCOUNT_ID, entryId: 'blink:receipt-2' },
        });
      }),
    ).toThrow('at most one confirmed transfer');
    expect(
      change((workspace) => {
        workspace.lightning!.transfers!.push({
          ...transfer(workspace),
          to: { counterpartyId: SECOND_LIGHTNING_ACCOUNT_ID, entryId: 'blink:receipt-2' },
          status: 'rejected',
        });
      }),
    ).toThrow('duplicate IDs');
    expect(CONFIRMED_TRANSFER_ID).toBe(nextFeaturesWorkspace().lightning!.transfers![0].id);
  });

  it('count explanations and transfers before parsing', () => {
    expect(() =>
      assertWorkspaceBudget({
        lightning: { ledgers: [], transfers: Array(MAX_LIGHTNING_TRANSFERS + 1).fill({}) },
      }),
    ).toThrow('Lightning transfers');
  });
});

describe('trades (version 11)', () => {
  it('record a Lightning entry, never together with a transaction, one trade per entry', () => {
    expect(
      change((workspace) => {
        trade(workspace, LIGHTNING_TRADE_ID).txid = 'a'.repeat(64);
      }),
    ).toThrow('Lightning entry');
    expect(
      change((workspace) => {
        trade(workspace, LIGHTNING_TRADE_ID).liquidTxid = 'a'.repeat(64);
      }),
    ).toThrow('Lightning entry');
    expect(
      change((workspace) => {
        workspace.trades!.entries.push({
          ...trade(workspace, LIGHTNING_TRADE_ID),
          id: '71000000-0000-4000-8000-0000000000b0',
        });
      }),
    ).toThrow('at most one trade');
  });

  it('link a bank match and count a typed purchase for tax only on a transaction', () => {
    expect(
      change((workspace) => {
        delete trade(workspace, BANK_MATCH_TRADE_ID).txid;
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        const entry = trade(workspace, ASSET_SWAP_TRADE_ID);
        delete entry.txid;
        entry.source = 'tax-confirmed';
      }),
    ).toThrow('counted for tax');
  });

  it('save payment hashes in lowercase', () => {
    const workspace = nextFeaturesWorkspace();
    const strike = workspace.trades!.entries.find((entry) => entry.paymentHash)!;
    strike.paymentHash = 'E'.repeat(64);
    const parsed = validateWorkspace(workspace);
    expect(parsed.trades!.entries.find((entry) => entry.paymentHash)!.paymentHash).toBe(
      'e'.repeat(64),
    );
    expect(
      change((workspace) => {
        workspace.trades!.entries.find((entry) => entry.paymentHash)!.paymentHash = 'e'.repeat(63);
      }),
    ).toThrow();
  });
});

describe('outside payments', () => {
  it('name their trade exactly when matched, one payment per trade', () => {
    expect(
      change((workspace) => {
        delete payment(workspace).tradeId;
      }),
    ).toThrow('matched payment');
    expect(
      change((workspace) => {
        payment(workspace).status = 'open';
      }),
    ).toThrow('matched payment');
    expect(
      change((workspace) => {
        payment(workspace).tradeId = '71000000-0000-4000-8000-0000000000b1';
      }),
    ).toThrow('does not exist');
    expect(
      change((workspace) => {
        workspace.trades!.fiatPayments!.push({
          ...payment(workspace),
          id: '71000000-0000-4000-8000-0000000000b2',
        });
      }),
    ).toThrow('at most one outside payment');
    expect(
      change((workspace) => {
        payment(workspace).id = BANK_MATCH_TRADE_ID;
      }),
    ).toThrow('duplicate');
  });

  it('keep positive amounts with cents and known candidate references', () => {
    for (const edit of [
      (entry: FiatPayment) => (entry.amount = 0),
      (entry: FiatPayment) => (entry.amount = 1.005),
      (entry: FiatPayment) => (entry.date = '2026-02-30'),
      (entry: FiatPayment) => (entry.rejectedCandidates = ['tx:' + 'a'.repeat(64)]),
      (entry: FiatPayment) =>
        (entry.rejectedCandidates = [`btc:${'a'.repeat(64)}`, `btc:${'a'.repeat(64)}`]),
      (entry: FiatPayment) => (entry.rejectedCandidates = []),
    ])
      expect(change((workspace) => edit(payment(workspace)))).toThrow();
  });

  it('write and read candidate references', () => {
    const txid = 'ab'.repeat(32);
    for (const candidate of [
      { kind: 'bitcoin', txid },
      { kind: 'liquid', txid },
      { kind: 'lightning', counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'phoenix:a:b' },
    ] as const)
      expect(parseFiatPaymentCandidateKey(fiatPaymentCandidateKey(candidate))).toEqual(candidate);
    expect(parseFiatPaymentCandidateKey(`ln:${LIGHTNING_ACCOUNT_ID}: padded`)).toBeUndefined();
  });

  it('reopen a matched payment whose trade is deleted, and keep records with only payments', () => {
    const workspace = nextFeaturesWorkspace();
    const records = workspace.trades!;
    const next = withTradeRecords(workspace, {
      ...records,
      entries: records.entries.filter((entry) => entry.id !== BANK_MATCH_TRADE_ID),
    });
    const reopened = next.trades!.fiatPayments!.find((entry) => entry.id === MATCHED_PAYMENT_ID)!;
    expect(reopened.status).toBe('open');
    expect(reopened.tradeId).toBeUndefined();
    expect(reopened.rejectedCandidates).toEqual(payment(workspace).rejectedCandidates);
    const onlyPayments = withTradeRecords(workspace, {
      entries: [],
      fiatPayments: [records.fiatPayments![1]],
    });
    expect(onlyPayments.trades).toEqual({ entries: [], fiatPayments: [records.fiatPayments![1]] });
  });

  it('count at most 5,000 payments before parsing', () => {
    expect(() =>
      assertWorkspaceBudget({
        trades: { entries: [], fiatPayments: Array(MAX_FIAT_PAYMENTS + 1) },
      }),
    ).toThrow('outside payments');
  });
});

describe('round-trip links', () => {
  it('may have only Lightning members on a side, but never an empty side', () => {
    expect(
      change((workspace) => {
        delete roundTrip(workspace).outflowEntries;
      }),
    ).toThrow('at least one outflow');
    expect(
      change((workspace) => {
        roundTrip(workspace).inflowTransactionIds = [];
      }),
    ).toThrow('at least one outflow');
  });

  it('keep each Lightning entry in one link per side', () => {
    expect(
      change((workspace) => {
        workspace.annotations.bridges!.push({
          ...roundTrip(workspace),
          id: '71000000-0000-4000-8000-0000000000c0',
          inflowTransactionIds: ['c'.repeat(64)],
        });
      }),
    ).toThrow('more than one link');
  });

  it('save the inheritance choice only as false and media from the list', () => {
    expect(
      change((workspace) => {
        (roundTrip(workspace) as { inherit?: boolean }).inherit = true;
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        (roundTrip(workspace) as { medium?: string }).medium = 'zcash';
      }),
    ).toThrow();
  });

  it('keep round-trip details when an inflow joins the link or leaves it', () => {
    const workspace = nextFeaturesWorkspace();
    const outflow = `out:${'9'.repeat(64)}:0`;
    const withOutput = {
      ...workspace,
      annotations: {
        ...workspace.annotations,
        bridges: validateBridges(workspace.network, [
          ...workspace.annotations.bridges!.filter((bridge) => bridge.id !== ROUND_TRIP_ID),
          { ...roundTrip(workspace), outflowOutputIds: [outflow] },
        ]),
      },
    };
    const joined = linkInflowToOutflows(withOutput, {
      id: '71000000-0000-4000-8000-0000000000c1',
      inflowTransactionId: 'c'.repeat(64),
      outflowOutputIds: [outflow],
      provider: 'other',
    });
    const link = joined.annotations.bridges!.find((bridge) => bridge.id === ROUND_TRIP_ID)!;
    expect(link).toMatchObject({
      medium: 'monero',
      mediumName: 'Monero',
      inherit: false,
      viaCounterpartyId: MONERO_ACCOUNT_ID,
      outflowEntries: roundTrip(workspace).outflowEntries,
      inflowTransactionIds: ['5'.repeat(64), 'c'.repeat(64)],
    });
    const entryOnly: BridgeLink = {
      ...roundTrip(workspace),
      inflowTransactionIds: ['5'.repeat(64)],
      inflowEntries: [{ counterpartyId: LIGHTNING_ACCOUNT_ID, entryId: 'phoenix:receipt' }],
    };
    const kept = unlinkInflow(
      { ...workspace, annotations: { ...workspace.annotations, bridges: [entryOnly] } },
      '5'.repeat(64),
    );
    expect(kept.annotations.bridges).toEqual([{ ...entryOnly, inflowTransactionIds: [] }]);
    expect(trade(workspace, ASSET_SWAP_TRADE_ID).bridgeId).toBe(ROUND_TRIP_ID);
  });
});

describe('own accounts (version 11)', () => {
  it('accept the other-asset kind', () => {
    const workspace = nextFeaturesWorkspace();
    expect(
      validateWorkspace(structuredClone(workspace)).counterparties!.definitions.find(
        (party) => party.id === MONERO_ACCOUNT_ID,
      )!.boxKind,
    ).toBe('other-asset');
    expect(ADDRESS_SET_ID).toBe(workspace.wallets.addressSets![0].id);
  });
});
