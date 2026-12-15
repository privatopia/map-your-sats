# Frequently asked questions

## Is Map Your Sats tax software?

No. It shows where your coins came from and keeps a ledger of what you bought
and sold. **Buys & sells** can work out FIFO or moving-average cost basis as a
working aid, and it exports files for tax tools such as Kassiber and dali-rp2.
It does not file anything, does not know your personal tax situation and is not
tax advice.

## Do I need my own node?

No, but your own node is the private way. Self-hosted, Map Your Sats reads the
chain from your own Bitcoin Core node and Electrum server (such as Fulcrum or
electrs), which node systems like Umbrel and Start9 provide.

Without a node, use the hosted version at <https://map.privatopia.de>. It opens
a made-up demo workspace, which stays offline. A workspace of your own stays
offline too until you agree to load chain data from Blockstream's public
server, for Bitcoin and Liquid. Blockstream then sees your IP address and all
addresses of that workspace, and can link them as one person's wallets. See
[Privacy and threat model](privacy.md#the-hosted-version) and
[Getting started](getting-started.md).

## Can it see Lightning or Liquid?

Liquid, yes: add a Liquid wallet from its CT descriptor under **Add wallet** >
**Liquid**. Its amounts are unblinded in your browser, and its balance is shown per asset
(L-BTC, EURx, USDt and others). The blinding key stays in the encrypted
workspace and is never sent anywhere. Which descriptor forms are accepted, and
why `slip77` is preferred, is in the [user guide](user-guide.md#liquid-wallets).
On the hosted site, Liquid wallets load
from Blockstream's public server after the same consent as Bitcoin.

Lightning channels are not followed. The on-chain wallet of an Umbrel or LND
node can be imported directly, and a Lightning wallet such as Phoenix can be
treated as an **Own account**, so coins you withdraw inherit what you paid in.
Link swaps and pegs (Boltz, SideSwap) with **Link to outflow…**.

A Lightning wallet's payment history can be imported from Phoenix, LND, Core
Lightning, Blink, Zeus, Alby Hub and the Bull Bitcoin wallet. You can then say
who sent a receipt and where a payment went, ignore small payments under a
threshold, and link payments between your own Lightning wallets and exchange
accounts. See [Accounts and swaps](user-guide.md#accounts-and-swaps).

## What do KYC, noKYC and Mixed mean?

- **KYC** coins come only from sources that know your identity, such as an
  exchange where you verified yourself.
- **noKYC** coins come only from sources that do not, such as a cash meetup, a
  P2P platform like Bisq, mining or a gift.
- **Mixed** coins combine both. Once KYC and noKYC coins are spent together,
  the KYC side can link the noKYC coins to you.

You decide the class of each incoming payment, or of a counterparty, which then
applies to every payment from it. Map Your Sats carries the class through every
move between your wallets.

## Why are some coins "partly unknown"?

A coin is **Partly unknown** (shown as **KYC + outside coins** or **noKYC +
outside coins**) when part of it comes from coins outside your wallets that
nobody classified. This happens when a transaction spent your coins together
with someone else's, as in a CoinJoin or payjoin. **Unknown** coins come only
from inflows you have not classified yet. Labelling those inflows, or naming
the owner of the outside inputs, removes the unknown part.

## How are CoinJoins handled?

Map Your Sats recognises CoinJoins by their shape (Whirlpool, Wasabi 1.x,
WabiSabi, JoinMarket, or equal outputs in general) and marks them in Flow and
the worklists. Your coins keep their class through the mix, plus the
unclassified coins of the other participants, so a mixed noKYC coin reads
**noKYC + outside coins**. In **Outflows to label**, a CoinJoin is marked
**Shared transaction (CoinJoin)** because its other outputs belong to the other
participants. Possible own wallets and connection searches stop at CoinJoins.
A CoinJoin improves your privacy on chain; Map Your Sats does not pretend it
erases the history of the coins you put in.

## Can I use it for clients?

Yes. Advisors can ask a client for watch-only extended public keys, never
seeds, and build a source-of-funds overview in a separate workspace per client,
with its own password. Encrypted workspace exports pass the work back and
forth, and exports of labels and trades can support the documentation. Keep in
mind that the result rests on the client's own statements about each payment:
it organises and checks their story against the chain, it is not an
independent verification. Privatopia also offers help with this; see the
[project page](https://privatopia.de/map-your-sats).

## How do exchange accounts work?

Bitcoin you send to an exchange or a Lightning wallet and later withdraw is
still yours, but it no longer moves on chain in between. Set that
counterparty's **Kind** to **Own account**. Every deposit then counts as paid
in, and every withdrawal inherits everything you paid in up to that point, plus
the account's own class: a withdrawal from a KYC exchange is always KYC,
because the exchange knows the address. In **Buys & sells**, a venue account
on the same counterparty also adds up the buys made there, its deposits and its
withdrawals, and warns when more left it than came in.

## What if I made a mistake?

Every edit can be undone with **Undo** in the header, up to 15 steps per
session. A link or a Possible own wallets decision can be removed later under
**Accounts and swaps** or **Decided**.

## What about my existing chaingraph data?

Map Your Sats is a fork of chaingraph and uses the same browser storage. If you
open it at the same address as your old chaingraph install, your saved
workspaces are listed and open with their passwords. Encrypted `.chaingraph`
exports open as well. Once Map Your Sats saves a workspace it uses a newer
format that chaingraph does not know, so keep an export if you might go back.
Server settings carry over too; see
[Upgrading from chaingraph](deployment.md#upgrading-from-chaingraph).

## Does anything leave my computer?

Only what your node needs to answer: the addresses (as script hashes) and
transactions you look up go to your own Bitcoin Core and Electrum server, and
market-price requests go to the configured price provider. The laptop price package requests the full EUR history from mempool.space, which sees the server IP and the currency. Your keys,
labels and trades stay encrypted in your browser.

The hosted version sends nothing until you agree, per workspace, to use a
public server. After that your browser asks Blockstream's public Esplora server
about every address and transaction of the wallets in that workspace, for
Bitcoin and Liquid. Blockstream sees your IP address and can tell that these
addresses belong to one person, including KYC and noKYC wallets you keep there
together. A VPN or Tor Browser hides only your IP address. **Disconnect from
Blockstream** turns it off again. Nothing is sent to Privatopia. For full privacy, run Map Your
Sats with your own node. See [Privacy and threat model](privacy.md).

## What happens if I forget my password?

The workspace cannot be opened, by you or anyone else. There is no recovery.
Keep your password in a password manager and keep encrypted exports.

## Does it support multisig or descriptors?

Single-key descriptors, yes: `pkh`, `sh(wpkh)`, `wpkh` and key-path `tr`,
including master keys and custom paths, next to account-level extended public
keys and LND's account list. Presets cover Bisq 1, Samourai/Ashigaru, Wasabi
and Electrum.

Multisig wallets (from a descriptor, BSMS, Coldcard, BlueWallet, Caravan,
Specter or Electrum) and wallets made of a fixed list of addresses have their
own tabs in **Add wallet**. See
[Multisig and address-list wallets](user-guide.md#multisig-and-address-list-wallets).

## I bought bitcoin by bank transfer on Bisq or RoboSats. How do I record it?

Add the bank payment under **Provenance > Outside payments**, by hand, by
pasting rows or from a bank file. The app suggests the bitcoin that most likely
arrived for it, scored by premium, timing and the platform's way of settling.
When you confirm one, it records the purchase on that transaction and, for an
on-chain purchase, sets the seller as its sender. The purchase then counts for
tax. Nothing is matched without you. Bisq 1 trades can also be imported from
Bisq's own trade history. See
[Outside payments](user-guide.md#outside-payments).

## I sent coins through Monero and back. What happens to their history?

Link the payments out and in under **Round trips**. By default the returning
coins carry the sources and class of what you sent, marked "via Monero"; you
can also give them nothing, so they are asked about like any other incoming
payment. You can record the round trip as a sale and a purchase at market
price for tax. See [Accounts and swaps](user-guide.md#accounts-and-swaps).

## Is Map Your Sats proof of where my coins came from?

It is a structured record, not proof. The chain data comes from your node, but
who sent each payment and its class are your statements, and suggestions such
as Possible own wallets are hypotheses. What it gives you is a consistent,
checkable picture with every assumption visible, which is a good basis for
explaining the source of funds to a bank or an advisor.
