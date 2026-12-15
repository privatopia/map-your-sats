/** German copy of the Bisq 1 trade import and its escrow links in Provenance. */
export const bisqTranslations: Record<string, string> = {
  // Import dialog
  'Time zone of the export': 'Zeitzone des Exports',
  'Choose a time zone': 'Zeitzone wählen',
  'this device': 'dieses Gerät',
  'Add {file}': '{file} hinzufügen',
  'Replace {file}': '{file} ersetzen',
  'The export writes local times without a time zone. Choose the zone of the computer it was made on.':
    'Der Export enthält Ortszeiten ohne Zeitzone. Wähle die Zeitzone des Computers, auf dem er erstellt wurde.',
  "Add {file} from the same program to find each trade's transactions and to check payouts after a mediation.":
    'Füge {file} aus demselben Programm hinzu, um die Transaktionen jedes Handels zu finden und Auszahlungen nach einer Mediation zu prüfen.',
  'This is {file} of {venue}. Choose its trade history first, then add this file.':
    'Das ist {file} von {venue}. Wähle zuerst den Handelsverlauf und füge dann diese Datei hinzu.',
  'This file is not {file} of {venue}.': 'Diese Datei ist nicht {file} von {venue}.',
  // Provenance
  'At least': 'Mindestens',
  'Some Bisq payouts have no clear split. Check Accounts and swaps.':
    'Bei einigen Bisq-Auszahlungen ist die Aufteilung unklar. Prüfe Konten und Swaps.',
  'Bisq purchase (noKYC)': 'Bisq-Kauf (noKYC)',
  'Returned deposit': 'Zurückerhaltene Kaution',
  'Deposit from': 'Herkunft der Kaution',
  'Incomplete · Bisq purchase and deposit amounts unknown':
    'Unvollständig · Beträge für Bisq-Kauf und Kaution unbekannt',
  'Bisq escrows to link ({count})': 'Zu verknüpfende Bisq-Treuhandzahlungen ({count})',
  'Each Bisq payout returns your security deposit from the escrow you paid into. A link keeps that deposit’s provenance.':
    'Jede Bisq-Auszahlung gibt deine Kaution aus der Treuhand zurück, in die du eingezahlt hast. Eine Verknüpfung erhält die Herkunft dieser Kaution.',
  'Bisq payout {txid}': 'Bisq-Auszahlung {txid}',
  'trade {reference}, deposit {txid}': 'Handel {reference}, Einzahlung {txid}',
  'Could not link the escrow payouts.': 'Die Treuhand-Auszahlungen konnten nicht verknüpft werden.',
  'Linked. The payout now carries the provenance of your deposit.':
    'Verknüpft. Die Auszahlung trägt jetzt die Herkunft deiner Kaution.',
  'Linked {count} payouts. Each carries the provenance of your deposit.':
    '{count} Auszahlungen verknüpft. Jede trägt die Herkunft deiner Kaution.',
};
