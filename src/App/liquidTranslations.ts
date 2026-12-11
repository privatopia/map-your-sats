/** German copy of the Liquid wallet, Flow, Provenance and Buys & sells surfaces. */
export const liquidTranslations: Record<string, string> = {
  // Adding a Liquid wallet
  'Add wallets': 'Wallets hinzufügen',
  'Wallets to add': 'Hinzuzufügende Wallets',
  'One wallet': 'Eine Wallet',
  'Several wallets': 'Mehrere Wallets',
  'Add Liquid wallet': 'Liquid-Wallet hinzufügen',
  'Wallet name': 'Name der Wallet',
  'Enter a wallet name.': 'Gib einen Namen für die Wallet ein.',
  'CT descriptor': 'CT-Deskriptor',
  'Loading Liquid support…': 'Liquid-Unterstützung wird geladen…',
  'Liquid support is not installed in this version yet, so Liquid wallets cannot be added.':
    'Liquid-Unterstützung ist in dieser Version noch nicht installiert. Liquid-Wallets lassen sich deshalb nicht hinzufügen.',
  'Liquid support is not installed yet.': 'Liquid-Unterstützung ist noch nicht installiert.',
  'Liquid support could not be loaded. Reload the page to try again.':
    'Die Liquid-Unterstützung konnte nicht geladen werden. Lade die Seite neu, um es noch einmal zu versuchen.',
  'The descriptor holds the wallet’s blinding key, which reveals amounts but cannot spend. It stays in this browser and in the encrypted workspace, and is never sent to the server or written to an export. Recognised spending keys are refused.':
    'Der Deskriptor enthält den Blinding Key der Wallet. Er macht Beträge sichtbar, kann aber nichts ausgeben. Er bleibt in diesem Browser und im verschlüsselten Workspace und wird nie an den Server geschickt oder in einen Export geschrieben. Erkannte Ausgabeschlüssel werden abgelehnt.',
  'This server has no Liquid network for this workspace. The wallet is scanned once one is set up.':
    'Dieser Server bietet kein Liquid-Netzwerk für diesen Workspace. Die Wallet wird gescannt, sobald eines eingerichtet ist.',
  'The server’s Liquid network could not be checked. The wallet is scanned later.':
    'Das Liquid-Netzwerk des Servers konnte nicht geprüft werden. Die Wallet wird später gescannt.',
  'The Liquid wallet could not be added.': 'Die Liquid-Wallet konnte nicht hinzugefügt werden.',
  // Messages of the descriptor check
  'Expected a Liquid CT descriptor.': 'Erwartet wird ein Liquid-CT-Deskriptor.',
  'Only a SLIP-77 master blinding key or an extended private view key is supported as the blinding key.':
    'Als Blinding Key werden nur ein SLIP-77 Master Blinding Key oder ein erweiterter privater View Key unterstützt.',
  'Only single-signature elwpkh and elsh(wpkh) descriptors are supported.':
    'Unterstützt werden nur Single-Sig-Deskriptoren vom Typ elwpkh und elsh(wpkh).',
  'The descriptor must cover receive and change addresses (<0;1>/*).':
    'Der Deskriptor muss Empfangs- und Wechselgeldadressen abdecken (<0;1>/*).',
  'The descriptor contains a private spending key. Use the watch-only descriptor.':
    'Der Deskriptor enthält einen privaten Ausgabeschlüssel. Verwende den Watch-only-Deskriptor.',
  'The descriptor belongs to a different Liquid network.':
    'Der Deskriptor gehört zu einem anderen Liquid-Netzwerk.',
  'The descriptor contains an invalid extended public key.':
    'Der Deskriptor enthält einen ungültigen erweiterten öffentlichen Schlüssel.',
  'The Liquid wallet was not added: the text contains an extended private key. Import the watch-only CT descriptor instead.':
    'Die Liquid-Wallet wurde nicht hinzugefügt: Der Text enthält einen erweiterten privaten Schlüssel. Importiere stattdessen den Watch-only-CT-Deskriptor.',
  'The Liquid wallet was not added: the text contains a private key. Import the watch-only CT descriptor instead.':
    'Die Liquid-Wallet wurde nicht hinzugefügt: Der Text enthält einen privaten Schlüssel. Importiere stattdessen den Watch-only-CT-Deskriptor.',
  'The Liquid wallet was not added: the text contains a recovery phrase. Import the watch-only CT descriptor instead.':
    'Die Liquid-Wallet wurde nicht hinzugefügt: Der Text enthält eine Wiederherstellungsphrase. Importiere stattdessen den Watch-only-CT-Deskriptor.',
  'The Liquid wallet was not added: the text contains a bare key. Only the blinding key of a CT descriptor, as slip77(...) or an extended private view key, is accepted.':
    'Die Liquid-Wallet wurde nicht hinzugefügt: Der Text enthält einen einzelnen Schlüssel. Akzeptiert wird nur der Blinding Key eines CT-Deskriptors, als slip77(...) oder als erweiterter privater View Key.',
  'The Liquid wallet was not added: the text is too long for a CT descriptor.':
    'Die Liquid-Wallet wurde nicht hinzugefügt: Der Text ist zu lang für einen CT-Deskriptor.',
  'This Liquid wallet is already in the workspace.':
    'Diese Liquid-Wallet ist bereits im Workspace.',
  'A workspace holds at most 20 Liquid wallets.':
    'Ein Workspace enthält höchstens 20 Liquid-Wallets.',

  // Liquid wallets in Wallet
  'Liquid wallets': 'Liquid-Wallets',
  'Liquid wallet {number}': 'Liquid-Wallet {number}',
  'Liquid support is not installed in this version yet, so Liquid wallets are not scanned and their balances are unknown.':
    'Liquid-Unterstützung ist in dieser Version noch nicht installiert. Liquid-Wallets werden deshalb nicht gescannt, ihre Salden sind unbekannt.',
  'Liquid support could not be loaded, so Liquid wallets are not scanned. Reload the page to try again.':
    'Die Liquid-Unterstützung konnte nicht geladen werden, Liquid-Wallets werden deshalb nicht gescannt. Lade die Seite neu, um es noch einmal zu versuchen.',
  'This server has no Liquid network for this workspace, so Liquid wallets are not scanned.':
    'Dieser Server bietet kein Liquid-Netzwerk für diesen Workspace, Liquid-Wallets werden deshalb nicht gescannt.',
  'The server’s Liquid network could not be checked, so Liquid wallets are not scanned.':
    'Das Liquid-Netzwerk des Servers konnte nicht geprüft werden, Liquid-Wallets werden deshalb nicht gescannt.',
  'Scanning: {addresses} addresses checked, {count} transactions':
    'Scan läuft: {addresses} Adressen geprüft, {count} Transaktionen',
  'Scan failed: {message}': 'Scan fehlgeschlagen: {message}',
  'The Liquid wallet scan failed.': 'Der Scan der Liquid-Wallet ist fehlgeschlagen.',
  'The saved addresses of this wallet do not match its descriptor.':
    'Die gespeicherten Adressen dieser Wallet passen nicht zu ihrem Deskriptor.',
  'Not scanned': 'Nicht gescannt',
  'Stop scanning': 'Scan abbrechen',
  'Stop scanning {name}': 'Scan von {name} abbrechen',
  'Balance incomplete': 'Saldo unvollständig',
  'Refresh {name}': '{name} aktualisieren',
  'Stop watching': 'Nicht mehr beobachten',
  'Stop watching {name}': '{name} nicht mehr beobachten',
  'Balances of {name}': 'Salden von {name}',
  Asset: 'Asset',
  'Other asset': 'Anderes Asset',
  'No coins': 'Keine Coins',
  '{count} output could not be unblinded': '{count} Output konnte nicht entschlüsselt werden',
  '{count} outputs could not be unblinded': '{count} Outputs konnten nicht entschlüsselt werden',
  '{count} transaction not loaded': '{count} Transaktion nicht geladen',
  '{count} transactions not loaded': '{count} Transaktionen nicht geladen',

  // Flow
  'Liquid wallet {name}': 'Liquid-Wallet {name}',
  'Close Liquid wallet details': 'Details der Liquid-Wallet schließen',
  'Amount unknown': 'Betrag unbekannt',
  'of another asset': 'eines anderen Assets',
  'Show linked Bitcoin transaction {txid} in Flow':
    'Verknüpfte Bitcoin-Transaktion {txid} im Flow zeigen',
  'Nothing moved in this wallet yet.': 'In dieser Wallet hat sich noch nichts bewegt.',
  'Open in Wallet': 'In Wallet öffnen',

  // Provenance: links and peg-ins
  'Amount hidden': 'Betrag verborgen',
  Exact: 'Exakt',
  Liquid: 'Liquid',
  'The peg-in claims this output on chain.': 'Der Peg-in beansprucht diesen Output on-chain.',
  'Choose outflows on one chain: Bitcoin or Liquid.':
    'Wähle Abflüsse auf einer Chain: Bitcoin oder Liquid.',
  'Peg-ins to link ({count})': 'Zu verknüpfende Peg-ins ({count})',
  'Each of these Liquid peg-ins claims a payment from your Bitcoin wallets on chain.':
    'Jeder dieser Liquid-Peg-ins beansprucht on-chain eine Zahlung aus deinen Bitcoin-Wallets.',
  'Link all ({count})': 'Alle verknüpfen ({count})',
  'Link {label}': '{label} verknüpfen',
  'peg-in {txid}': 'Peg-in {txid}',
  'claims {outputs}': 'beansprucht {outputs}',
  'Could not link the peg-ins.': 'Die Peg-ins konnten nicht verknüpft werden.',
  'Linked. The peg-in now inherits the provenance of the Bitcoin it claims.':
    'Verknüpft. Der Peg-in erbt jetzt die Herkunft der Bitcoin, die er beansprucht.',
  'Linked {count} peg-ins. Each inherits the provenance of the Bitcoin it claims.':
    '{count} Peg-ins verknüpft. Jeder erbt die Herkunft der Bitcoin, die er beansprucht.',

  // Buys & sells: swap sales
  'Liquid swaps to record as sales ({count})': 'Liquid-Swaps, als Verkauf zu erfassen ({count})',
  'Record all as sales ({count})': 'Alle als Verkauf erfassen ({count})',
  'Swapping L-BTC into a stablecoin is a sale of bitcoin at market value. Nothing is recorded until you confirm.':
    'Ein Swap von L-BTC in einen Stablecoin ist ein Verkauf von Bitcoin zum Marktwert. Erfasst wird erst, wenn du bestätigst.',
  'received {amount}': 'erhalten {amount}',
  'paid {amount}': 'bezahlt {amount}',
  '{amount} at market price': '{amount} zum Marktpreis',
  'Record sale': 'Verkauf erfassen',
  'Record the swap of {date} as a sale': 'Swap vom {date} als Verkauf erfassen',
  'Could not record the sale.': 'Der Verkauf konnte nicht erfasst werden.',
  'Recorded the swap as a sale. Its EUR value is the market price until you enter another.':
    'Swap als Verkauf erfasst. Sein Euro-Wert ist der Marktpreis, bis du einen anderen einträgst.',
  'Recorded {count} swaps as sales. Their EUR value is the market price until you enter another.':
    '{count} Swaps als Verkauf erfasst. Ihr Euro-Wert ist der Marktpreis, bis du einen anderen einträgst.',
  'This Liquid transaction is not a swap of L-BTC into a stablecoin.':
    'Diese Liquid-Transaktion ist kein Swap von L-BTC in einen Stablecoin.',
  'This swap is already recorded as a sale.': 'Dieser Swap ist bereits als Verkauf erfasst.',
  'Liquid swaps to record as purchases ({count})': 'Liquid-Swaps, als Kauf zu erfassen ({count})',
  'Record all as purchases ({count})': 'Alle als Kauf erfassen ({count})',
  'Swapping a stablecoin into L-BTC is a purchase of bitcoin at market value on the swap day. Nothing is recorded until you confirm.':
    'Ein Swap von einem Stablecoin in L-BTC ist ein Kauf von Bitcoin zum Marktwert am Tag des Swaps. Erfasst wird erst, wenn du bestätigst.',
  'Record purchase': 'Kauf erfassen',
  'Record the swap of {date} as a purchase': 'Swap vom {date} als Kauf erfassen',
  'Could not record the purchase.': 'Der Kauf konnte nicht erfasst werden.',
  'Recorded the swap as a purchase. Its EUR value is the market price until you enter another.':
    'Swap als Kauf erfasst. Sein Euro-Wert ist der Marktpreis, bis du einen anderen einträgst.',
  'Recorded {count} swaps as purchases. Their EUR value is the market price until you enter another.':
    '{count} Swaps als Kauf erfasst. Ihr Euro-Wert ist der Marktpreis, bis du einen anderen einträgst.',
  'This Liquid transaction is not a swap of a stablecoin into L-BTC.':
    'Diese Liquid-Transaktion ist kein Swap von einem Stablecoin in L-BTC.',
  'This swap is already recorded as a purchase.': 'Dieser Swap ist bereits als Kauf erfasst.',
  'Recorded Liquid swaps found again ({count})': 'Wiedergefundene erfasste Liquid-Swaps ({count})',
  'These swaps were recorded, left the workspace and are back. Linking keeps what you entered for each trade.':
    'Diese Swaps waren erfasst, sind aus dem Workspace verschwunden und wieder da. Beim Verknüpfen bleibt erhalten, was du für jede Buchung eingetragen hast.',
  'Link the swap of {date} to its trade again':
    'Swap vom {date} wieder mit seiner Buchung verknüpfen',
  'Link again': 'Wieder verknüpfen',
  'Could not link the swap.': 'Der Swap konnte nicht verknüpft werden.',
  'Linked the swap to its trade again. What you entered for the trade is kept.':
    'Swap wieder mit seiner Buchung verknüpft. Was du für die Buchung eingetragen hast, bleibt erhalten.',
  'Swaps of {wallets} are suggested once their scan is complete.':
    'Swaps von {wallets} werden vorgeschlagen, sobald ihr Scan vollständig ist.',
  'A Liquid swap records no EUR value, so these sales have none yet.':
    'Ein Liquid-Swap enthält keinen Euro-Wert, deshalb haben diese Verkäufe noch keinen.',
  'These bookings have no EUR value yet: Liquid swaps record none, and the others came without one.':
    'Diese Buchungen haben noch keinen Euro-Wert: Liquid-Swaps enthalten keinen, und die übrigen kamen ohne.',
  'Liquid swap, received {amount}': 'Liquid-Swap, erhalten {amount}',
  'Liquid swap, paid {amount}': 'Liquid-Swap, bezahlt {amount}',
  'A Liquid swap records no EUR value, so these bookings have none yet.':
    'Ein Liquid-Swap enthält keinen Euro-Wert, deshalb haben diese Buchungen noch keinen.',
  'Add a Bitcoin watch-only wallet to review its coins and their direct transaction relationships.':
    'Füge eine Bitcoin-Wallet zum Beobachten hinzu, um ihre Coins und deren direkte Transaktionsbeziehungen zu prüfen.',
  'Add a Bitcoin watch-only wallet in Wallet and refresh it to see its BTC balance here.':
    'Füge unter Wallet eine Bitcoin-Wallet zum Beobachten hinzu und aktualisiere sie, um hier ihr BTC-Guthaben zu sehen.',
  'One Liquid swap without a recorded EUR amount counts at the market price of its time in these totals, as in the profit or loss.':
    'Ein Liquid-Swap ohne erfassten EUR-Betrag zählt in diesen Summen zum Marktpreis seines Zeitpunkts, wie im Gewinn oder Verlust.',
  '{count} Liquid swaps without a recorded EUR amount count at the market price of their time in these totals, as in the profit or loss.':
    '{count} Liquid-Swaps ohne erfassten EUR-Betrag zählen in diesen Summen zum Marktpreis ihres Zeitpunkts, wie im Gewinn oder Verlust.',
};
