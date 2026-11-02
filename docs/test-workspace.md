# Test workspace with made-up data

A ready-made encrypted workspace for trying Chaingraph without a node and
without real wallets. It holds six wallets, 47 transactions over about two
years and the labels a careful user would have recorded, so Provenance, the
Flow view and the KYC/noKYC colours have something to show straight away.

Everything in it is invented:

- The network is **testnet4**, so nothing can be mistaken for real funds.
- The wallet keys come from a fixed test seed written in plain text in
  `tests/fixtures/test-workspace.ts` (`TEST_WORKSPACE_SEED_PHRASE`). Anyone can
  derive them. **Never send coins to these addresses**, not even testnet coins.
- Transaction IDs are hashes of fixed names. These transactions never existed on
  any chain, but they are internally consistent: inputs reference earlier
  outputs with matching values and scripts, every transaction pays a fee, and
  all addresses are valid testnet addresses.

## Generate it

```sh
npm run fixture:test-workspace
```

This writes `test-data/test-workspace.chaingraph` (ignored by git). Pass a path
to write somewhere else:
`node --import tsx scripts/generate-test-workspace.ts /tmp/demo.chaingraph`.

The file is encrypted exactly as **Export workspace** encrypts a workspace.
The decrypted content is identical on every run; the file bytes still differ
because every encryption uses a fresh salt and IV.

## Import it

1. Start Chaingraph (`npm run dev`). No backend network needs to be configured.
2. On the Workspaces screen choose **Open file** and pick the generated file.
3. Enter the password **`test-workspace`**.

The workspace opens as **Test workspace (made-up testnet4 data)**. If your
backend does not serve testnet4 it opens for offline inspection with live
lookups disabled, which is all it needs. If your backend does serve testnet4,
avoid refreshing the wallets or loading more data: a real testnet4 node knows
none of these transactions.

## The wallets

| Wallet            | Script type          | Role in the story                                 |
| ----------------- | -------------------- | ------------------------------------------------- |
| Savings (Sparrow) | Native SegWit (vpub) | Receives the KYC exchange purchases               |
| Spending          | Taproot (tpub)       | Everyday payments; where KYC and noKYC coins meet |
| P2P stack         | Nested SegWit (upub) | Receives the noKYC cash purchases; sells to Anna  |
| Parents           | Native SegWit (vpub) | Holds the gift from the parents                   |
| Cold storage      | Legacy (tpub)        | Long-term KYC savings, moved several times        |
| Post-mix          | Native SegWit (vpub) | Receives the CoinJoin output                      |

Each wallet is recorded as fully scanned, with 20 unused addresses after the
last used one on both the receive and change branches.

## The story

All amounts below are approximate; dates are block times.

**Purchases (inflows).** Each has a sender and a KYC or noKYC tag, recorded
the same way the Provenance worklist records them. Purchases carry **EUR
paid**; the cash purchases also carry a **Premium %**.

| Sender     | Class | Into              | What happens                                                      |
| ---------- | ----- | ----------------- | ----------------------------------------------------------------- |
| Kraken     | KYC   | Savings (Sparrow) | Monthly savings plan, 16 purchases of EUR 250 to 400, Nov 2024 on |
| Bitpanda   | KYC   | Savings (Sparrow) | EUR 2,500 (Jan 2025) and EUR 1,800 (Jun 2025)                     |
| Coinbase   | KYC   | Spending          | EUR 1,200 (Dec 2024), EUR 900 (Jul 2025), EUR 700 (Aug 2026)      |
| Joe (P2P)  | noKYC | P2P stack         | Cash meetings: EUR 650 at 8% premium, EUR 800 at 7% premium       |
| Bisq trade | noKYC | P2P stack         | EUR 1,000 at 4% premium, EUR 1,100 at 5% premium                  |
| Parents    | noKYC | Parents           | A 0.02 BTC gift (Feb 2025), no EUR recorded                       |
| (nobody)   | none  | Spending          | 0.0031 BTC on 23 Mar 2025, deliberately left without any label    |

**Moves between your own wallets (internal).** None of these carry a sender;
they inherit from the coins they spend.

- KYC-only chain: Kraken and Bitpanda coins are consolidated into Cold storage
  (Apr 2025), rotated to a new address (May 2025), joined by a second savings
  consolidation (Sep and Oct 2025), consolidated again (Dec 2025) and rotated
  once more (Feb 2026). A third consolidation follows in Apr 2026. Every coin
  in Cold storage stays **KYC**.
- noKYC-only chain: the first Joe and Bisq coins are consolidated in P2P stack
  (Jun 2025), moved to a fresh address (Jul 2025), partly sold to Anna, and the
  change moves on (Nov 2025) before a second sale. Every coin stays **noKYC**.
- Post-mix spends its CoinJoin output to itself (Jan 2026).
- Parents moves the rest of the gift to a new address (Oct 2026).

