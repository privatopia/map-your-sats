/** German copy of Outside payments: the list, the payment form, the bank import and the match
 * candidates in Provenance, and the messages of the bank readers and payment edits. */
export const outsidePaymentsTranslations: Record<string, string> = {
  'This Lightning entry is a transfer between your accounts. The match does not count for tax.':
    'Dieser Lightning-Eintrag ist ein Transfer zwischen deinen Konten. Die Zuordnung zählt steuerlich nicht.',
  'The linked payment no longer matches. It does not count for tax.':
    'Die verknüpfte Zahlung passt nicht mehr. Sie zählt steuerlich nicht.',
  // Section
  'Fiat you paid or received for bitcoin outside an exchange, matched with the bitcoin that arrived or left.':
    'Fiatgeld, das du außerhalb einer Börse für Bitcoin gezahlt oder erhalten hast, abgeglichen mit den Bitcoin, die ankamen oder abgingen.',
  'Outside payments ({count})': 'Externe Zahlungen ({count})',
  'Bank transfers and other fiat payments for bitcoin bought or sold outside an exchange, such as on Bisq, RoboSats or Peach. Each is matched with the bitcoin that arrived or left, using only the price history in this workspace.':
    'Banküberweisungen und andere Fiat-Zahlungen für Bitcoin, die du außerhalb einer Börse gekauft oder verkauft hast, etwa über Bisq, RoboSats oder Peach. Jede wird mit den Bitcoin abgeglichen, die ankamen oder abgingen, nur anhand des Preisverlaufs in diesem Arbeitsbereich.',
  'No outside payments yet. Add one, paste rows or import a bank file.':
    'Noch keine externen Zahlungen. Füge eine hinzu, füge Zeilen ein oder importiere eine Bankdatei.',
  'Add payment': 'Zahlung hinzufügen',
  'Paste rows': 'Zeilen einfügen',
  'Import bank file': 'Bankdatei importieren',
  Open: 'Offen',
  Matched: 'Abgeglichen',
  Dismissed: 'Verworfen',
  'No price': 'Kein Preis',
  'No candidate': 'Kein Kandidat',
  '1 candidate': '1 Kandidat',
  '{count} candidates': '{count} Kandidaten',
  'Paid {amount} on {date}': '{amount} gezahlt am {date}',
  'Received {amount} on {date}': '{amount} erhalten am {date}',
  Platform: 'Plattform',
  'Not a bitcoin trade': 'Kein Bitcoin-Handel',
  'Open again': 'Wieder öffnen',
  'Opened again.': 'Wieder geöffnet.',
  'Payment added.': 'Zahlung hinzugefügt.',
  'Payment changed.': 'Zahlung geändert.',
  'Payment removed.': 'Zahlung entfernt.',
  'Dismissed. The payment stays in the list but is not matched.':
    'Verworfen. Die Zahlung bleibt in der Liste, wird aber nicht abgeglichen.',
  'Dismissed: not a bitcoin trade, so it is not matched.':
    'Verworfen: kein Bitcoin-Handel, daher wird sie nicht abgeglichen.',
  '{added} payments saved.': '{added} Zahlungen gespeichert.',
  '1 payment saved.': '1 Zahlung gespeichert.',
  '{added} payments saved, {saved} were already saved.':
    '{added} Zahlungen gespeichert, {saved} waren schon gespeichert.',
  'The change could not be saved.': 'Die Änderung konnte nicht gespeichert werden.',
  // Trades workbench
  'Bought or sold bitcoin by bank transfer outside an exchange?':
    'Bitcoin per Banküberweisung außerhalb einer Börse gekauft oder verkauft?',
  'Open Outside payments': 'Externe Zahlungen öffnen',
  // Matched payment
  'Matched with transaction {txid}. It counts for tax as a purchase at this amount.':
    'Abgeglichen mit Transaktion {txid}. Steuerlich zählt sie als Kauf zu diesem Betrag.',
  'Matched with transaction {txid}. It counts for tax as a sale at this amount.':
    'Abgeglichen mit Transaktion {txid}. Steuerlich zählt sie als Verkauf zu diesem Betrag.',
  'Matched with Liquid transaction {txid}.': 'Abgeglichen mit Liquid-Transaktion {txid}.',
  'Matched with a Lightning entry of {account}.':
    'Abgeglichen mit einem Lightning-Eintrag von {account}.',
  'Matched.': 'Abgeglichen.',
  'Show transaction': 'Transaktion zeigen',
  'Undo match': 'Abgleich aufheben',
  'Match undone. The trade was removed.': 'Abgleich aufgehoben. Der Handel wurde entfernt.',
  'Match undone. The trade was removed and {name} is no longer the sender.':
    'Abgleich aufgehoben. Der Handel wurde entfernt und {name} ist nicht mehr Absender.',
  'Could not undo the match.': 'Der Abgleich konnte nicht aufgehoben werden.',
  // Candidates
  'Bitcoin that may have arrived for this payment':
    'Bitcoin, die für diese Zahlung angekommen sein könnten',
  'Bitcoin that may have left for this payment':
    'Bitcoin, die für diese Zahlung abgegangen sein könnten',
  'No candidate fits: nothing arrived or left in the platform’s time window at a plausible price.':
    'Kein Kandidat passt: Im Zeitfenster der Plattform kam zu einem plausiblen Preis nichts an oder ging nichts ab.',
  '{count} weaker candidates not shown.': '{count} schwächere Kandidaten nicht angezeigt.',
  'Offer {count} rejected again': '{count} abgelehnte wieder anbieten',
  'Rejected candidates are offered again.': 'Abgelehnte Kandidaten werden wieder angeboten.',
  'Until it is matched with a transaction, this payment is a record only and does not count for tax.':
    'Bis sie mit einer Transaktion abgeglichen ist, ist diese Zahlung nur ein Eintrag und zählt steuerlich nicht.',
  'The date or amount of this payment cannot be read.':
    'Datum oder Betrag dieser Zahlung lassen sich nicht lesen.',
  'The {currency} price history in this workspace has no price for this date. Load or import a newer price file under Buys & sells, then the candidates are scored.':
    'Der {currency}-Preisverlauf in diesem Arbeitsbereich hat keinen Preis für dieses Datum. Lade oder importiere unter Käufe & Verkäufe eine neuere Preisdatei, dann werden die Kandidaten bewertet.',
  'This workspace has no {currency} price history, so candidates cannot be scored. Load or import a price file under Buys & sells. Prices are never fetched for a single date.':
    'Dieser Arbeitsbereich hat keinen {currency}-Preisverlauf, daher lassen sich Kandidaten nicht bewerten. Lade oder importiere unter Käufe & Verkäufe eine Preisdatei. Preise werden nie für ein einzelnes Datum abgerufen.',
  Lightning: 'Lightning',
  'L-BTC': 'L-BTC',
  'On chain': 'On-Chain',
  '{kind} {what} on {date}': '{kind} {what} am {date}',
  'Match score': 'Übereinstimmung',
  '{percent} % match': '{percent} % Übereinstimmung',
  'Difference to the market price': 'Abweichung vom Marktpreis',
  '{percent} % match (estimate)': '{percent} % Übereinstimmung (geschätzt)',
  'Security deposit': 'Kaution',
  'Possible security deposit after fees': 'Mögliche Kaution nach Abzug der Gebühren',
  'Deposit and possible fees': 'Kaution und mögliche Gebühren',
  'Estimated security deposit': 'Geschätzte Kaution',
  'Only EUR price history can be loaded so far, so candidates for a {currency} payment cannot be scored.':
    'Bisher lässt sich nur ein EUR-Preisverlauf laden, daher können Kandidaten für eine Zahlung in {currency} nicht bewertet werden.',
  'Trade amount in BTC, as Bisq shows it': 'Handelsbetrag in BTC, wie Bisq ihn anzeigt',
  'Enter the trade amount without the deposit. Only the trade amount counts for tax.':
    'Gib den Handelsbetrag ohne Kaution ein. Nur der Handelsbetrag zählt für die Steuer.',
  'Enter a positive BTC amount below the transaction total, with up to eight decimals.':
    'Gib einen positiven BTC-Betrag unter dem Gesamtbetrag der Transaktion mit bis zu acht Nachkommastellen ein.',
  'Check the trade amount. Bisq requires a deposit of {min} to {max} % of the trade, with a minimum of {floor} sats.':
    'Prüfe den Handelsbetrag. Bisq verlangt eine Kaution von {min} bis {max} % des Handelsbetrags, mindestens {floor} Sats.',
  'Check the trade amount. The premium must be between {min} and {max} % for this match.':
    'Prüfe den Handelsbetrag. Für diese Zuordnung muss der Aufpreis zwischen {min} und {max} % liegen.',
  'A trade already records this transaction, such as an imported Bisq trade. Link that trade instead.':
    'Ein Handel erfasst diese Transaktion bereits, etwa ein importierter Bisq-Handel. Verknüpfe stattdessen diesen Handel.',
  'This is it': 'Das ist sie',
  'Not this one': 'Diese nicht',
  'Matched. The purchase is recorded on this transaction.':
    'Abgeglichen. Der Kauf ist auf dieser Transaktion erfasst.',
  'Matched. The sale is recorded on this transaction.':
    'Abgeglichen. Der Verkauf ist auf dieser Transaktion erfasst.',
  'This candidate is no longer offered for the payment.':
    'Dieser Kandidat wird für die Zahlung nicht mehr angeboten.',
  // Scoring reasons
  '{min} to {max} %': '{min} bis {max} %',
  'Premium {premium}, inside the {platform} band ({band})':
    'Aufpreis {premium}, innerhalb der Spanne von {platform} ({band})',
  'Premium {premium}, near the {platform} band ({band})':
    'Aufpreis {premium}, nahe der Spanne von {platform} ({band})',
  'Assumes an unusual security deposit of {deposit}':
    'Nimmt eine ungewöhnliche Kaution von {deposit} an',
  '{delay}, inside the {platform} window': '{delay}, innerhalb des Zeitfensters von {platform}',
  '{count} h': '{count} Std.',
  '{count} days': '{count} Tage',
  'Arrived {span} after the payment': '{span} nach der Zahlung angekommen',
  'Arrived {span} before the payment': '{span} vor der Zahlung angekommen',
  'Sent {span} after the payment': '{span} nach der Zahlung gesendet',
  'Sent {span} before the payment': '{span} vor der Zahlung gesendet',
  'Arrived on the payment day': 'Am Tag der Zahlung angekommen',
  'Sent on the payment day': 'Am Tag der Zahlung gesendet',
  'Arrived 1 day after the payment day': '1 Tag nach dem Zahlungstag angekommen',
  'Arrived 1 day before the payment day': '1 Tag vor dem Zahlungstag angekommen',
  'Sent 1 day after the payment day': '1 Tag nach dem Zahlungstag gesendet',
  'Sent 1 day before the payment day': '1 Tag vor dem Zahlungstag gesendet',
  'Arrived {count} days after the payment day': '{count} Tage nach dem Zahlungstag angekommen',
  'Arrived {count} days before the payment day': '{count} Tage vor dem Zahlungstag angekommen',
  'Sent {count} days after the payment day': '{count} Tage nach dem Zahlungstag gesendet',
  'Sent {count} days before the payment day': '{count} Tage vor dem Zahlungstag gesendet',
  'Within a day of the payment': 'Innerhalb eines Tages nach der Zahlung',
  'Received over Lightning, as {platform} settles':
    'Über Lightning erhalten, wie {platform} abwickelt',
  'Paid over Lightning, as {platform} settles': 'Über Lightning gezahlt, wie {platform} abwickelt',
  '{platform} does not settle over Lightning': '{platform} wickelt nicht über Lightning ab',
  '{platform} does not settle with bitcoin on chain':
    '{platform} wickelt nicht mit On-Chain-Bitcoin ab',
  'L-BTC: no P2P platform pays out on Liquid': 'L-BTC: Keine P2P-Plattform zahlt auf Liquid aus',
  'Round fiat amount': 'Runder Fiat-Betrag',
  "Already assigned to this payment's sender": 'Schon dem Absender dieser Zahlung zugeordnet',
  "Already assigned to this payment's recipient": 'Schon dem Empfänger dieser Zahlung zugeordnet',
  'Only arrival that fits this payment': 'Einziger Eingang, der zu dieser Zahlung passt',
  'Only payment that fits this payment': 'Einziger Ausgang, der zu dieser Zahlung passt',
  '{count} candidates fit this payment': '{count} Kandidaten passen zu dieser Zahlung',
  'Also fits 1 other payment': 'Passt auch zu 1 anderen Zahlung',
  'Also fits {count} other payments': 'Passt auch zu {count} anderen Zahlungen',
  'Paid from a single script input, like an escrow release':
    'Aus einem einzelnen Skript-Eingang gezahlt, wie bei einer Treuhand-Freigabe',
  'Paid from several script inputs, like a batched escrow release':
    'Aus mehreren Skript-Eingängen gezahlt, wie bei einer gebündelten Treuhand-Freigabe',
  'Paid from P2SH inputs, which a multisig escrow also uses':
    'Aus P2SH-Eingängen gezahlt, die auch eine Multisig-Treuhand nutzt',
  'Paid from a Taproot input, like a newer single-key escrow':
    'Aus einem Taproot-Eingang gezahlt, wie bei einer neueren Treuhand mit einem Schlüssel',
  'Paid into a script output, like an escrow deposit':
    'In einen Skript-Ausgang gezahlt, wie bei einer Treuhand-Einzahlung',
  'Bisq 1': 'Bisq 1',
  'Bisq Easy': 'Bisq Easy',
  'Unknown platform': 'Unbekannte Plattform',
  // Payment form
  'Change payment': 'Zahlung ändern',
  'A payment you made or received in fiat for bitcoin outside an exchange, such as a bank transfer to a P2P seller.':
    'Eine Fiat-Zahlung, die du außerhalb einer Börse für Bitcoin geleistet oder erhalten hast, etwa eine Überweisung an einen P2P-Verkäufer.',
  Amount: 'Betrag',
  Currency: 'Währung',
  'I paid (a purchase)': 'Ich habe gezahlt (ein Kauf)',
  'I was paid (a sale)': 'Ich wurde bezahlt (ein Verkauf)',
  'Optional, such as RoboSats': 'Optional, etwa RoboSats',
  'Optional, such as the person or the trade': 'Optional, etwa die Person oder der Handel',
  'Could not save.': 'Konnte nicht speichern.',
  'Use a date such as 2024-03-15.': 'Gib ein Datum wie 2024-03-15 an.',
  'Enter a positive amount with at most two decimals.':
    'Gib einen positiven Betrag mit höchstens zwei Nachkommastellen ein.',
  'Choose EUR, USD, CHF or GBP.': 'Wähle EUR, USD, CHF oder GBP.',
  'Choose paid or received.': 'Wähle gezahlt oder erhalten.',
  'This payment no longer exists.': 'Diese Zahlung gibt es nicht mehr.',
  'A workspace keeps at most 5,000 outside payments.':
    'Ein Arbeitsbereich speichert höchstens 5.000 externe Zahlungen.',
  'Undo the match before changing the date, amount, currency or direction.':
    'Hebe den Abgleich auf, bevor du Datum, Betrag, Währung oder Richtung änderst.',
  'Undo the match before removing the payment.':
    'Hebe den Abgleich auf, bevor du die Zahlung entfernst.',
  'Undo the match before dismissing the payment.':
    'Hebe den Abgleich auf, bevor du die Zahlung verwirfst.',
  'This payment is already matched.': 'Diese Zahlung ist schon abgeglichen.',
  'This trade is already matched to another payment.':
    'Dieser Handel ist schon mit einer anderen Zahlung abgeglichen.',
  'Only an open payment can be matched.': 'Nur eine offene Zahlung lässt sich abgleichen.',
  'This payment is not matched.': 'Diese Zahlung ist nicht abgeglichen.',
  'The candidate has no bitcoin amount.': 'Der Kandidat hat keinen Bitcoin-Betrag.',
  // Bank import
  'Paste payment rows': 'Zahlungszeilen einfügen',
  'Tick the rows that were bitcoin trades. Only ticked rows are saved, without IBAN, BIC or balance. The file is read in this browser and not sent anywhere.':
    'Hake die Zeilen an, die Bitcoin-Handel waren. Nur angehakte Zeilen werden gespeichert, ohne IBAN, BIC oder Kontostand. Die Datei wird in diesem Browser gelesen und nirgendwohin gesendet.',
  'camt.053 XML, Revolut CSV, CSV exports of N26, DKB, ING, Sparkasse or Volksbank, or any CSV whose columns you map.':
    'camt.053-XML, Revolut-CSV, CSV-Exporte von N26, DKB, ING, Sparkasse oder Volksbank oder jede CSV, deren Spalten du zuordnest.',
  'Rows from online banking or a spreadsheet: date, amount, optional currency and text':
    'Zeilen aus dem Onlinebanking oder einer Tabelle: Datum, Betrag, optional Währung und Text',
  'Currency of rows without one': 'Währung von Zeilen ohne Währung',
  'Amounts without a sign': 'Beträge ohne Vorzeichen',
  'Columns mapped by hand': 'Spalten von Hand zugeordnet',
  'Use the detected format': 'Erkanntes Format verwenden',
  'Map columns': 'Spalten zuordnen',
  'Format not recognised. Map the columns of the file.':
    'Format nicht erkannt. Ordne die Spalten der Datei zu.',
  'This format was not checked against a real file. Check the rows before you save them.':
    'Dieses Format wurde nicht an einer echten Datei geprüft. Prüfe die Zeilen, bevor du sie speicherst.',
  'Booking date': 'Buchungsdatum',
  'Amount (negative = paid)': 'Betrag (negativ = gezahlt)',
  'Currency column': 'Währungsspalte',
  'Bank reference': 'Bankreferenz',
  'Name of the other party': 'Name der Gegenseite',
  Purpose: 'Verwendungszweck',
  'Currency of every row': 'Währung aller Zeilen',
  'Decimal separator': 'Dezimaltrennzeichen',
  'Comma (1.234,56)': 'Komma (1.234,56)',
  'Point (1,234.56)': 'Punkt (1,234.56)',
  'IBAN, BIC and balance columns are never read.':
    'Spalten mit IBAN, BIC und Kontostand werden nie gelesen.',
  'Time zone of times in the file': 'Zeitzone der Uhrzeiten in der Datei',
  '{count} ticked': '{count} angehakt',
  '{count} already saved': '{count} schon gespeichert',
  '{count} skipped': '{count} übersprungen',
  'Tick all': 'Alle anhaken',
  'Untick all': 'Alle abhaken',
  'Tick the {count} rows shown': 'Die {count} angezeigten Zeilen anhaken',
  'Previous rows': 'Vorherige Zeilen',
  'Next rows': 'Nächste Zeilen',
  'Rows {from} to {to} of {count}': 'Zeilen {from} bis {to} von {count}',
  'Bitcoin trade': 'Bitcoin-Handel',
  'Text from the statement': 'Text aus dem Kontoauszug',
  'Keep as note': 'Als Notiz behalten',
  'Keep the statement text as note': 'Text aus dem Kontoauszug als Notiz behalten',
  'already saved': 'schon gespeichert',
  'Platform of the ticked rows': 'Plattform der angehakten Zeilen',
  'Choose the date and amount columns.': 'Wähle die Spalten für Datum und Betrag.',
  'Save {count} ticked': '{count} angehakte speichern',
  // Reader messages
  'Date "{value}" not recognised': 'Datum „{value}“ nicht erkannt',
  'Currency "{value}" is not supported': 'Währung „{value}“ wird nicht unterstützt',
  'Not booked ({value})': 'Nicht gebucht ({value})',
  'Not completed ({value})': 'Nicht abgeschlossen ({value})',
  'No sign or direction: read as {value}':
    'Kein Vorzeichen und keine Richtung: gelesen als {value}',
  paid: 'gezahlt',
  received: 'erhalten',
  'Revolut fee of {value} not included': 'Revolut-Gebühr von {value} nicht enthalten',
  'Paste at most {value} rows.': 'Füge höchstens {value} Zeilen ein.',
  'camt.053.001.{value} is read like 001.08 but was not checked.':
    'camt.053.001.{value} wird wie 001.08 gelesen, wurde aber nicht geprüft.',
  'Mapped columns not found in the header': 'Zugeordnete Spalten nicht in der Kopfzeile gefunden',
  'Not booked': 'Nicht gebucht',
  'No date': 'Kein Datum',
  'No amount': 'Kein Betrag',
  'Zero amount': 'Betrag null',
  'Date not recognised': 'Datum nicht erkannt',
  'Amount not recognised': 'Betrag nicht erkannt',
  'Row not readable': 'Zeile nicht lesbar',
  'Not a camt.053 bank statement.': 'Kein camt.053-Kontoauszug.',
  'No booking date': 'Kein Buchungsdatum',
  'No credit or debit indicator': 'Keine Angabe zu Gutschrift oder Belastung',
  'Reversal of an earlier booking': 'Storno einer früheren Buchung',
  'The pasted text is too long.': 'Der eingefügte Text ist zu lang.',
  'Not a Revolut statement: columns missing': 'Kein Revolut-Auszug: Spalten fehlen',
  'No state': 'Kein Status',
  'The file exceeds 5 MB.': 'Die Datei ist größer als 5 MB.',
  'XML document type declarations are not accepted.':
    'XML-Dokumenttyp-Deklarationen werden nicht angenommen.',
  'The XML file has too many elements.': 'Die XML-Datei hat zu viele Elemente.',
  'The XML file is nested too deeply.': 'Die XML-Datei ist zu tief verschachtelt.',
  'Text outside the XML root element.': 'Text außerhalb des XML-Wurzelelements.',
  'Unterminated XML comment.': 'Nicht abgeschlossener XML-Kommentar.',
  'Misplaced XML CDATA section.': 'Falsch platzierter XML-CDATA-Abschnitt.',
  'Unterminated XML declaration.': 'Nicht abgeschlossene XML-Deklaration.',
  'Unterminated XML end tag.': 'Nicht abgeschlossenes XML-End-Tag.',
  'XML tag without a name.': 'XML-Tag ohne Namen.',
  'More than one XML root element.': 'Mehr als ein XML-Wurzelelement.',
  'No XML root element.': 'Kein XML-Wurzelelement.',
  'Unterminated XML tag.': 'Nicht abgeschlossenes XML-Tag.',
};
