# Test workspace with made-up data

A ready-made encrypted workspace for trying Map Your Sats without a node and
without real wallets. It holds nine wallets, 84 transactions over about two
years and the labels a careful user would have recorded, so Provenance, the
Flow view and the KYC/noKYC colours have something to show straight away. Its
later part has a scenario for each newer feature: ramp kinds and trade
details, own accounts at Kraken, Phoenix, Aqua and Wallet of Satoshi (black
boxes with a recorded balance), Boltz and SideSwap links,
possible own wallets, a Whirlpool mix and an Umbrel LND node.

Everything in it is invented:

- The network is **testnet4**, so nothing can be mistaken for real funds.
- The wallet keys come from a fixed test seed written in plain text in
  `tests/fixtures/test-workspace.ts` (`TEST_WORKSPACE_SEED_PHRASE`). Anyone can
  derive them. **Never send coins to these addresses**, not even testnet coins.
- Transaction IDs are hashes of fixed names. These transactions never existed on
  any chain, but they are internally consistent: inputs reference earlier
  outputs with matching values and scripts, every transaction pays a fee, and
  all addresses are valid testnet addresses.

The hosted browser-only build (`npm run build:hosted`) generates this
workspace into `dist-hosted/demo/` as its public demo and opens it with the
password below, so the demo needs no committed file.

## Generate it

```sh
npm run fixture:test-workspace
```

This writes two files to `test-data/` (ignored by git):

- `test-workspace.chaingraph`: the encrypted workspace.
- `umbrel-lnd-accounts.json`: what `lncli wallet accounts list` would print on
  the story's Umbrel node, for trying the LND / Umbrel import by hand. It holds
  only public keys.

Pass a path to write the workspace somewhere else; the account list is written
next to it:
`node --import tsx scripts/generate-test-workspace.ts /tmp/demo.chaingraph`.

The file is encrypted exactly as **Export workspace** encrypts a workspace.
The decrypted content is identical on every run; the file bytes still differ
because every encryption uses a fresh salt and IV.

## Import it

1. Start Map Your Sats (`npm run dev`). No backend network needs to be configured.
2. On the Workspaces screen choose **Open file** and pick the generated file.
3. Enter the password **`test-workspace`**.

The workspace opens as **Test workspace (made-up testnet4 data)**. If your
backend does not serve testnet4 it opens for offline inspection with live
lookups disabled, which is all it needs. If your backend does serve testnet4,
avoid refreshing the wallets or loading more data: a real testnet4 node knows
none of these transactions.

## The wallets

| Wallet               | Script type                                                | Role in the story                                 |
| -------------------- | ---------------------------------------------------------- | ------------------------------------------------- |
| Savings (Sparrow)    | Native SegWit (vpub)                                       | Receives the KYC exchange purchases               |
| Spending             | Taproot (tpub)                                             | Everyday payments; where KYC and noKYC coins meet |
| P2P stack            | Nested SegWit (upub)                                       | Receives the noKYC cash purchases; sells to Anna  |
| Parents              | Native SegWit (vpub)                                       | Holds the gift from the parents                   |
| Cold storage         | Legacy (tpub)                                              | Long-term KYC savings, moved several times        |
| Post-mix             | Native SegWit (vpub)                                       | Receives the CoinJoin and Whirlpool outputs       |
| Umbrel LND · nested  | Nested SegWit receive, native SegWit change (upub, hybrid) | The node's m/49' account                          |
| Umbrel LND · segwit  | Native SegWit (vpub)                                       | The node's m/84' account, never used              |
| Umbrel LND · taproot | Taproot (tpub)                                             | The node's m/86' account, only receives change    |

Each wallet is recorded as fully scanned, with 20 unused addresses after the
last used one on both the receive and change branches. The three Umbrel
wallets were added with the LND / Umbrel import from
`umbrel-lnd-accounts.json`, so they check LND's key counts plus 100 addresses
per branch instead (126 receive and 101 change addresses for the nested
account). The node's keys come from the same public seed phrase with a suffix
of its own, so its m/49' account does not repeat the P2P stack.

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
| Bitpanda   | KYC   | Savings (Sparrow) | EUR 3,000 (May 2026) with fee, SEPA, reference and a statement    |
| Joe (P2P)  | noKYC | P2P stack         | A EUR 4,000 cash meetup at 6% premium (May 2026)                  |
| Coinbase   | KYC   | Spending          | EUR 1,500 (Jun 2026), later sent through the old phone wallet     |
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
together with Joe's second noKYC coin. Its output is **Mixed**. This is the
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
| 22 Jan 2026 | Spending  | (nobody)         | The unlabelled inflow             |                        |
| 8 Apr 2026  | Spending  | Hardware shop    | The Mixed coin plus Coinbase coin |                        |
| 14 May 2026 | P2P stack | P2P sale to Anna | Change of the first sale (noKYC)  | EUR 488.50, 6% premium |
| 25 May 2026 | P2P stack | P2P sale on Bisq | Change of the second sale (noKYC) | EUR 387.30, 3% premium |

