interface GermanTourStep {
  label: string;
  title: string;
  text: string;
  tip: string;
  missingTargetText?: string;
}

/** German copy for the built-in tour. IDs, targets and actions belong to the original steps. */
export const germanTour: Record<string, GermanTourStep> = {
  workspaces: {
    label: 'Arbeitsbereiche',
    title: 'Arbeitsbereiche',
    text: 'Ein Arbeitsbereich enthält Wallets, Transaktionen und Anmerkungen für ein Bitcoin-Netzwerk. Über die Reiter oben kannst du mehrere Arbeitsbereiche öffnen.',
    tip: 'Bewahre einen verschlüsselten Export als Sicherung auf. Über „Datei öffnen“ auf der Startseite kannst du ihn wiederherstellen.',
  },
  wallets: {
    label: 'Wallets',
    title: 'Deine Wallets an einem Ort',
    text: 'Öffne die Wallet-Ansicht und wähle eine Wallet oder füge eine hinzu. Auch LND- und Umbrel-Kontolisten lassen sich importieren. Beim Aktualisieren werden Verlauf, Coins und lokale Analyse gemeinsam geprüft. Die automatische Aktualisierung läuft, solange der Arbeitsbereich entsperrt ist.',
    tip: 'Während der Einführung werden keine Daten aktualisiert, UTXOs geprüft, Analysen gestartet oder Änderungen gespeichert.',
    missingTargetText:
      'Noch keine Wallet vorhanden. Füge nach der Einführung einen erweiterten öffentlichen Schlüssel hinzu, um die Aktivitäten im Lesemodus anzusehen.',
  },
  'wallet-activity': {
    label: 'Prüfen und Adressen',
    title: 'Eigene Aktivitäten erkennen',
    text: 'Im Bereich „Prüfen“ findest du offene Fragen und Befunde. Unter „Adressen“ zeigen Quellen und Ziele die beobachteten Beziehungen. Wiederkehrende Beteiligte kannst du als Gegenparteien erfassen, auch direkt in den Transaktionsdetails.',
    tip: 'Ein Wallet-Treffer zeigt die zugeordnete Seite. Die Verknüpfung einer Gegenpartei dokumentiert deine Einschätzung. Sie belegt kein Eigentum und ordnet keine CoinJoin-Anteile zu. Bei fehlenden Inputs bleibt die Herkunft unvollständig.',
    missingTargetText: 'Sobald du eine Wallet hinzufügst, erscheinen hier ihre Einträge.',
  },
  'wallet-filter': {
    label: 'Filtern und auswählen',
    title: 'Relevante Einträge finden',
    text: 'Filtere nach fehlenden Beschriftungen oder Tags oder verwende die Suche. Klicke auf eine Zeile für einen einzelnen Eintrag. Mit Kontrollkästchen oder „Alle auswählen“ bearbeitest du mehrere Treffer.',
    tip: 'Beschriftungen, Tags und Symbole lassen sich einzeln oder gemeinsam ändern. Notizen gehören jeweils zu einem Eintrag. Dieselben Objekte zeigen ihre Anmerkungen sowohl in der Wallet als auch im Graphen.',
    missingTargetText:
      'Füge nach der Einführung eine Wallet hinzu. Falls eine Liste leer bleibt, setze die Filter zurück oder lade weitere Wallet-Historie.',
  },
  'wallet-decisions': {
    label: 'Prüfen und nachverfolgen',
    title: 'Einträge beurteilen und im Graphen verfolgen',
    text: 'Klicke auf ein Feld, um es zu bearbeiten. Öffne einen Prüfpunkt und beantworte die Frage. Erledigte Fragen verschwinden. Du kannst Befunde als geprüft markieren oder auf später verschieben. „Im Graphen anzeigen“ öffnet den Eintrag in Flow. Über „Zurück zur Wallet“ gelangst du wieder zur Auswahl.',
    tip: 'Beschriftungen, Tags, Notizen und Symbole halten dein Wissen fest. Der Transaktionsfluss zeigt geladene Inputs und Outputs. Deine Bewertung ist kein Eigentumsnachweis.',
    missingTargetText:
      'Aktuell ist kein Prüfpunkt für die Vorschau verfügbar. Wähle nach der Einführung einen offenen Eintrag aus oder filtere nach geprüften oder zurückgestellten Einträgen.',
  },
  lookup: {
    label: 'Blockchain-Daten laden',
    title: 'Mit Transaktion, Adresse oder Outpoint beginnen',
    text: 'Füge eine Transaktions-ID, einen Outpoint im Format txid:vout oder eine Bitcoin-Adresse ein. Das Backend fragt das passende Netzwerk über deinen Node ab.',
    tip: 'Ohne Vorgänger wird nur die gewählte Transaktion geladen. Mit einer oder zwei Vorgängerebenen siehst du mehr Herkunftsdaten. Einzelne Pfade kannst du anschließend weiter öffnen.',
  },
  graph: {
    label: 'Flow',
    title: 'Geldflüsse Transaktion für Transaktion verfolgen',
    text: 'Flow startet bei deiner Auswahl oder bei den Transaktionen in der Objektliste. Jede Transaktion zeigt links ihre Inputs und rechts ihre Outputs. Öffne einen Input oder Output, um die nächste Transaktion vom Node zu laden.',
    tip: 'Ein Klick auf eine gespeicherte Transaktion öffnet ihre Details. Vom Node geladene Transaktionen kannst du in den Arbeitsbereich übernehmen. Blende die Seitenleisten aus, um mehr Platz für Flow zu schaffen.',
  },
  flow: {
    label: 'Coins verfolgen',
    title: 'Einen Output bis zur nächsten Transaktion verfolgen',
    text: 'Klicke in Flow auf eine Transaktion, um ihre Inputs und Outputs zu öffnen. Der Pfeil neben einem Output führt zur ausgebenden Transaktion. Der Pfeil neben einem Input führt zurück zur erzeugenden Transaktion.',
    tip: 'Eine Ausgabeverknüpfung verweist auf einen bestimmten Outpoint. Welcher weitere Output dieselben Mittel weiterträgt, bleibt eine Schlussfolgerung, besonders bei CoinJoin.',
  },
  annotations: {
    label: 'Beschriftungen und Notizen',
    title: 'Bekanntes festhalten',
    text: 'Gib einer ausgewählten Adresse, einem Output oder einer Transaktion eine Beschriftung, eine Notiz und ein Symbol.',
    tip: 'Halte in der Notiz fest, woher eine Angabe stammt. Unterscheide Vermutungen wie „mögliche Börseneinzahlung“ von bestätigten Transaktionsdaten. Änderungen werden automatisch gespeichert.',
    missingTargetText:
      'Wähle nach der Einführung ein Objekt aus, um seine Beschriftung, Notizen und Symbole im Detailbereich zu bearbeiten.',
  },
  tags: {
    label: 'Tags',
    title: 'Zusammengehörige Beobachtungen anzeigen',
    text: 'Markiere etwa Händler, Börsen, Wallet-Aktivitäten oder Arbeitshypothesen mit Tags. Weise einem Objekt einen Tag zu oder erstelle einen neuen. Im Bereich „Tags“ findest du die zugehörigen Einträge.',
    tip: 'Öffne einen Tag, um alle zugehörigen Einträge anzuzeigen und Flow bei diesen Transaktionen zu starten. Ein gemeinsamer Tag dokumentiert deine Gruppierung.',
  },
  entities: {
    label: 'Objekte und Filter',
    title: 'Die Ansicht eingrenzen',
    text: 'Durchsuche Transaktionen, Outputs und Adressen im Arbeitsbereich. Filtere nach Typ, Beschriftung, Betrag oder Sichtbarkeit. Eine ausgewählte Zeile öffnet sich in Flow und im Detailbereich.',
    tip: 'Ausgeblendete Einträge bleiben im Arbeitsbereich. Über den Sichtbarkeitsfilter kannst du sie wieder einblenden.',
  },
  bookmarks: {
    label: 'Lesezeichen',
    title: 'Einstiegspunkte merken',
    text: 'Setze im Detailbereich Lesezeichen für wichtige Transaktionen und Outputs. Über die Liste kannst du später direkt dorthin zurückkehren.',
    tip: 'Merke dir die Ausgangstransaktion und interessante Outputs. Du kannst die Lesezeichen im Laufe deiner Untersuchung umbenennen.',
  },
  saving: {
    label: 'Speichern und teilen',
    title: 'Eine verschlüsselte Kopie außerhalb des Browsers sichern',
    text: 'Änderungen werden in diesem Browser automatisch verschlüsselt gespeichert. Der Name des Arbeitsbereichs bleibt öffentlich. Beschreibung, Wallets und Anmerkungen sind verschlüsselt.',
    tip: 'Exportiere vor dem Löschen der Browserdaten oder für einen Gerätewechsel eine verschlüsselte Kopie. Bewahre das Passwort sicher auf. Über die Hilfe kannst du die Einführung jederzeit wieder starten.',
  },
};
