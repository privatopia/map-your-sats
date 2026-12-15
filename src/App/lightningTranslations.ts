/** German copy of the Lightning history import, the black box ledger and its hints. */
export const lightningTranslations: Record<string, string> = {
  // Entry kinds
  Receipt: 'Zahlungseingang',
  'Channel open': 'Kanaleröffnung',
  'Channel close': 'Kanalschließung',

  // Import dialog
  'Import Lightning history': 'Lightning-Verlauf importieren',
  'Phoenix CSV export, LND lncli JSON (listpayments, listinvoices, listchannels or closedchannels) or Core Lightning bookkeeper CSV (bkpr-dumpincomecsv, harmony or koinly).':
    'Phoenix-CSV-Export, LND-lncli-JSON (listpayments, listinvoices, listchannels oder closedchannels) oder Core-Lightning-Bookkeeper-CSV (bkpr-dumpincomecsv, harmony oder koinly).',
  'Phoenix (CSV export)': 'Phoenix (CSV-Export)',
  'LND (lncli JSON)': 'LND (lncli-JSON)',
  'Core Lightning (bookkeeper income CSV)': 'Core Lightning (Bookkeeper-Einnahmen-CSV)',
  Format: 'Format',
  'Choose file': 'Datei auswählen',
  'Format not recognised. Choose the format the file was exported in.':
    'Format nicht erkannt. Wähle das Format, in dem die Datei exportiert wurde.',
  'The Core Lightning income CSV has no channel opens or closes, so this history leaves out what funded the channels and what closing them returned.':
    'Die Core-Lightning-Einnahmen-CSV enthält keine Kanaleröffnungen und -schließungen. Dieser Verlauf lässt deshalb aus, womit die Kanäle finanziert wurden und was ihre Schließung zurückgegeben hat.',
  'The file exceeds 25 MB.': 'Die Datei ist größer als 25 MB.',
  '1 new entry': '1 neuer Eintrag',
  '{count} new entries': '{count} neue Einträge',
  '1 already imported': '1 bereits importiert',
  '1 row not read': '1 Zeile nicht gelesen',
  '1 row skipped': '1 Zeile übersprungen',
  '1 transaction could not be dated.': '1 Transaktion konnte nicht datiert werden.',
  '{count} already imported': '{count} bereits importiert',
  '{count} rows not read': '{count} Zeilen nicht gelesen',
  '{count} rows skipped': '{count} Zeilen übersprungen',
  Period: 'Zeitraum',
  'Balance change': 'Saldoänderung',
  'A channel entry needs the date of its on-chain transaction, which is not loaded.':
    'Ein Kanaleintrag braucht das Datum seiner On-Chain-Transaktion, die nicht geladen ist.',
  '{count} channel entries need the date of their on-chain transactions, which are not loaded.':
    '{count} Kanaleinträge brauchen das Datum ihrer On-Chain-Transaktionen, die nicht geladen sind.',
  'Look up dates': 'Daten abrufen',
  'Looking up dates…': 'Daten werden abgerufen …',
  '{count} transactions could not be dated.': '{count} Transaktionen konnten nicht datiert werden.',
  'Rows not read': 'Nicht gelesene Zeilen',
  'Rows skipped': 'Übersprungene Zeilen',
  'Row {row}': 'Zeile {row}',
  File: 'Datei',
  '{count} more not shown.': '{count} weitere nicht angezeigt.',
  'Import {count}': '{count} importieren',
  'Every entry of this file is already imported.':
    'Alle Einträge dieser Datei sind bereits importiert.',
  'Added 1 Lightning entry to {name}.': '1 Lightning-Eintrag zu {name} hinzugefügt.',
  'Added {count} Lightning entries to {name}.': '{count} Lightning-Einträge zu {name} hinzugefügt.',

  // Rows the importers could not read or skipped
  'A deposit must be received': 'Eine Einzahlung muss eingehen',
  'A fee must be paid': 'Eine Gebühr muss bezahlt werden',
  'A fee must be paid, not received': 'Eine Gebühr muss bezahlt, nicht erhalten werden',
  'A payment in must not be negative': 'Ein Zahlungseingang darf nicht negativ sein',
  'A payment out must have a negative amount': 'Eine Zahlung muss einen negativen Betrag haben',
  'A withdrawal must be sent': 'Eine Auszahlung muss ausgehen',
  'Amount not recognised': 'Betrag nicht erkannt',
  'Bookkeeper event not supported': 'Bookkeeper-Ereignis wird nicht unterstützt',
  'Channel point not recognised': 'Channel Point nicht erkannt',
  'Closing transaction not recognised': 'Schließungstransaktion nicht erkannt',
  'Date not recognised': 'Datum nicht erkannt',
  'Earlier invoices may be missing: export again with lncli listinvoices --max_invoices set above the number of invoices':
    'Frühere Rechnungen fehlen möglicherweise: Exportiere erneut mit lncli listinvoices und einem --max_invoices über der Zahl der Rechnungen',
  'Earlier payments may be missing: export again with lncli listpayments without --max_payments or with a value above the number of payments':
    'Frühere Zahlungen fehlen möglicherweise: Exportiere erneut mit lncli listpayments ohne --max_payments oder mit einem Wert über der Zahl der Zahlungen',
  'Date not recognised or without time zone': 'Datum nicht erkannt oder ohne Zeitzone',
  'Fee not recognised': 'Gebühr nicht erkannt',
  'Invoice not paid': 'Rechnung nicht bezahlt',
  'Load the channel transaction first to date this entry':
    'Lade zuerst die Kanaltransaktion, um diesen Eintrag zu datieren',
  'No amount': 'Kein Betrag',
  'No funds of this node were in the channel': 'Im Kanal lagen keine Mittel dieses Knotens',
  'No payment ID': 'Keine Zahlungs-ID',
  'Not a Core Lightning income CSV in the harmony or koinly layout':
    'Keine Core-Lightning-Einnahmen-CSV im harmony- oder koinly-Layout',
  'Not a Phoenix CSV export': 'Kein Phoenix-CSV-Export',
  'Not bitcoin on mainnet or testnet': 'Kein Bitcoin auf Mainnet oder Testnet',
  'Not the output of lncli listpayments, listinvoices, listchannels or closedchannels':
    'Keine Ausgabe von lncli listpayments, listinvoices, listchannels oder closedchannels',
  "This layout does not say whether the row is the node's wallet or a channel; export the harmony layout":
    'Dieses Layout sagt nicht, ob die Zeile zur Wallet des Knotens oder zu einem Kanal gehört; exportiere das harmony-Layout',
  'Opened by the other side without funds of this node':
    'Von der Gegenseite ohne Mittel dieses Knotens eröffnet',
  'Payment did not succeed': 'Zahlung nicht erfolgreich',
  'Payment hash not recognised': 'Payment-Hash nicht erkannt',
  'Phoenix never writes a negative fee': 'Phoenix schreibt nie eine negative Gebühr',
  'Phoenix payment type not supported': 'Phoenix-Zahlungsart wird nicht unterstützt',
  'Repeats an earlier row of this file': 'Wiederholt eine frühere Zeile dieser Datei',
  'Routing income must be received': 'Routing-Einnahmen müssen eingehen',
  'Row not recognised': 'Zeile nicht erkannt',
  'The amount must equal the fees for this payment type':
    'Bei dieser Zahlungsart muss der Betrag den Gebühren entsprechen',
  "The node's on-chain wallet: add it as a Bitcoin wallet, not to the Lightning ledger":
    'Die On-Chain-Wallet des Knotens: Füge sie als Bitcoin-Wallet hinzu, nicht zum Lightning-Verlauf',
  'The channel was never opened or was abandoned':
    'Der Kanal wurde nie eröffnet oder wurde aufgegeben',
  'The fees exceed the amount that left the wallet':
    'Die Gebühren übersteigen den Betrag, der die Wallet verlassen hat',
  'The file has more entries than a workspace can hold':
    'Die Datei hat mehr Einträge, als ein Arbeitsbereich aufnehmen kann',
  'The file is from another network than this workspace':
    'Die Datei stammt aus einem anderen Netzwerk als dieser Arbeitsbereich',
  'The file is not valid JSON': 'Die Datei ist kein gültiges JSON',
  'The file is too large': 'Die Datei ist zu groß',
  'The file has more than 500,000 rows': 'Die Datei hat mehr als 500.000 Zeilen',
  'Who opened this channel is not stated': 'Wer diesen Kanal eröffnet hat, ist nicht angegeben',
  'Transaction ID not recognised': 'Transaktions-ID nicht erkannt',

  // Edits the ledger refuses
  'That account is no longer part of this workspace.':
    'Dieses Konto gehört nicht mehr zu diesem Arbeitsbereich.',
  'The import contains a Lightning entry that is not valid.':
    'Der Import enthält einen ungültigen Lightning-Eintrag.',
  'A workspace keeps at most 100 Lightning ledgers.':
    'Ein Arbeitsbereich enthält höchstens 100 Lightning-Verläufe.',
  'A workspace keeps at most 50,000 Lightning entries.':
    'Ein Arbeitsbereich enthält höchstens 50.000 Lightning-Einträge.',

  // Black box card and ledger
  'Lightning history ({count})': 'Lightning-Verlauf ({count})',
  'Lightning history of {name}': 'Lightning-Verlauf von {name}',
  'Lightning history of {name} removed.': 'Lightning-Verlauf von {name} entfernt.',
  'Remove Lightning history': 'Lightning-Verlauf entfernen',
  'Import the wallet’s payment history to see what happened inside it.':
    'Importiere den Zahlungsverlauf der Wallet, um zu sehen, was darin passiert ist.',
  Entries: 'Einträge',
  Inspect: 'Prüfen',
  'Inspect {label}': '{label} prüfen',
  'The balance recorded on {date} differs from the Lightning history by':
    'Der am {date} erfasste Saldo weicht vom Lightning-Verlauf ab um',
  'Differs from the Lightning history by': 'Weicht vom Lightning-Verlauf ab um',
  'Matches the Lightning history': 'Stimmt mit dem Lightning-Verlauf überein',
  'On-chain transactions in the Lightning history': 'On-Chain-Transaktionen im Lightning-Verlauf',
  'Add as deposit': 'Als Einzahlung hinzufügen',
  'Add as withdrawal': 'Als Auszahlung hinzufügen',
  'Add {label} as a deposit into {name}': '{label} als Einzahlung in {name} hinzufügen',
  'Add {label} as a withdrawal from {name}': '{label} als Auszahlung aus {name} hinzufügen',
  'Deposit into {name} added.': 'Einzahlung in {name} hinzugefügt.',
  'Withdrawal from {name} added.': 'Auszahlung aus {name} hinzugefügt.',
  'of channel-opening change stays in this account.':
    'Wechselgeld aus Kanaleröffnungen bleibt in diesem Konto.',
  "Add your node's on-chain wallet as a Bitcoin wallet to track this change separately.":
    'Füge die On-Chain-Wallet deines Nodes als Bitcoin-Wallet hinzu, um dieses Wechselgeld getrennt zu verfolgen.',
  'Nothing was added: none of your wallets took part in it.':
    'Nichts hinzugefügt: Keine deiner Wallets war daran beteiligt.',
  'This transaction also pays others. Inspect it and choose the outputs that went into the account.':
    'Diese Transaktion zahlt auch an andere. Öffne sie und wähle die Outputs, die in das Konto gingen.',
  'Payments between your own accounts': 'Zahlungen zwischen deinen eigenen Konten',
  'Paid to': 'Bezahlt an',
  'Received from': 'Erhalten von',

  // Flow account panel
  '{count} Lightning payments': '{count} Lightning-Zahlungen',
  '{count} Lightning receipts': '{count} Lightning-Zahlungseingänge',
  '{count} Lightning entries': '{count} Lightning-Einträge',
  'Show earlier ({count})': 'Frühere anzeigen ({count})',

  // Buys & sells
  '1 Lightning payment to others, {from} to {until}:':
    '1 Lightning-Zahlung an andere, {from} bis {until}:',
  '{count} Lightning payments to others, {from} to {until}:':
    '{count} Lightning-Zahlungen an andere, {from} bis {until}:',
  'They are not counted in the tax calculation: only sales imported from a CSV file count there, and a sale added by hand shows in the overview only. Import any payment that was a sale from a CSV file.':
    'Sie fließen nicht in die Steuerberechnung ein: Dort zählen nur aus einer CSV-Datei importierte Verkäufe, ein von Hand erfasster Verkauf erscheint nur in der Übersicht. Importiere jede Zahlung, die ein Verkauf war, aus einer CSV-Datei.',
  'Import sales from CSV': 'Verkäufe aus CSV importieren',
};
