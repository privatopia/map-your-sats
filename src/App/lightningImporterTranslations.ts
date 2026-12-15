/** German copy of the Blink, Zeus, Alby Hub and Bull Bitcoin wallet importers. */
export const lightningImporterTranslations: Record<string, string> = {
  // Import dialog
  'Also the CSV exports of Blink, Zeus, Alby Hub and the Bull Bitcoin wallet.':
    'Außerdem die CSV-Exporte von Blink, Zeus, Alby Hub und der Bull-Bitcoin-Wallet.',
  'Some times in this file have no time zone. Choose the time zone of the device that exported it.':
    'Einige Zeitangaben dieser Datei haben keine Zeitzone. Wähle die Zeitzone des Geräts, das sie exportiert hat.',
  'Choose…': 'Auswählen …',
  'Blink (CSV export)': 'Blink (CSV-Export)',
  'Zeus (CSV export)': 'Zeus (CSV-Export)',
  'Alby Hub (CSV export)': 'Alby Hub (CSV-Export)',
  'Bull Bitcoin wallet (CSV export)': 'Bull-Bitcoin-Wallet (CSV-Export)',
  'Dollar-wallet (Stablesats) rows are stated in US cents. They change no bitcoin balance and are imported without an amount, with their payment hash.':
    'Zeilen der Dollar-Wallet (Stablesats) sind in US-Cent angegeben. Sie ändern keinen Bitcoin-Saldo und werden ohne Betrag, mit ihrem Payment-Hash importiert.',
  'Zeus exports invoices, payments and on-chain transactions as three files: import the invoices and the payments file. The invoices file does not say whether an invoice was paid, so turn off unpaid invoices in the activity filter before exporting. Payment fees are not in the export.':
    'Zeus exportiert Rechnungen, Zahlungen und On-Chain-Transaktionen als drei Dateien: Importiere die Rechnungs- und die Zahlungsdatei. Die Rechnungsdatei sagt nicht, ob eine Rechnung bezahlt wurde; blende deshalb vor dem Export unbezahlte Rechnungen im Aktivitätsfilter aus. Zahlungsgebühren sind nicht im Export enthalten.',
  'Only the Lightning payments, made through swaps, are imported. Add the wallet itself as a Bitcoin and a Liquid wallet for its other transactions. Received Lightning payments have no payment hash in this export.':
    'Nur die Lightning-Zahlungen, die über Swaps laufen, werden importiert. Füge die Wallet selbst als Bitcoin- und Liquid-Wallet hinzu, um ihre übrigen Transaktionen zu sehen. Empfangene Lightning-Zahlungen haben in diesem Export keinen Payment-Hash.',

  // Rows the importers could not read or skipped
  'The time has no time zone: choose the time zone of the device that exported the file':
    'Die Zeitangabe hat keine Zeitzone: Wähle die Zeitzone des Geräts, das die Datei exportiert hat',
  'Not a Blink CSV export': 'Kein Blink-CSV-Export',
  'Not a Zeus CSV export': 'Kein Zeus-CSV-Export',
  'Not an Alby Hub CSV export': 'Kein Alby-Hub-CSV-Export',
  'Not a Bull Bitcoin wallet CSV export': 'Kein CSV-Export der Bull-Bitcoin-Wallet',
  'Not settled yet': 'Noch nicht abgeschlossen',
  'Blink transaction type not supported': 'Blink-Transaktionsart wird nicht unterstützt',
  'Alby Hub transaction type not supported': 'Alby-Hub-Transaktionsart wird nicht unterstützt',
  'Bull Bitcoin transaction type not supported':
    'Bull-Bitcoin-Transaktionsart wird nicht unterstützt',
  'Currency not supported': 'Währung wird nicht unterstützt',
  'The direction does not match the transaction type':
    'Die Richtung passt nicht zur Transaktionsart',
  'Fee refund: counted in the fee of its payment':
    'Gebührenerstattung: in der Gebühr ihrer Zahlung verrechnet',
  'Cashu (ecash) row without payment hash: not part of the Lightning node':
    'Cashu-Zeile (Ecash) ohne Payment-Hash: gehört nicht zum Lightning-Knoten',
  'Preimage not recognised': 'Preimage nicht erkannt',
  "The wallet's own on-chain or Liquid transaction: add the wallet, not to the Lightning ledger":
    'Eigene On-Chain- oder Liquid-Transaktion der Wallet: Füge die Wallet hinzu, nicht zum Lightning-Verlauf',
};
