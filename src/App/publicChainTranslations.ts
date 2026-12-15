/** German copy for the hosted build's public chain servers: consent, indicator and notes. */
export const publicChainTranslations: Record<string, string> = {
  // Approved consent text (Core/ChainData/esplora/consent.ts, text version 1).
  'Connect to a public server?': 'Mit einem öffentlichen Server verbinden?',
  'This site has no node of its own. To load your transactions it asks a public block explorer, run by Blockstream. Blockstream will see your IP address, that you use Map Your Sats, and every address and transaction of the wallets in this workspace. From that it can tell that these addresses belong to one person, including KYC and noKYC wallets you keep here together. It does not see your keys, labels, trades or confidential (hidden) Liquid amounts. Liquid fees and amounts that are not hidden are public on the chain. A VPN or Tor Browser hides your IP address, not the link between your addresses. For real privacy, run Map Your Sats with your own node.':
    'Diese Seite hat keinen eigenen Node. Um deine Transaktionen zu laden, fragt sie einen öffentlichen Block-Explorer, den Blockstream betreibt. Blockstream sieht dabei deine IP-Adresse, dass du Map Your Sats nutzt, und jede Adresse und Transaktion der Wallets in diesem Arbeitsbereich. Daraus lässt sich ablesen, dass diese Adressen einer Person gehören, auch KYC- und noKYC-Wallets, die du hier gemeinsam führst. Deine Schlüssel, Beschriftungen, Handelsdaten und vertraulichen (verborgenen) Liquid-Beträge sieht Blockstream nicht. Liquid-Gebühren und nicht verborgene Beträge sind auf der Blockchain öffentlich. Ein VPN oder der Tor Browser verbirgt deine IP-Adresse, aber nicht die Verbindung zwischen deinen Adressen. Echte Privatsphäre hast du nur, wenn du Map Your Sats mit deinem eigenen Node betreibst.',
  'Connect to Blockstream': 'Mit Blockstream verbinden',
  'Stay offline': 'Offline bleiben',

  // Header indicator and workspace menu.
  'Public server: {provider}': 'Öffentlicher Server: {provider}',
  'Connected to {provider}: details': 'Mit {provider} verbunden: Details',
  'This workspace asks {provider} for chain data. {provider} sees its addresses.':
    'Dieser Arbeitsbereich lädt Blockchain-Daten von {provider}. {provider} sieht seine Adressen.',
  'Not connected to a public server. No chain data is loaded.':
    'Nicht mit einem öffentlichen Server verbunden. Es werden keine Blockchain-Daten geladen.',
  'Connect to a public server…': 'Mit öffentlichem Server verbinden …',
  'Disconnect from {provider}': 'Verbindung zu {provider} trennen',

  // Connection tab and About.
  'Connected to {provider}': 'Mit {provider} verbunden',
  'This workspace loads chain data from a public block explorer run by {provider}. {provider} sees your IP address, that you use Map Your Sats, and every address and transaction of the wallets in this workspace. It does not see your keys, labels, trades or confidential (hidden) Liquid amounts. Liquid fees and amounts that are not hidden are public on the chain.':
    'Dieser Arbeitsbereich lädt Blockchain-Daten von einem öffentlichen Block-Explorer, den {provider} betreibt. {provider} sieht deine IP-Adresse, dass du Map Your Sats nutzt, und jede Adresse und Transaktion der Wallets in diesem Arbeitsbereich. Deine Schlüssel, Beschriftungen, Handelsdaten und vertraulichen (verborgenen) Liquid-Beträge sieht {provider} nicht. Liquid-Gebühren und nicht verborgene Beträge sind auf der Blockchain öffentlich.',
  'Your workspace itself stays encrypted in this browser and is never sent to Privatopia.':
    'Der Arbeitsbereich selbst bleibt verschlüsselt in diesem Browser und wird nie an Privatopia gesendet.',
  'Disconnect stops every request to the public server for this workspace. Chain data already loaded stays in the workspace for offline analysis.':
    'Nach dem Trennen sendet dieser Arbeitsbereich keine Anfragen mehr an den öffentlichen Server. Bereits geladene Blockchain-Daten bleiben für die Offline-Analyse im Arbeitsbereich.',
  'Not connected': 'Nicht verbunden',
  'This site has no node of its own. Workspaces, derived addresses, labels, trades and imports stay encrypted in this browser and are never sent to Privatopia. Export an encrypted backup before clearing browser data.':
    'Diese Seite hat keinen eigenen Node. Arbeitsbereiche, abgeleitete Adressen, Beschriftungen, Handelsdaten und Importe bleiben verschlüsselt in diesem Browser und werden nie an Privatopia gesendet. Exportiere vor dem Löschen der Browserdaten eine verschlüsselte Sicherung.',
  'To load transactions, a workspace can ask a public block explorer. It does so only after you agree, separately for each workspace, and the server then sees your addresses. Until then lookups and wallet scans stay off. The demo workspace always stays offline, and price refreshes are off on this site.':
    'Um Transaktionen zu laden, kann ein Arbeitsbereich einen öffentlichen Block-Explorer fragen. Das geschieht erst, wenn du für diesen Arbeitsbereich zustimmst, und der Server sieht dann deine Adressen. Bis dahin bleiben Abfragen und Wallet-Scans aus. Der Demo-Arbeitsbereich bleibt immer offline, und Kursaktualisierungen gibt es auf dieser Seite nicht.',
  'The site itself still sees your IP address when you load it. For full privacy and live chain data from your own node, host Map Your Sats yourself.':
    'Beim Aufruf der Seite sieht der Server deine IP-Adresse. Für volle Privatsphäre und aktuelle Daten von deinem eigenen Node betreibe Map Your Sats selbst.',
  'This is the hosted version.': 'Dies ist die gehostete Version.',
  'Everything you enter stays encrypted in this browser and is never sent to Privatopia. Chain data comes from a public server, and only for workspaces where you agreed to that. Host Map Your Sats yourself for full privacy with your own node.':
    'Deine Eingaben bleiben verschlüsselt in diesem Browser und werden nie an Privatopia gesendet. Blockchain-Daten kommen von einem öffentlichen Server, und nur für Arbeitsbereiche, in denen du dem zugestimmt hast. Für volle Privatsphäre mit deinem eigenen Node betreibe Map Your Sats selbst.',

  // Banner and start page.
  'Privacy notice': 'Hinweis zur Privatsphäre',
  'Dismiss privacy notice': 'Hinweis zur Privatsphäre schließen',
  'Your workspace stays encrypted in this browser and is never sent to Privatopia. Loading chain data asks a public server, which sees your addresses. For full privacy, host Map Your Sats yourself.':
    'Dein Arbeitsbereich bleibt verschlüsselt in diesem Browser und wird nie an Privatopia gesendet. Zum Laden von Blockchain-Daten wird ein öffentlicher Server gefragt, der deine Adressen sieht. Für volle Privatsphäre betreibe Map Your Sats selbst.',
  'No account, nothing sent to Privatopia': 'Ohne Konto, nichts geht an Privatopia',
  'Nothing you enter is sent to Privatopia.': 'Deine Eingaben gehen nie an Privatopia.',
  'Addresses are derived in this browser. To load transactions, a workspace asks a public server only after you agree, and that server sees your addresses. For full privacy with your own node,':
    'Adressen werden in diesem Browser abgeleitet. Um Transaktionen zu laden, fragt ein Arbeitsbereich erst nach deiner Zustimmung einen öffentlichen Server, und dieser sieht deine Adressen. Für volle Privatsphäre mit deinem eigenen Node',

  // Routing: why a lookup does not run, and public server failures (fixed texts only).
  'Not connected: connect this workspace to a public server to load chain data.':
    'Nicht verbunden: Verbinde diesen Arbeitsbereich mit einem öffentlichen Server, um Blockchain-Daten zu laden.',
  'This lookup needs your own Map Your Sats installation with a Bitcoin node.':
    'Diese Abfrage braucht deine eigene Map-Your-Sats-Installation mit einem Bitcoin-Node.',
  'Finding spending transactions needs your own Map Your Sats installation.':
    'Ausgebende Transaktionen findest du nur mit deiner eigenen Map-Your-Sats-Installation.',
  'On the hosted site connection scans use loaded evidence only.':
    'Auf der gehosteten Seite nutzen Verbindungsscans nur bereits geladene Daten.',
  "Couldn't reach the public server.": 'Der öffentliche Server war nicht erreichbar.',
  'The public server asked to slow down. Try again later.':
    'Der öffentliche Server bittet um weniger Anfragen. Versuche es später noch einmal.',
  'The public server did not respond in time.':
    'Der öffentliche Server hat nicht rechtzeitig geantwortet.',
  'This address has more history than the hosted version loads.':
    'Diese Adresse hat mehr Verlauf, als die gehostete Version lädt.',
  'The public server sent a reply that could not be used.':
    'Der öffentliche Server hat eine unbrauchbare Antwort gesendet.',
  'The public server could not answer this lookup.':
    'Der öffentliche Server konnte diese Abfrage nicht beantworten.',
  'The public server sent data that does not match the request.':
    'Der öffentliche Server hat Daten gesendet, die nicht zur Anfrage passen.',
  'This workspace is not connected to a public server yet. After you add the wallet, the site asks whether it may load its chain data.':
    'Dieser Arbeitsbereich ist noch nicht mit einem öffentlichen Server verbunden. Nachdem du die Wallet hinzugefügt hast, fragt die Seite, ob sie ihre Blockchain-Daten laden darf.',
};