The sale on Bisq also records a 0.00012 BTC trade fee, SEPA and a trade
reference. The later scenarios add more payments below.

**Ramp kinds.** Kraken, Bitpanda and Coinbase are **Exchange**, Joe (P2P) is
**P2P cash**, Bisq trade is **P2P online** on the platform Bisq, Parents is
**Gift** and the Hardware shop is **Merchant**. Each kind applied its usual
class to the counterparty itself: the exchanges are KYC, Joe and Bisq are
noKYC, a gift has no class.

## Later scenarios (May to October 2026)

**Trade details.** The Bitpanda purchase of 17 May 2026 (EUR 3,000) records a
EUR 44.85 fee, SEPA, a trade date two days earlier, the reference
`TEST-BP-2026-0001` and one evidence entry. The evidence is test data: its
SHA-256 is the hash of a fixed text, and no such file exists. The cash meetup
with Joe on 20 May 2026 records EUR 4,000 at 6% premium, method cash.

**Kraken account (own account, KYC).** The counterparty "Kraken account" has
the kind **Own account** and the class KYC. Spending withdraws
0.003 BTC on 7 Jun 2026 before anything was deposited; Savings deposits the
Bitpanda coin on 13 Jun; Spending withdraws 0.004 BTC on 20 Jun; P2P stack
deposits Joe's cash coin on 27 Jun ("Deposit cash coins to Kraken",
bookmarked); the Umbrel node withdraws 0.012 BTC on 17 Aug. The first two
withdrawals are **KYC**, the last is **Mixed**, and the noKYC deposit is a
disclosure: Kraken now knows those coins.

**Buys & sells.** The Kraken account is also a venue account. Three buys are
booked on it (EUR 1,000 on 6 May, EUR 1,500 on 21 May and EUR 2,000 on 1 Jun
2026, each with a EUR trading fee, SEPA from "N26 current account" and a
`TEST-KRAKEN-B` reference from the `kraken-ledger` source), and withdrawal
trades with a 0.00001 BTC fee are linked to the 20 Jun and 17 Aug withdrawals.
The 7 Jun withdrawal has no trade and counts from the chain. The account's
balance is its buys plus the two deposits less the three withdrawals and fees;
its class is **Mixed**. Payment accounts: Cash, N26 current account and
Sparkasse (made-up IBAN endings) and Revolut. The Bitpanda buy names
Sparkasse, Joe's 20 May meetup Cash, the second Bisq buy N26 (SEPA), the Bisq
sale N26 and the second sale to Anna Cash. A EUR 500 cash meetup with Joe on
20 Sep 2026 at 7% premium is recorded by hand without a transaction or BTC
amount, so it is the one row marked **?**.

**Phoenix (own Lightning wallet, no class).** Created from the Phoenix
template, so its kind is **Lightning wallet**. A 0.0015 BTC withdrawal to
Spending on 10 Jun 2026 comes before any deposit, so it stays **Unknown** and
keeps asking for a class. Spending tops Phoenix up with a KYC coin (9 Jul),
P2P stack with a noKYC coin (14 Jul), and the 0.003 BTC withdrawal of 19 Jul
is **Mixed**: the merge happened inside Phoenix. Two balances read in the
Phoenix app are recorded: 0.002 BTC on 9 Jun, the day before the first
withdrawal (received inside, over Lightning), and 0.0002 BTC on 22 Jul, when
the chain alone gives 0.002 BTC, so 0.0018 BTC was spent inside.

**Wallet of Satoshi (own Lightning wallet).** Created from its template.
Spending tops it up with 0.001 BTC from the mixed Phoenix withdrawal on
26 Oct 2026; nothing comes back, so its balance is that deposit and its class
**Mixed**.

**Boltz.** Two separate swaps, each linked 1:1: Spending pays 0.002 BTC KYC
out on 23 Jul and 0.001989 BTC comes back into Savings the same day; P2P stack
pays 0.0015 BTC noKYC out on 7 Aug and 0.001491 BTC comes back into P2P stack.
The first payout stays **KYC** and the second **noKYC**; the swaps never pool.