**The contamination event.** On 13 Mar 2026, "Combine coins for a larger
purchase" spends the KYC change of the first Hardware shop payment (Coinbase)
together with Joe's second noKYC coin. Its output is **MIXED**. This is the
only transaction that first combines the two classes; moving the mixed coin
again (the Laptop payment) does not count as a second event.

**The CoinJoin.** On 12 Oct 2025, "CoinJoin round" spends the second Bisq coin
with four outside inputs and creates five equal 0.01 BTC outputs. One goes to
Post-mix and the leftover change returns to P2P stack. Both inherit the outside
inputs, so they read **noKYC +unknown**.

**Payments (outflows).** Each has a recipient except one.

| Date        | From      | Recipient        | Paid with                         | EUR received           |
| ----------- | --------- | ---------------- | --------------------------------- | ---------------------- |
| 3 Mar 2025  | Spending  | Hardware shop    | Coinbase coin (KYC)               |                        |
| 23 Sep 2025 | P2P stack | P2P sale to Anna | Joe and Bisq coins (noKYC)        | EUR 655, 5% premium    |
| 9 Nov 2025  | Parents   | Friend loan      | The gift (noKYC)                  |                        |
| 22 Jan 2026 | Spending  | (nobody)         | The unlabeled inflow              |                        |
| 8 Apr 2026  | Spending  | Hardware shop    | The MIXED coin plus Coinbase coin |                        |
| 14 May 2026 | P2P stack | P2P sale to Anna | Change of the first sale (noKYC)  | EUR 488.50, 6% premium |

The contamination event and the CoinJoin are bookmarked, and most internal
transactions carry a short label.

## Guided tour

**1. Provenance overview.** Open **Provenance**. The bar shows almost every
inflow labelled.

**2. Inflows to label.** Exactly one row: the 0.0031 BTC inflow into Spending
from 23 Mar 2025. Try **Add a sender…** and **KYC** or **noKYC** on it; the row
leaves the list once it has both, and its coins update everywhere. Undo puts it
back.

**3. Outflows to label.** Two rows. The 22 Jan 2026 payment from Spending is
the ordinary missing recipient. The CoinJoin round also appears, marked
**Collaborative**: its other outputs belong to the other participants, not to
anyone you paid.

**4. Coins.** The current coins and their status: Cold storage and the late
Coinbase purchase are **KYC**, P2P stack and Parents are **noKYC**, Spending's
change from the Laptop payment is **MIXED**, the CoinJoin outputs are
**noKYC +unknown** and the change of the unlabeled payment is **UNKNOWN**.
Use the totals at the top to filter, and the wallet menu to look at one wallet.

**5. Mixing.** One event: "Combine coins for a larger purchase" on
13 Mar 2026, with Coinbase on the KYC side and Joe (P2P) on the noKYC side.
Use the arrow to open it in the inspector.

**6. Sources.** One row per sender, with the EUR recorded as paid and the
recipients it reached:

- Kraken and Bitpanda reached nobody; their coins sit in Cold storage.
- Coinbase reached the Hardware shop.
- Joe (P2P) reached the Hardware shop (through the contamination event) and
  Anna.
- Bisq trade reached Anna. It also counts eight outflows without recipient:
  the other participants' CoinJoin outputs.
- Parents reached the Friend loan.
- The unlabeled inflow shows as its own source with one unlabeled payment.

**7. Flow view.** Open **Graph**, then **Flow**. Without a selection it starts
from the newest wallet transactions on the graph. Pick the bookmarked
contamination event (left panel, **Bookmarks**) and Flow moves to it: the edge
from Coinbase's change is KYC, the one from Joe's coin is noKYC, and the output
is mixed. Follow the outputs forward to the Laptop payment. Select a Cold
storage transaction to see a chain that is KYC all the way, or the CoinJoin
round to see the outside inputs as unknown. The toolbar switches the edge
colours back to script types.

**8. Graph highlight.** On the canvas, **Highlight → KYC provenance** colours
wallet outputs by status for the session.

**9. EUR fields.** Open a purchase, for example a Joe (P2P) inflow, in the
inspector or in Wallet record details: **EUR paid**, **Premium %** and the
derived **€/BTC** are filled in. The sales to Anna show **EUR received**.

**10. Inherited labels.** **Export inherited labels (BIP329)** in Provenance
previews labels such as `[MIXED] Joe (P2P), Coinbase` for the coin in Spending.

## Changing the story

The story lives in `tests/fixtures/test-workspace.ts` and is written with the
same operations the app uses: wallet addresses come from the wallet derivation,
senders and recipients from the counterparty functions, KYC/noKYC from the
Provenance class tags and EUR from the fiat fields. The generator script
encrypts it through the normal workspace export. `tests/integration/workspace/testWorkspace.test.ts`
imports the generated file through the normal import path and checks the
story above, so it fails if a change to the data or to the engine alters the
outcome.
