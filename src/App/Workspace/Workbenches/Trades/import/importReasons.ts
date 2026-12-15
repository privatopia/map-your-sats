import { getLocale, type Locale } from '../../../../i18n';

const reasons: Record<string, string> = {
  'Check the number format in the amount, fee and price columns':
    'Zahlenformat in den Betrags-, Gebühren- und Kursspalten prüfen',
  'Already imported': 'Bereits importiert',
  'Repeated in this file': 'Mehrfach in dieser Datei',
  'Same amount as a purchase you entered for a sale. Counted twice unless you replace it.':
    'Gleicher Betrag wie ein Kauf, den du für einen Verkauf eingegeben hast. Ohne Ersetzen doppelt gezählt.',
  'BTC amount not recognised': 'BTC-Betrag nicht erkannt',
  'Check the signed amount of this movement': 'Betrag und Vorzeichen dieser Buchung prüfen',
  'Review the fee amount and currency for this movement':
    'Gebührenbetrag und Gebührenwährung dieser Buchung prüfen',
  'Check whether the credited amount includes the separate fee before recording this credit':
    'Vor dem Buchen prüfen, ob die separate Gebühr bereits in der Gutschrift enthalten ist',
  'Check the settlement and quote currencies': 'Abrechnungswährung und Kurswährung prüfen',
  'Check the cash amount and executed price': 'Geldbetrag und Ausführungskurs prüfen',
  'Reconcile the BTC amount before and after the fee':
    'BTC-Betrag vor und nach Gebühren abgleichen',
  'Review the fee charged in another currency': 'Gebühr in Fremdwährung prüfen',
  'Check the fee amount': 'Gebührenbetrag prüfen',
  'Cash, quantity, quote price and fee do not reconcile':
    'Geldbetrag, Menge, Kurs und Gebühr stimmen rechnerisch nicht überein',
  'Review the asset of the returned deposit': 'Währung der zurücküberwiesenen Einzahlung prüfen',
  'Check the signed movement of the returned deposit':
    'Betrag und Vorzeichen der zurücküberwiesenen Einzahlung prüfen',
  'Currency is missing': 'Währungsangabe fehlt',
  'Fee currency is missing': 'Gebührenwährung fehlt',
  'Not a BTC entry': 'Kein BTC-Umsatz',
  'Check the signed BTC movement': 'BTC-Betrag und Vorzeichen prüfen',
  'Check the settlement currency and amount after fees':
    'Abrechnungswährung und Betrag nach Gebühren prüfen',
  'Status is missing. Select this row only after confirming settlement in the exchange history.':
    'Status fehlt. Diesen Umsatz erst auswählen, wenn die Börse die endgültige Buchung bestätigt.',
  'Check the fiat amount and currency': 'Geldbetrag und Währung prüfen',
  'No bitcoin amount': 'BTC-Betrag fehlt',
  'No fiat amount': 'Geldbetrag fehlt',
  'Date not recognised': 'Datum nicht erkannt',
  'Row not recognised': 'Zeile nicht erkannt',
  'Open target order; its bitcoin is still in the account':
    'Offene Limit-Order; ihre Bitcoin sind noch im Konto',
  'Executed target order without the row that reserved its bitcoin':
    'Ausgeführte Limit-Order ohne die Zeile, die ihre Bitcoin reserviert hat',
  'Target order row not recognised': 'Zeile der Limit-Order nicht erkannt',
  'Target order rows not recognised': 'Zeilen der Limit-Order nicht erkannt',
  'Cancelled target order': 'Stornierte Limit-Order',
  'Target order reservation; booked with its execution':
    'Reservierung der Limit-Order; mit ihrer Ausführung gebucht',
  'Check the bitcoin amount and fee': 'BTC-Betrag und Gebühr prüfen',
  'The sale has both a bitcoin fee and a fiat fee':
    'Der Verkauf hat eine BTC-Gebühr und eine Gebühr in Fiatwährung',
  'The file does not show whether its dates are month or day first':
    'Die Datei zeigt nicht, ob ihre Daten mit dem Monat oder dem Tag beginnen',
  'Currency not supported; the amount is kept in the note':
    'Währung nicht unterstützt. Der Betrag steht in der Notiz.',
  'Bitcoin amount exceeds the supply.': 'BTC-Betrag übersteigt die maximale Bitcoin-Menge.',
  'Fiat amount is too large.': 'Geldbetrag zu hoch.',
  // Bisq 1 trade history
  'Choose the time zone of the computer Bisq ran on':
    'Zeitzone des Computers wählen, auf dem Bisq lief',
  'Cancelled offer; no trade took place': 'Abgebrochenes Angebot; kein Handel',
  'Closed by mediation: the payout may differ from the trade. Enter it by hand.':
    'Durch Mediation abgeschlossen: Die Auszahlung kann vom Handel abweichen. Bitte von Hand eintragen.',
  'Closed by arbitration: the payout differs from the trade. Enter it by hand.':
    'Durch Schlichtung abgeschlossen: Die Auszahlung weicht vom Handel ab. Bitte von Hand eintragen.',
  'transactions.csv shows a dispute payout for this trade. Enter it by hand if it took place.':
    'transactions.csv zeigt für diesen Handel eine Auszahlung aus einem Konflikt. Bitte von Hand eintragen, falls er stattfand.',
  'The payout differs from the trade amount plus deposit, as after a mediation. Enter this trade by hand.':
    'Die Auszahlung weicht von Handelsbetrag plus Kaution ab, wie nach einer Mediation. Bitte diesen Handel von Hand eintragen.',
  'BSQ swap: not imported': 'BSQ-Swap: nicht importiert',
  'Status not recognised': 'Status nicht erkannt',
  'Offer type not recognised': 'Angebotstyp nicht erkannt',
  'Market not recognised': 'Markt nicht erkannt',
  'Not in transactions.csv: no transaction ID': 'Nicht in transactions.csv: keine Transaktions-ID',
};
const prefixes: Record<string, string> = {
  'Check transaction status: ': 'Buchungsstatus prüfen: ',
  'Review Bitvavo entry type: ': 'Bitvavo-Buchungsart prüfen: ',
  'Review Bitcoin.de entry type: ': 'Bitcoin.de-Buchungsart prüfen: ',
  'Review the BTC side of this row. Other currency: ':
    'BTC-Anteil dieser Buchung prüfen. Weitere Währung: ',
  'Unsupported settlement currency: ': 'Nicht unterstützte Abrechnungswährung: ',
  'Review the fee currency: ': 'Gebührenwährung prüfen: ',
  'Unsupported asset: ': 'Nicht unterstützte Währung: ',
  'Altcoin market, not imported. Enter it by hand: ':
    'Altcoin-Markt, nicht importiert. Bitte von Hand eintragen: ',
};

/** Only the application's explanation is translated. Source values keep their statement wording. */
export function importReason(reason: string, locale: Locale = getLocale()): string {
  if (locale !== 'de') return reason;
  if (Object.hasOwn(reasons, reason)) return reasons[reason];
  for (const [prefix, translation] of Object.entries(prefixes))
    if (reason.startsWith(prefix)) return translation + reason.slice(prefix.length);
  return reason;
}