**SideSwap and Aqua.** On 20 Aug 2026 Savings (KYC, Bitpanda) pays 0.005 BTC
and P2P stack (noKYC, Joe) pays 0.003 BTC to SideSwap; two payouts of 0.006 and
0.001955 BTC return to Spending. One link holds both payments and both payouts
(N:M), so both payouts are **Mixed** and the first records the merge. The
coins sat in **Aqua**, a Liquid wallet created from its template, between the
swaps, so the link names Aqua: its black box shows two swaps in and two out
and 0.000045 BTC left.

**Umbrel LND.** Spending's Boltz change funds receive index 0 of
**Umbrel LND · nested** (a nested SegWit address starting with `2`). A
channel open on 13 Aug returns its change to change index 0, a native SegWit
`tb1q` address of the same m/49' key. The last Kraken withdrawal arrives at
receive index 23, beyond a gap limit of 20; the scan floor from LND's key
counts covers it. A second channel open on 25 Aug sends its change to
**Umbrel LND · taproot**, which receives nothing else. Both channel opens pay
"Lightning channels".

**Whirlpool.** On 30 Aug a P2P coin is split to 0.010035 BTC, and on 5 Sep it
joins four other inputs in a mix with five equal 0.01 BTC outputs, one of them
to Post-mix (bookmarked as "Whirlpool mix").

**Possible own wallets.** Four paths leave a wallet for outside addresses and
come back:

| Path | Dates                 | What happens                                                                                 | Expected                                                 |
| ---- | --------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A    | 7 Sep 2026            | Savings sweeps everything to one address, which sweeps on to Cold storage three blocks later | Suggestion, score about 95%                              |
| B    | 14 to 20 Sep 2026     | A Coinbase coin from Spending passes three Taproot addresses and lands in Parents            | Already confirmed as "Old phone wallet"                  |
| C    | 24 Sep 2026           | Spending pays an address whose coin is spent together with a stranger's input into P2P stack | Suggestion, score about 8%, marked mixed                 |
| D    | 19 Sep to 19 Oct 2026 | P2P stack pays exactly 0.01 BTC to an address that forwards it to Spending a month later     | Suggestion, score about 50%, lowered by the round amount |

The contamination event, the CoinJoin, the noKYC deposit to Kraken and the
Whirlpool mix are bookmarked, and most internal transactions carry a short
label.

## Guided tour

**1. Provenance overview.** Open **Provenance**. **Overview** splits the
current coins by class: about half KYC, the rest noKYC, Mixed, Partly unknown
and Unknown, then the same classes per wallet. **Next steps** offers labelling
5 incoming payments, naming 6 recipients, reviewing 3 possible own wallets and
checking the transactions that combined KYC and noKYC coins.

**2. Inflows to label.** Five rows:

- The 0.0031 BTC inflow into Spending from 23 Mar 2025, with nothing
  recorded. Try **Add a sender…** and **KYC** or **noKYC** on it; the row
  leaves the list once it has both, and its coins update everywhere. Undo
  puts it back.
- The Phoenix withdrawal of 10 Jun 2026: it has a sender but no class,
  because nothing had been sent to Phoenix yet.
- The arrivals of paths A, C and D in Cold storage, P2P stack and Spending.
  Each asks "Transfer through an unknown wallet of yours?" with **Very likely**,
  **Possible** or **Unlikely** and offers **This is mine**.

The Boltz and SideSwap payouts and the Kraken withdrawals are not listed:
links and own accounts already explain them.

**3. Outflows to label.** Six rows. The 22 Jan 2026 payment from Spending is
the ordinary missing recipient. The CoinJoin round and the Whirlpool mix are
marked **Shared transaction (CoinJoin)**: their other outputs belong to the
other participants. The first payments of paths A, C and D carry the same own-wallet
hint. The Boltz and SideSwap payments need no recipient.

**4. Coins.** Cold storage and the late Coinbase purchase are **KYC**; P2P
stack and Parents' gift are **noKYC**, while Parents also holds a **KYC** coin
from Coinbase that came through the old phone wallet. **Mixed**: Spending's
change from the Laptop payment, the change of the Wallet of Satoshi top-up
(from the second Phoenix withdrawal), both SideSwap payouts and the Umbrel
taproot change. The CoinJoin and Whirlpool outputs in
Post-mix are **noKYC + outside coins**. **Unknown**: the change of the unlabelled
payment, the early Phoenix withdrawal and the arrivals of paths A, C and D.
The wallet menu also lists "Old phone wallet".

