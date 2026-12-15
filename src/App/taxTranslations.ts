export const taxTranslations: Record<string, string> = {
  'An imported Bisq trade already lists this transaction.':
    'Ein importierter Bisq-Handel enthält bereits diese Transaktion.',
  'You marked this payment as your own. Review the Lightning entry first.':
    'Du hast diese Zahlung als eigene markiert. Prüfe zuerst den Lightning-Eintrag.',
  'This payment is a transfer between your accounts.':
    'Diese Zahlung ist ein Transfer zwischen deinen Konten.',
  'Review the original match or round trip first.':
    'Prüfe zuerst die ursprüngliche Zuordnung oder Rundreise.',
  'Confirmed source from {from} via own wallets to {to}':
    'Bestätigte Herkunft von {from} über eigene Wallets nach {to}',
  'FIFO report from linked wallet bookings': 'FIFO-Bericht aus verknüpften Wallet-Buchungen',
  'Choose a withdrawal': 'Auszahlung auswählen',
  'Review the wallet-by-wallet report': 'Walletbezogenen Bericht prüfen',
  'These questions trace which wallet held each purchase before a sale. You can review them separately from the combined exchange estimate.':
    'Diese Fragen klären, in welcher Wallet die gekauften BTC vor einem Verkauf lagen. Du kannst sie getrennt von der gemeinsamen Börsenschätzung prüfen.',
  'Own transfer (client statement)': 'Eigener Transfer laut Angabe',
  'Profit or loss on BTC sales': 'Gewinn oder Verlust aus BTC-Verkäufen',
  'A known subtotal includes only sales with complete amounts.':
    'Eine bekannte Teilsumme umfasst nur Verkäufe mit vollständigen Beträgen.',
  'Result incomplete': 'Ergebnis unvollständig',
  'Known subtotal: {amount}': 'Bekannte Teilsumme: {amount}',
  'Enter the BTC amount sold.': 'Ergänze die verkaufte BTC-Menge.',
  'Enter the sale proceeds in EUR.': 'Ergänze den Verkaufserlös in Euro.',
  'The EUR value of the BTC sale fee is missing.': 'Der Euro-Wert der BTC-Verkaufsgebühr fehlt.',
  'Some BTC have no matching earlier purchase.':
    'Für einen Teil der BTC fehlt ein passender früherer Kauf.',
  'The purchase cost in EUR is missing for some BTC sold.':
    'Für einen Teil der verkauften BTC fehlen die Kaufkosten in Euro.',
  'The sale could not be valued from the available FIFO records.':
    'Aus den vorhandenen FIFO-Buchungen lässt sich der Verkauf noch nicht bewerten.',
  '{count} of {total} sales unresolved': '{count} von {total} Verkäufen ungeklärt',
  'No BTC sales in the current selection.': 'Keine BTC-Verkäufe in der aktuellen Auswahl.',
  'Sales without a date, outside the chart: {count}':
    'Verkäufe ohne Datum, außerhalb des Diagramms: {count}',
  Month: 'Monat',
  Incomplete: 'Unvollständig',

  'There are too many address decisions for this workspace.':
    'Dieser Arbeitsbereich kann keine weiteren Adresszuordnungen in dieser Anzahl aufnehmen.',
  Purchases: 'Käufe',
  Sales: 'Verkäufe',

  Questions: 'Offene Fragen',
  'My wallet': 'Meine Wallet',
  'Fees & execution prices': 'Gebühren & Handelspreise',
  'The card shows recorded EUR fees on EUR trades and BTC fees across the visible bookings. Fees already included in the settlement can appear only in the execution price.':
    'Hier stehen die erfassten Euro-Gebühren für Euro-Käufe und -Verkäufe sowie BTC-Gebühren aus den angezeigten Buchungen. Im Abrechnungsbetrag enthaltene Kosten können bereits im Handelspreis stecken.',
  'Compared with the reference price': 'Vergleich mit dem Referenzpreis',
  'No price comparison available': 'Kein Preisvergleich verfügbar',
  'At the reference price': 'Zum Referenzpreis',
  '{amount} paid above reference': '{amount} mehr bezahlt',
  '{amount} paid below reference': '{amount} weniger bezahlt',
  '{amount} received above reference': '{amount} mehr erhalten',
  '{amount} received below reference': '{amount} weniger erhalten',
  '{count} of {total} EUR trades compared': '{count} von {total} Euro-Buchungen verglichen',
  'The comparison uses the recorded or calculated price difference. It can include costs already reflected in the trade price. Adding it to fees could count the same cost twice.':
    'Der Vergleich nutzt die eingetragene oder berechnete Preisabweichung. Sie kann Kosten enthalten, die schon im Handelspreis stecken. Eine Addition zu den Gebühren könnte Kosten doppelt zählen.',
  'Share of purchased BTC by the privacy classification recorded for each purchase.':
    'Anteil der gekauften BTC nach der beim Kauf erfassten Datenschutzkategorie.',
  'EUR proceeds divided by the BTC sold in those sales. The second figure deducts separately recorded EUR fees. BTC fees are shown in the fees card.':
    'Euro-Erlöse geteilt durch die dafür verkauften BTC. Der zweite Wert berücksichtigt separat erfasste Euro-Gebühren. BTC-Gebühren stehen im Gebührenfeld.',
  '{amount} after EUR fees': '{amount} nach Euro-Gebühren',
  'Each question marks a gap in the FIFO calculation. Earlier bookings can change which purchases are matched to a later sale.':
    'Jeder Hinweis zeigt eine offene Frage zur FIFO-Berechnung. Auch Buchungen aus Vorjahren können beeinflussen, welche Käufe einem späteren Verkauf zugeordnet werden.',

  'The exchange CSV supplies the purchase details for FIFO. Open a listed booking to see what is missing or link the corresponding transfer.':
    'Für einen Kauf reichen der FIFO-Berechnung Datum, BTC-Menge und Eurobetrag aus der Börsen-CSV. Öffne die betreffende Buchung, um fehlende Angaben zu ergänzen oder die Gegenbuchung eines Transfers zuzuordnen.',
  'Automatically matched from the statements': 'Automatisch anhand der Börsenbuchungen zugeordnet',
  'Allow automatic transfer matching': 'Automatische Zuordnung wieder zulassen',
  'Transfers between accounts': 'Übertragungen zwischen Konten',
  'Automatically matched transfer from {from} to {to}':
    'Automatisch zugeordnete Übertragung von {from} nach {to}',
  'Calculated · information available': 'Berechnet · Hinweise vorhanden',
  'These entries supplied no lots for a disposal in this year. They are listed here to document their origin.':
    'Aus diesen Buchungen wurden in diesem Jahr keine BTC für einen Verkauf, eine Zahlung oder eine Gebühr verwendet. Hier kannst du ihre Herkunft nachsehen.',
  'Profit or loss on BTC sold within one year of purchase':
    'Gewinn oder Verlust bei Verkauf innerhalb eines Jahres nach dem Kauf',
  'Profit or loss': 'Gewinn oder Verlust',
  '{amount} profit': '{amount} Gewinn',
  '{amount} loss': '{amount} Verlust',
  'Break-even ({amount})': 'Ausgeglichen ({amount})',
  'No open issues': 'Keine offenen Prüfpunkte',
  'Provisional result': 'Vorläufiges Ergebnis',
  'Amount unknown': 'Betrag unbekannt',
  'No short-term sales confirmed': 'Keine Verkäufe innerhalb der Jahresfrist bestätigt',
  'No BTC disposals within one year.': 'Keine BTC-Veräußerungen innerhalb der Jahresfrist.',
  'No sales within one year': 'Keine Verkäufe innerhalb der Jahresfrist',
  'Calculated for {priced} of {total} BTC sold':
    'Ergebnis für {priced} von {total} verkauften BTC ermittelt',
  'BTC sold after one year': 'BTC-Verkäufe nach Ablauf der Jahresfrist',
  '{amount} BTC came from purchases made more than one year before the sale.':
    '{amount} BTC stammten aus Käufen, die beim Verkauf länger als ein Jahr zurücklagen.',
  'Annual calculation under §23': 'Jahresberechnung nach § 23 EStG',
  'Sales and other BTC disposals within one year: {result}.':
    'Verkäufe und sonstige BTC-Veräußerungen innerhalb der Jahresfrist: {result}.',
  'Within one year: {result}': 'Innerhalb der Jahresfrist: {result}',
  'Within one year so far: {result}': 'Bisheriges Ergebnis innerhalb der Jahresfrist: {result}',
  'Result within one year unknown': 'Ergebnis innerhalb der Jahresfrist unbekannt',
  'All BTC held over one year': 'Alle verkauften BTC wurden länger als ein Jahr gehalten',
  'Sales in the tax year': 'Verkäufe im Steuerjahr',
  'No sales recorded for {year}.': 'Für {year} sind keine Verkäufe erfasst.',
  'Sales without a date are not included in any tax year. Enter their dates to include them.':
    'Verkäufe ohne Datum zählen zu keinem Steuerjahr. Ergänze das Datum, um sie einzubeziehen.',
  '{amount} BTC sold': '{amount} BTC verkauft',
  'Gain within the one-year period: {amount}': 'Gewinn innerhalb der Jahresfrist: {amount}',
  'Gain outside the one-year period: {amount}': 'Gewinn außerhalb der Jahresfrist: {amount}',
  'For privately held BTC, a sale after the first anniversary of purchase falls outside the one-year period under §23 EStG. Gains and losses within that period enter the annual assessment.':
    'Bei BTC im Privatvermögen liegt ein Verkauf nach dem ersten Jahrestag der Anschaffung außerhalb der Jahresfrist nach § 23 EStG. Gewinne und Verluste innerhalb der Frist fließen in die Jahresberechnung ein.',
  'Known gain within the one-year period: {amount}':
    'Bisher ermittelter Gewinn innerhalb der Jahresfrist: {amount}',
  'Known gain outside the one-year period: {amount}':
    'Bisher ermittelter Gewinn außerhalb der Jahresfrist: {amount}',
  'Held for one day': 'Haltedauer: ein Tag',
  'Held for {days} days': 'Haltedauer: {days} Tage',
  '{amount} BTC unresolved': '{amount} BTC ungeklärt',
  'Open sale entry': 'Verkaufsbuchung öffnen',
  'Open source entry': 'Herkunftsbuchung öffnen',
  'BTC allocated to this sale': 'Diesem Verkauf zugeordnete BTC',
  'Other disposals ({count} lots)': 'Weitere Veräußerungen ({count} Posten)',
  'Other disposals (1 lot)': 'Weitere Veräußerungen (1 Posten)',
  'Other disposals: {result}': 'Weitere Veräußerungen: {result}',
  'Confirmed transfers': 'Bestätigte Übertragungen',
  'Confirmed transfer from {from} to {to}': 'Bestätigte Übertragung von {from} nach {to}',
  'BTC amount missing': 'BTC-Menge fehlt',
  'Date missing': 'Datum fehlt',
  'Purchase date missing': 'Anschaffungsdatum fehlt',
  'Purchase cost in EUR missing': 'Anschaffungskosten in EUR fehlen',
  'Sale proceeds in EUR missing': 'Verkaufserlös in EUR fehlt',
  'No FIFO lots assigned to this sale': 'Diesem Verkauf sind noch keine Anschaffungen zugeordnet',
  'Review items by date: {current} in {year}, {earlier} from earlier years, {undated} undated.':
    'Prüfpunkte nach Datum: {current} aus {year}, {earlier} aus Vorjahren, {undated} ohne Datum.',
  'Holding period unknown for {amount} BTC.': 'Die Haltedauer ist für {amount} BTC ungeklärt.',
  'Holding period known, EUR gain unknown for {amount} BTC.':
    'Haltedauer bekannt, Gewinn in Euro für {amount} BTC ungeklärt.',
  'None identified': 'Keine Veräußerung zugeordnet',
  'No matched disposals': 'Keine zugeordneten Veräußerungen',
  'Gain unknown': 'Gewinn unbekannt',
  '{priced} of {total} BTC priced': 'Gewinn für {priced} von {total} BTC ermittelt',
  'Known cost for {known} of {total} BTC': 'Anschaffungskosten für {known} von {total} BTC bekannt',
  'Provisional pending review': 'Vorläufig bis zur Klärung offener Buchungen',
  "Buys, sales and BTC credits from imported files count, together with the fees of those trades, plus purchases you entered to answer a 'sold more than bought' question and trades you confirmed: Liquid swaps, outside payments matched to a transaction, Lightning payments to someone else and round trips through another coin. Other trades entered by hand are listed in the notes but not counted; one typed on a transaction can be counted there with one click. Deposits and withdrawals do not change the result: a withdrawal stays yours unless you mark it as sent to someone else; then it counts as a sale at the market price. A withdrawal's network fee is not a disposal, but it uses up the oldest BTC, which can change the gain of later sales. Fee bookings that belong to no buy, sale or BTC credit are left out.":
    'Es zählen Käufe, Verkäufe und BTC-Gutschriften aus importierten Dateien samt ihrer Gebühren, Käufe, die du auf die Frage „Mehr verkauft als gekauft“ hin eingegeben hast, und Buchungen, die du bestätigt hast: Liquid-Swaps, einer Transaktion zugeordnete Zahlungen von außerhalb, Lightning-Zahlungen an andere und Umwege über eine andere Coin. Andere von Hand eingegebene Buchungen stehen in den Hinweisen, zählen aber nicht; eine auf einer Transaktion eingegebene Buchung kannst du dort mit einem Klick zählen lassen. Ein- und Auszahlungen ändern das Ergebnis nicht: Eine Auszahlung bleibt dein Bestand, außer du markierst sie als „An andere Person gesendet“. Dann zählt sie als Veräußerung zum Marktpreis. Die Netzwerkgebühr einer Auszahlung ist keine Veräußerung, verbraucht aber die ältesten BTC und kann so den Gewinn späterer Verkäufe verändern. Gebührenbuchungen, die keinem Kauf, Verkauf oder keiner BTC-Gutschrift zugeordnet sind, bleiben außen vor.',
  'German FIFO report': 'Deutscher FIFO-Bericht',
  'Tax year': 'Steuerjahr',
  'Tax years': 'Steuerjahre',
  'No dated disposals to report.': 'Keine datierten Veräußerungen erfasst.',
  '{count} ledger item to check': '{count} Buchung prüfen',
  '{count} ledger items to check': '{count} Buchungen prüfen',
  'Earlier or undated entries can affect the purchase lots matched to a sale.':
    'Frühere oder undatierte Buchungen können beeinflussen, welche Anschaffungen einem Verkauf zugeordnet werden.',
  'Edit {entry}': '{entry} bearbeiten',
  'Balance check on {date}': 'Saldoabgleich am {date}',
  Undated: 'Ohne Datum',
  'Recorded BTC gains': 'Erfasste BTC-Gewinne',
  'Partial BTC gains': 'Bisher ermittelte BTC-Gewinne',
  'Within one year': 'Bis zu einem Jahr',
  'Over one year': 'Über ein Jahr',
  '{amount} BTC in sale lots with unknown gain or holding period.':
    'Bei {amount} BTC ist der Gewinn oder die Haltedauer noch unbekannt.',
  'Sale lots ({count})': 'Veräußerte Teilmengen ({count})',
  'Sale date': 'Verkaufsdatum',
  'Purchase date': 'Anschaffungsdatum',
  Location: 'Wallet oder Konto',
  'Holding period': 'Haltedauer',
  Proceeds: 'Erlös',
  Cost: 'Anschaffungskosten',
  Gain: 'Gewinn',
  Unknown: 'Unbekannt',
  'No recorded sale lots for {year}.': 'Für {year} sind keine Veräußerungen erfasst.',
  'Other net §23 gains or losses for {year} (€), optional':
    'Sonstige Gewinne oder Verluste nach § 23 EStG für {year}, saldiert (€), optional',
  'No other private sales entered.': 'Keine sonstigen privaten Veräußerungsgeschäfte eingetragen.',
  'Assumes complete private-sale records, before any loss carryovers or personal income tax calculation.':
    'Bei vollständiger Erfassung aller privaten Veräußerungsgeschäfte, vor Verlustüberträgen und Berechnung der persönlichen Einkommensteuer.',
  'Export unencrypted FIFO CSV': 'Unverschlüsselte FIFO-CSV exportieren',
  'Download all years, unencrypted (CSV)': 'Alle Jahre unverschlüsselt herunterladen (CSV)',
  Year: 'Jahr',
  'FIFO status': 'FIFO-Status',
  'Review required': 'Prüfung erforderlich',
  Recorded: 'Erfasst',
  'No recorded disposals': 'Keine Veräußerungen erfasst',
  'Partial gains': 'Teilergebnis',
  'View tax year {year}': 'Steuerjahr {year} anzeigen',
  'Average cost per remaining BTC: {amount} (all years)':
    'Durchschnittliche Anschaffungskosten je verbleibendem BTC: {amount} (alle Jahre)',
  'How to read this report': 'So liest du den Bericht',
  'FIFO matches each sale to your oldest purchases across all imported exchanges and wallets. Moving bitcoin between your own wallets does not change the result.':
    'FIFO ordnet jedem Verkauf deine ältesten Käufe zu, über alle importierten Börsen und Wallets hinweg. Überträgst du Bitcoin zwischen eigenen Wallets, ändert das am Ergebnis nichts.',
  'Each gain column covers BTC disposed of during the selected year, including sales and BTC fees. BTC you still hold contributes to the remaining average. Partial gains cover only matched amounts with known proceeds and cost.':
    'Die Gewinnspalten erfassen im gewählten Jahr veräußerte BTC, einschließlich Verkäufen und in BTC bezahlter Gebühren. Der verbleibende Bestand fließt in den durchschnittlichen Einstandspreis ein. Teilergebnisse umfassen nur zugeordnete Mengen mit bekannten Erlösen und Anschaffungskosten.',
  'Load the linked transaction': 'Verknüpfte Transaktion laden',
  'Still yours': 'Bleibt bei dir',
  'Someone else': 'Andere Person',
  'Sent to someone else': 'An andere Person gesendet',
  'cost 0 assumed': 'Kosten 0 angenommen',
  'Notes on the calculation ({count})': 'Hinweise zur Berechnung ({count})',
  'Sold without a matching earlier purchase. Calculated with purchase cost 0 and within one year. Import the missing CSV or enter the purchase to correct this.':
    'Verkauft ohne passenden früheren Kauf. Berechnet mit Anschaffungskosten 0 und innerhalb der Jahresfrist. Importiere die fehlende CSV-Datei oder gib den Kauf ein, um das zu korrigieren.',
  'No EUR value and no market price. The result for these bookings is incomplete.':
    'Kein Euro-Wert und kein Marktpreis. Das Ergebnis für diese Buchungen ist unvollständig.',
  'Date or BTC amount missing. These bookings are not included.':
    'Datum oder BTC-Betrag fehlt. Diese Buchungen sind nicht enthalten.',
  'Fee not linked to a buy, sale or BTC credit. These bookings are not included.':
    'Gebühr keinem Kauf, Verkauf oder keiner BTC-Gutschrift zugeordnet. Diese Buchungen sind nicht enthalten.',
  'Fiat fee on a BTC credit. The credit counts at its EUR value; this fee is not included.':
    'Fiat-Gebühr auf einer BTC-Gutschrift. Die Gutschrift zählt mit ihrem EUR-Wert; diese Gebühr ist nicht enthalten.',
  "Entered by hand, not counted for tax. Only buys and sells from imported files count, plus purchases entered to answer a 'sold more than bought' question and trades you confirmed. A purchase or sale typed on a transaction counts once you choose 'Count for tax'.":
    'Von Hand eingegeben, steuerlich nicht berücksichtigt. Es zählen nur Käufe und Verkäufe aus importierten Dateien, Käufe, die auf die Frage „Mehr verkauft als gekauft“ hin eingegeben wurden, und von dir bestätigte Buchungen. Ein Kauf oder Verkauf auf einer Transaktion zählt, sobald du „Steuerlich zählen“ wählst.',
  'Replace the purchase entered for a sale with the imported buy of the same amount':
    'Den für einen Verkauf eingegebenen Kauf durch den importierten Kauf mit gleichem Betrag ersetzen',
  'Replace the {count} purchases entered for a sale with the imported buys of the same amount':
    'Die {count} für einen Verkauf eingegebenen Käufe durch die importierten Käufe mit gleichem Betrag ersetzen',
  'Fee of a trade entered by hand. Not counted for tax, like that trade.':
    'Gebühr einer von Hand eingegebenen Buchung. Wie diese steuerlich nicht berücksichtigt.',
  'and {count} more': 'und {count} weitere',
  'Cost 0 assumed for BTC without a matching purchase':
    'Kosten 0 angenommen für BTC ohne passenden Kauf',
  'No matching purchase · cost 0 assumed': 'Kein passender Kauf · Kosten 0 angenommen',
  'Questions ({count})': 'Fragen ({count})',
  'About missing EUR values': 'Zu fehlenden Euro-Werten',
  'The CSV has no EUR value for these bookings.':
    'Die CSV enthält für diese Buchungen keinen Euro-Wert.',
  'These bookings were entered without a EUR value.':
    'Diese Buchungen wurden ohne Euro-Wert eingegeben.',
  'These bookings have no EUR value, neither from the CSV nor entered.':
    'Diese Buchungen haben keinen Euro-Wert, weder aus der CSV noch eingegeben.',
  'An amount in another currency stays recorded; tax needs its EUR value.':
    'Ein Betrag in einer anderen Währung bleibt erfasst; für die Steuer zählt sein Euro-Wert.',
  'The market price on that day is a reasonable value; enter the actual amount if you know it.':
    'Der Marktpreis an diesem Tag ist ein vertretbarer Wert. Wenn du den tatsächlichen Betrag kennst, gib ihn ein.',
  'Use market price for all ({count})': 'Marktpreis für alle übernehmen ({count})',
  '{amount} at {price} per BTC': '{amount} bei {price} je BTC',
  'No market price for this day': 'Kein Marktpreis für diesen Tag',
  'Use market price': 'Marktpreis übernehmen',
  'Enter amount': 'Betrag eingeben',
  'Amount in EUR for {booking}': 'Betrag in Euro für {booking}',
  'Enter an amount in EUR.': 'Gib einen Betrag in Euro ein.',
  'Market price used, please confirm': 'Marktpreis verwendet, bitte bestätigen',
  'market price': 'Marktpreis',
  'Value in EUR': 'Wert in EUR',
  'Not confirmed': 'Nicht bestätigt',
  'A EUR value source needs its EUR value.': 'Zur Herkunft des Euro-Werts fehlt der Euro-Wert.',
  'Sold more than bought ({count})': 'Mehr verkauft als gekauft ({count})',
  'Sold more than bought': 'Mehr verkauft als gekauft',
  'You sold {amount} BTC more than you bought before {date}.':
    'Du hast {amount} BTC mehr verkauft, als du vor dem {date} gekauft hattest.',
  'Where did these BTC come from?': 'Woher stammen diese BTC?',
  'Import the missing CSV': 'Fehlende CSV importieren',
  'Enter the purchase': 'Kauf eingeben',
  'Count with purchase cost 0': 'Mit Anschaffungskosten 0 rechnen',
  'Total cost of {amount} BTC (EUR)': 'Gesamtkosten für {amount} BTC (EUR)',
  'Save purchase': 'Kauf speichern',
  'Enter the purchase date.': 'Gib das Kaufdatum ein.',
  'The purchase must be on or before the sale date.':
    'Der Kauf muss am oder vor dem Verkaufstag liegen.',
  'Enter the total cost in EUR.': 'Gib die Gesamtkosten in Euro ein.',
  'Entered to cover the sale on {date}': 'Eingegeben für den Verkauf am {date}',
  'Choose a sale.': 'Wähle einen Verkauf.',
  'FIFO step by step': 'FIFO Schritt für Schritt',
  'Show FIFO step by step': 'FIFO Schritt für Schritt anzeigen',
  'Show in FIFO steps': 'In FIFO-Schritten anzeigen',
  'FIFO uses your oldest bitcoin first: each sale takes the oldest lots still in the pool. For privately held BTC, a sale more than one year after purchase is tax-free.':
    'FIFO verwendet zuerst deine ältesten Bitcoin: Jeder Verkauf entnimmt die ältesten Posten, die noch im Bestand sind. Bei privat gehaltenen BTC ist ein Verkauf mehr als ein Jahr nach dem Kauf steuerfrei.',
  'Entered purchase': 'Eingegebener Kauf',
  'BTC fee': 'BTC-Gebühr',
  'Recorded EUR value': 'Erfasster Eurowert',
  'Market price confirmed': 'Marktpreis bestätigt',
  'EUR value entered': 'Eurowert eingegeben',
  'Trade price': 'Handelspreis',
  'All years': 'Alle Jahre',
  'Only sales and other disposals': 'Nur Verkäufe und andere Veräußerungen',
  '{shown} of {total} steps': '{shown} von {total} Schritten',
  '{shown} of 1 step': '{shown} von 1 Schritt',
  'Download unencrypted CSV': 'Unverschlüsselte CSV herunterladen',
  'No buys or sales recorded yet.': 'Noch keine Käufe oder Verkäufe erfasst.',
  'No steps match this filter.': 'Keine Schritte für diesen Filter.',
  'Show {count} more': '{count} weitere anzeigen',
  'Show {count} earlier': '{count} frühere anzeigen',
  'Show all {count} lots': 'Alle {count} Posten anzeigen',
  'EUR value unknown': 'Eurowert unbekannt',
  '{price} per BTC': '{price} pro BTC',
  'Includes {amount} fees': 'Inklusive {amount} Gebühren',
  'After {amount} fees': 'Nach {amount} Gebühren',
  'Open entry': 'Buchung öffnen',
  'Result unknown': 'Ergebnis unbekannt',
  '{amount} BTC held over one year': '{amount} BTC über ein Jahr gehalten',
  '{amount} BTC within one year': '{amount} BTC innerhalb eines Jahres',
  '{amount} BTC without a matching purchase, cost 0 assumed':
    '{amount} BTC ohne passenden Kauf, Anschaffungskosten 0 angenommen',
  'Pool after this step': 'Bestand nach diesem Schritt',
  '{amount} BTC in {count} lots': '{amount} BTC in {count} Posten',
  '{amount} BTC in 1 lot': '{amount} BTC in 1 Posten',
  'Cost {amount}': 'Anschaffungskosten {amount}',
  'for {amount} BTC with known cost': 'für {amount} BTC mit bekannten Kosten',
  'Lots used': 'Verwendete Posten',
  Lot: 'Posten',
  'Tax-free from': 'Steuerfrei ab',
  'Lot {number}': 'Posten {number}',
  'No matching purchase': 'Kein passender Kauf',
  'Used up': 'Aufgebraucht',
  'Network fee': 'Netzwerkgebühr',
  'No disposal, not taxable': 'Keine Veräußerung, nicht steuerpflichtig',
  '{amount} BTC without a matching purchase': '{amount} BTC ohne passenden Kauf',
  'Cost 0 assumed': 'Kosten 0 angenommen',
  'Not applicable': 'Entfällt',
  New: 'Neu',
  Reduced: 'Verringert',
  'BTC left': 'BTC übrig',
  'Cost per BTC': 'Kosten pro BTC',
  'Cost left': 'Restkosten',
  Change: 'Änderung',
  'The pool is empty.': 'Der Bestand ist leer.',
  'Average cost {amount} per BTC, for information only. FIFO does not use it.':
    'Durchschnittskosten {amount} pro BTC, nur zur Information. FIFO verwendet sie nicht.',
  '{date} (reached)': '{date} (erreicht)',
  'Open in Black boxes': 'In Blackboxes öffnen',
  Provisional: 'Vorläufig',
  'Provisional until you answer the open questions. Until then, market prices or purchase cost 0 stand in for the missing answers.':
    'Vorläufig, bis du die offenen Fragen beantwortest. Bis dahin gelten Marktpreise oder Anschaffungskosten 0.',
  'Loss under §23 EStG: {amount}.': 'Verlust nach § 23 EStG: {amount}.',
  'Tax-free, below the Freigrenze of {limit}: total gain {amount}.':
    'Steuerfrei, da unter der Freigrenze von {limit}: Gesamtgewinn {amount}.',
  'Taxable gain under §23 EStG: {amount}.': 'Steuerpflichtiger Gewinn nach § 23 EStG: {amount}.',
  'A §23 loss can only be offset against gains from private sales: in the same year, carried back to the previous year or forward to later years (§23 Abs. 3 S. 7 and 8, §10d EStG). To carry it back or forward, declare it in your tax return.':
    'Ein Verlust nach § 23 EStG ist nur mit Gewinnen aus privaten Veräußerungsgeschäften verrechenbar: im selben Jahr, per Rücktrag im Vorjahr oder per Vortrag in Folgejahren (§ 23 Abs. 3 S. 7 und 8, § 10d EStG). Für Rücktrag oder Vortrag gib ihn in deiner Steuererklärung an.',
  'The Freigrenze is an exemption limit, not an allowance: once the total gain reaches it, the whole gain is taxable. It applies per person and covers all private sales together.':
    'Freigrenze, kein Freibetrag: Erreicht der Gesamtgewinn sie, ist er vollständig steuerpflichtig. Sie gilt pro Person und für alle privaten Veräußerungsgeschäfte zusammen.',
  'Calculation method': 'Berechnungsgrundlagen',
  'One FIFO pool across all exchanges and wallets, deliberately not per wallet as in the BMF letter of 06.03.2025 (Rz. 61): each disposal uses the oldest BTC still held.':
    'Ein FIFO-Pool über alle Börsen und Wallets, bewusst nicht walletbezogen wie im BMF-Schreiben vom 06.03.2025 (Rz. 61): Jede Veräußerung verbraucht die ältesten noch vorhandenen BTC.',
  "Only buys and sells from imported files count, plus purchases entered to answer a 'sold more than bought' question and trades you confirmed: Liquid swaps, outside payments matched to a transaction or Lightning payment, purchases and sales typed on a transaction that you chose to count, Lightning payments to someone else and round trips through another coin. A matched outside payment without its transaction does not count.":
    'Es zählen nur Käufe und Verkäufe aus importierten Dateien, Käufe, die auf die Frage „Mehr verkauft als gekauft“ hin eingegeben wurden, und Buchungen, die du bestätigt hast: Liquid-Swaps, einer Transaktion oder Lightning-Zahlung zugeordnete Zahlungen von außerhalb, auf einer Transaktion eingegebene Käufe und Verkäufe, die du zählen lässt, Lightning-Zahlungen an andere und Umwege über eine andere Coin. Eine zugeordnete Zahlung von außerhalb ohne ihre Transaktion zählt nicht.',
  'A round trip through Monero or another coin counts, once you confirm it, as a sale at the market price when the bitcoin left and a purchase at the market price when it came back; the holding period starts again. Gains or losses while you held the other coin are not part of this report. A round trip through ecash or a custodial bitcoin service is no disposal.':
    'Ein Umweg über Monero oder eine andere Coin zählt, sobald du ihn bestätigst, als Verkauf zum Marktpreis beim Abgang der Bitcoin und als Kauf zum Marktpreis bei ihrer Rückkehr; die Haltedauer beginnt neu. Gewinne oder Verluste, solange du die andere Coin hieltest, sind nicht Teil dieses Berichts. Ein Umweg über Ecash oder einen verwahrenden Bitcoin-Dienst ist keine Veräußerung.',
  'A Lightning payment you explained as sent to someone else counts, once you confirm it, as a sale at the market price. Payments ignored under the small-payment threshold and payments you have not answered are not counted; they stay in the balances.':
    'Eine Lightning-Zahlung, die du als „an andere Person gesendet“ erklärt hast, zählt nach deiner Bestätigung als Verkauf zum Marktpreis. Unter der Kleinbetragsgrenze ignorierte und unbeantwortete Zahlungen zählen nicht; in den Salden bleiben sie enthalten.',
  'Not counted in {year}: {count} Lightning payments, {btc} BTC, {amount} at the market price ({unpriced} without a price); threshold {threshold}.':
    'Nicht gezählt {year}: {count} Lightning-Zahlungen, {btc} BTC, {amount} zum Marktpreis ({unpriced} ohne Preis); Grenze {threshold}.',
  off: 'aus',
  'No Lightning payments left out in {year}.': 'Keine Lightning-Zahlungen {year} ausgelassen.',
  'Count for tax': 'Steuerlich zählen',
  'Count the trade of {date} for tax': 'Buchung vom {date} steuerlich zählen',
  'Could not count the trade.': 'Die Buchung konnte nicht gezählt werden.',
  'This trade does not match the transaction. Check the direction, amount and ownership.':
    'Diese Buchung passt nicht zur Transaktion. Prüfe Richtung, Betrag und Zuordnung zu deinen Konten.',
  'The trade now counts for tax.': 'Die Buchung zählt jetzt steuerlich.',
  'Only a purchase or sale on a transaction can be counted this way.':
    'Nur ein Kauf oder Verkauf auf einer Transaktion lässt sich so zählen.',
  'This trade already counts for tax.': 'Diese Buchung zählt bereits steuerlich.',
  'Only a purchase or sale can be counted for tax.':
    'Nur ein Kauf oder Verkauf lässt sich steuerlich zählen.',
  'Lightning payments to record as sales ({count})':
    'Lightning-Zahlungen, als Verkauf zu erfassen ({count})',
  'You said these Lightning payments went to someone else. For tax that is a sale of bitcoin at market value. Nothing is recorded until you confirm.':
    'Diese Lightning-Zahlungen gingen laut dir an andere Personen. Steuerlich ist das ein Verkauf von Bitcoin zum Marktwert. Erfasst wird erst, wenn du bestätigst.',
  'Record the Lightning payment of {date} as a sale':
    'Lightning-Zahlung vom {date} als Verkauf erfassen',
  'Linked the payment to its sale again. What you entered for the sale is kept.':
    'Die Zahlung ist wieder mit ihrem Verkauf verknüpft. Deine Angaben zum Verkauf bleiben erhalten.',
  'Recorded the Lightning payment as a sale. Its EUR value is the market price until you enter another.':
    'Die Lightning-Zahlung ist als Verkauf erfasst. Ihr Euro-Wert ist der Marktpreis, bis du einen anderen eingibst.',
  'Round trips through another coin to record ({count})':
    'Umwege über eine andere Coin, zu erfassen ({count})',
  'Leaving bitcoin for Monero or another coin is a sale at market value, and coming back a purchase at market value whose holding period starts again. Nothing is recorded until you confirm.':
    'Der Wechsel von Bitcoin in Monero oder eine andere Coin ist ein Verkauf zum Marktwert, die Rückkehr ein Kauf zum Marktwert, mit dem die Haltedauer neu beginnt. Erfasst wird erst, wenn du bestätigst.',
  'Record the payment of {date} as a sale': 'Zahlung vom {date} als Verkauf erfassen',
  'Record the payment of {date} as a purchase': 'Zahlung vom {date} als Kauf erfassen',
  'Record the whole round trip into {medium} ({count})':
    'Ganzen Umweg über {medium} erfassen ({count})',
  'Recorded the payment of the round trip. Its EUR value is the market price until you enter another.':
    'Die Zahlung des Umwegs ist erfasst. Ihr Euro-Wert ist der Marktpreis, bis du einen anderen eingibst.',
  'Recorded the payments of the round trip. Their EUR value is the market price until you enter another.':
    'Die Zahlungen des Umwegs sind erfasst. Ihr Euro-Wert ist der Marktpreis, bis du einen anderen eingibst.',
  'Could not record the round trip.': 'Der Umweg konnte nicht erfasst werden.',
  'Another purchase or sale is recorded on this payment.':
    'Auf dieser Zahlung ist schon ein anderer Kauf oder Verkauf erfasst.',
  'The amount of this payment is not known.': 'Der Betrag dieser Zahlung ist nicht bekannt.',
  'This payment is no longer part of a round trip through another asset.':
    'Diese Zahlung gehört nicht mehr zu einem Umweg über eine andere Coin.',
  'This payment of the round trip is already recorded.':
    'Diese Zahlung des Umwegs ist bereits erfasst.',
  'This transaction already has a purchase or sale.':
    'Diese Transaktion hat bereits einen Kauf oder Verkauf.',
  'This Lightning payment is not marked as sent to someone else.':
    'Diese Lightning-Zahlung ist nicht als „an andere Person gesendet“ markiert.',
  'This Lightning payment is already recorded as a sale.':
    'Diese Lightning-Zahlung ist bereits als Verkauf erfasst.',
  'into {medium}': 'in {medium}',
  'back from {medium}': 'zurück aus {medium}',
  'another coin': 'eine andere Coin',
  'unknown amount': 'unbekannter Betrag',
  'Holding period by calendar day in German time (Europe/Berlin): the purchase day does not count, and a sale from the day after the first anniversary is outside the one-year period (§§187, 188 BGB).':
    'Haltedauer nach Kalendertagen in deutscher Zeit (Europe/Berlin): Der Kauftag zählt nicht mit, und ein Verkauf ab dem Tag nach dem ersten Jahrestag liegt außerhalb der Jahresfrist (§§ 187, 188 BGB).',
  'EUR values come from your bookings. Where one is missing, the market price from {source} under Market prices is used until you confirm it or enter the amount: interpolated between the neighbouring price points for a booking with a time; for a booking with only a date, the average of that day in German time, or the midday price when the day has too few price points.':
    'Euro-Werte stammen aus deinen Buchungen. Fehlt einer, gilt der Marktpreis aus {source} unter „Marktpreise“, bis du ihn bestätigst oder den Betrag eingibst: Bei Buchungen mit Uhrzeit wird zwischen den benachbarten Kurspunkten interpoliert; bei Buchungen nur mit Datum gilt der Durchschnitt dieses Tages in deutscher Zeit oder, wenn der Tag zu wenige Kurspunkte hat, der Kurs zur Tagesmitte.',
  'the price history': 'der Preishistorie',
  'Trading fees belong to their trade: they add to the purchase cost or reduce the sale proceeds. A fee paid in BTC also disposes of those BTC; a sale shows its own BTC fee in its result.':
    'Handelsgebühren gehören zu ihrem Kauf oder Verkauf: Sie erhöhen die Anschaffungskosten oder mindern den Erlös. Eine in BTC bezahlte Gebühr ist zugleich eine Veräußerung dieser BTC; ein Verkauf zeigt seine eigene BTC-Gebühr in seinem Ergebnis.',
  'Transfers between your own wallets and accounts are not disposals.':
    'Übertragungen zwischen deinen eigenen Wallets und Konten sind keine Veräußerung.',
  'Withdrawals marked as sent to someone else count as disposals at the market price, gifts included (the chosen reporting convention; a gift can produce a gain or a loss this way).':
    'Auszahlungen, die als „An andere Person gesendet“ markiert sind, zählen als Veräußerung zum Marktpreis, auch Schenkungen (gewählte Berichtskonvention; eine Schenkung kann so einen Gewinn oder einen Verlust ergeben).',
  'BTC sold without a matching earlier purchase count with purchase cost 0, within one year, until you enter the purchase.':
    'Verkaufte BTC ohne passenden früheren Kauf zählen mit Anschaffungskosten 0 innerhalb der Jahresfrist, bis du den Kauf nachträgst.',
  'The table shows sale proceeds minus the cost of the BTC sold within one year, including the BTC each sale spent on its fee. A loss means you received less than those BTC cost. Other disposals, such as BTC fees of purchases and BTC sent to someone else, are shown below the sales and count in the annual calculation.':
    'Die Tabelle zeigt den Verkaufserlös abzüglich der Anschaffungskosten der innerhalb eines Jahres verkauften BTC, einschließlich der BTC, die ein Verkauf für seine Gebühr verbraucht hat. Ein Verlust bedeutet, dass der Erlös unter den Kosten lag. Weitere Veräußerungen, etwa BTC-Gebühren von Käufen oder an andere Personen gesendete BTC, stehen unter den Verkäufen und fließen in die Jahresberechnung ein.',
  'Open a year to see the months with sales. Each result adds up EUR proceeds minus FIFO purchase costs for the visible sales, including both holding periods and the BTC each sale spent on its fee. Earlier purchases count even when hidden by a filter.':
    'Öffne ein Jahr, um die Verkaufsmonate zu sehen. Das Ergebnis umfasst die Euro-Erlöse der angezeigten Verkäufe abzüglich ihrer FIFO-Anschaffungskosten, einschließlich der BTC, die ein Verkauf für seine Gebühr verbraucht hat. Beide Haltedauern fließen ein. Frühere Käufe zählen auch dann, wenn ein Filter sie ausblendet.',
  'Net bought (trades)': 'Netto gekauft (Käufe/Verkäufe)',
  'BTC bought minus BTC sold in this ledger. Wallet transfers, credits and fees can make the actual balance differ. The tax calculation uses its own FIFO pool, which also counts BTC credits and BTC fees.':
    'Gekaufte minus verkaufte BTC in diesem Journal. Wallet-Übertragungen, Gutschriften und Gebühren können den tatsächlichen Bestand abweichen lassen. Die Steuerberechnung nutzt einen eigenen FIFO-Pool, der auch BTC-Gutschriften und BTC-Gebühren berücksichtigt.',
  'Gross spent': 'Brutto ausgegeben',
  '{amount} gross received': '{amount} brutto erhalten',
  'Recorded EUR amounts for purchases, and below the EUR proceeds of sales, both before separately recorded fees. The fees card shows those fees.':
    'Erfasste Euro-Beträge der Käufe und darunter die Euro-Erlöse der Verkäufe, jeweils ohne separat erfasste Gebühren. Diese stehen im Gebührenfeld.',
  '{amount} with recorded fiat fees': '{amount} mit erfassten Fiat-Gebühren',
};