**5. KYC + noKYC combined.** Four events:

- "Combine coins for a larger purchase" on 13 Mar 2026: Coinbase on the KYC
  side, Joe (P2P) on the noKYC side.
- The Phoenix withdrawal of 19 Jul 2026, a merge inside Phoenix: Kraken
  account against Joe (P2P).
- The SideSwap payout of 21 Aug 2026, a merge inside the link: Bitpanda
  against Joe (P2P).
- The Kraken withdrawal of 17 Aug 2026 to the Umbrel node, a merge inside the
  Kraken account: Bitpanda against Joe (P2P).

Below them, **noKYC coins revealed to a KYC service** lists one payment:
"Deposit cash coins to Kraken" on 27 Jun 2026, with Joe (P2P) as the source.

**6. Accounts and swaps.** **Black boxes** shows four accounts: Aqua (Liquid,
two swaps in and out), Kraken account (exchange, buys, deposits and
withdrawals), Phoenix (Lightning) and Wallet of Satoshi (Lightning, one
deposit). Open Phoenix's **Recorded balances**: 0.002 BTC received inside
before the first withdrawal, 0.0018 BTC spent inside by 22 Jul, a balance of
0.0002 BTC. Record another balance and Undo removes it again. Below,
**Coins that came back** lists every inflow explained by an own account or a
link: the three Kraken withdrawals (**From Kraken account**, the first one with
no deposits before it), the two Phoenix withdrawals, the two Boltz payouts each
with its own payment, and the two SideSwap payouts sharing both payments,
**Through** Aqua. **Unlink** removes a link; Undo restores it.

**7. Possible own wallets.** Three suggestions, most likely first: path A
(every input from your wallets, moved on in full, same address type, within 6
blocks), path D (also traced and moved on in full, but a round amount, a slower
forward and another address type) and path C (an outside input, marked mixed). Press **This is mine** on A to see its
inflow and outflow leave the worklists; Undo brings them back. Under
**Decided**, "Old phone wallet" holds the three addresses of path B. Its
transfers are moves between your wallets, which is why Parents holds a KYC
Coinbase coin.

**8. Sources.** One row per sender, with the EUR recorded as paid and the
recipients it reached:

- Kraken reached nobody; its coins sit in Cold storage.
- Bitpanda reached the Kraken account and, through the Kraken withdrawals,
  Lightning channels.
- Coinbase reached the Hardware shop.
- Joe (P2P) reached the Hardware shop (through the contamination event),
  Anna, the sale on Bisq, the Kraken account, Phoenix, Wallet of Satoshi and
  Lightning channels.
- Bisq trade reached Anna and the sale on Bisq. It also counts eight outflows
  without recipient: the other participants' CoinJoin outputs.
- Parents reached the Friend loan.
- Kraken account reached Phoenix, Wallet of Satoshi and Lightning channels.
- The unlabelled inflow shows as its own source with one unlabelled payment.

**9. Flow view.** Open **Graph**. Without a selection, Flow starts from the
newest wallet transactions, one lane per wallet. Pick the bookmarked
contamination event (left panel, **Bookmarks**) and Flow moves to it: the edge
from Coinbase's change is KYC, the one from Joe's coin is noKYC, and the output
is mixed. Follow the outputs forward to the Laptop payment. Select a Cold
storage transaction to see a chain that is KYC all the way, the CoinJoin round
or the Whirlpool mix to see the outside inputs as unknown, or the old phone
wallet hops to see a KYC chain into Parents. The toolbar switches the edge
colours back to script types. Labelled senders and recipients sit as chips in
the **In** band above the lanes and the **Out** band below, unlabelled ones in
the **? Unknown source** and **? Unknown destination** rows; the other CoinJoin
participants' outputs share one **CoinJoin participants** chip, and the Boltz
and SideSwap links are drawn as **⇄** connectors when both ends are shown.
Edges show the amount they carry; **BTC** and **sats** switch the unit. The
fixture has no coin check, so no coin is marked unspent and lanes show no
balance.

**10. Label an unknown from Flow.** Stay in **Graph**. The toolbar says
**11 to label · 3 possible own wallets**, and the transactions in view that need something carry a
round **?**; transactions that combined KYC and noKYC coins carry a **!**. **Next unknown**
(or **N** inside Flow) steps through them in time order and opens each with its
quick labels. The oldest is the unlabelled 0.0031 BTC inflow of 23 Mar 2025,
which asks **Where did this come from?** in the sidebar. Choose
**Cash meetup**: the **?** disappears, the counter drops to 10 and the coin
turns noKYC. Undo puts it back. A **!** opens what happened in plain words with
**Open in Provenance**. A **Possibly your wallet** chip opens **This is mine**,
**Reject** and **Why?** in the sidebar.

**11. EUR fields and trade details.** Open the Bitpanda purchase of 17 May
2026 in the inspector or in Wallet record details (in Provenance its row shows
the summary and a pencil to edit): **EUR paid**, the fee, SEPA,
the trade date, the reference and the evidence entry are filled in, and the
price shows **incl. fee**. The cash meetup of 20 May shows **Premium %** and
the implied market price; the sale on Bisq shows **EUR received**, premium and
the BTC fee.

**12. Inherited labels.** **Export inherited labels** in Provenance warns that
the file is not encrypted and downloads labels such as `[MIXED] Joe (P2P), Coinbase` for the coin in Spending.

**13. Buys & sells.** Open **Buys & sells**: the Kraken account shows its
balance, every recorded purchase and sale is a row linked to its transaction,
and **Next missing** opens the hand-recorded cash meetup. Enter a BTC amount
and only the link stays missing. Set **Cost basis** to FIFO to see the sales
matched against the oldest coins, with the two sales to Anna and the Bisq
sale held for more than a year. To try the column mapping, save a few lines
such as these as a `.csv` file and open **Import CSV**:

```text
Buchungsdatum;Vorgang;Menge (mBTC);Betrag;Gegenpartei;Bezahlt mit;Referenz
03.10.2026 18:30;Kauf;2,5;"237,50";Erika Muster;Bargeld;T-100
15.10.2026 12:00;Verkauf;-0,8;"79,10";Erika Muster;Bargeld;T-102
31.10.2026 23:59;Zinsen;0,01;;;;T-104
```

The dialog suggests every column, reads mBTC and decimal commas, marks
"Zinsen" as ignored and offers Erika Muster and Bargeld as a new counterparty
and payment account. Import once and the next file with the same columns uses
the saved template.

**14. Umbrel / LND.** Open **Wallet**, pick **Umbrel LND · nested** and open
**Wallet details** from the **…** menu: nested SegWit receive, native SegWit change, and the
addresses checked on every refresh (126 receive, 101 change). Receive index
23 has activity; a gap limit of 20 alone would have stopped before it. To try
the import, open **Add wallet**, switch to **LND / Umbrel** and load
`test-data/umbrel-lnd-accounts.json`. In this workspace the review marks the
three accounts as already present and lists the channel key family as left
out; in a new testnet4 workspace it creates the same three wallets.

## Checking the deep search by hand

The test workspace has no backend, so **Search deeper** in **Possible own
wallets** is disabled there; the e2e browser tests do not cover it either. The
search is covered by unit tests against a synthetic chain
(`tests/fixtures/deep-search-chain.ts`) and through the session read path with
a fake proxy (`usePossibleOwnWalletsDeepSearch.test.tsx`). To check it by hand
against your own testnet4 node: add two wallets, send from the first to an
address of a third wallet you do not add, forward from there to a second
address of that wallet and on to the second wallet, then refresh both wallets without opening their transactions in Flow, which
would load the middle transaction as input context.
**Possible own wallets** shows nothing; **Start** with depth 2 finds one
suggestion marked **Found by deep search** (2 hops), and **This is mine** loads
the middle transaction. **Undo** removes it again.

## Changing the story

The story lives in `tests/fixtures/test-workspace.ts` and is written with the
same operations the app uses: wallet addresses come from the wallet derivation,
senders and recipients from the counterparty functions, ramp kinds from the
ramp editor and templates, KYC/noKYC from the Provenance class tags, EUR and
trade details from the fiat fields, venue accounts, payment accounts and
withdrawal links from the trade edits, Boltz and SideSwap from the link editor,
the old phone wallet from the suggestion that **Possible own wallets** makes,
and the Umbrel wallets from the LND import of the generated account list.
Transactions may be written in any order; they are stored in block order, and
a coin can only be spent after it confirmed. The generator script
encrypts it through the normal workspace export. `tests/integration/workspace/testWorkspace.test.ts`
imports the generated file through the normal import path and checks the
story above, so it fails if a change to the data or to the engine alters the
outcome.
