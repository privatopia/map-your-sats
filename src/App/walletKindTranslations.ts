/** German copy of adding multisig and address-list wallets, including the parser messages. */
export const walletKindTranslations: Record<string, string> = {
  // Multisig form
  'Multisig wallet': 'Multisig-Wallet',
  'Multisig descriptor or wallet file': 'Multisig-Deskriptor oder Wallet-Datei',
  'Paste a descriptor, a BSMS file, a Coldcard or BlueWallet vault export, a Caravan or Specter file, or Electrum cosigner keys. Only public keys are read; files with private keys or a recovery phrase are refused.':
    'Füge einen Deskriptor, eine BSMS-Datei, einen Coldcard- oder BlueWallet-Vault-Export, eine Caravan- oder Specter-Datei oder die Cosigner-Schlüssel aus Electrum ein. Gelesen werden nur öffentliche Schlüssel; Dateien mit privaten Schlüsseln oder einer Wiederherstellungsphrase werden abgelehnt.',
  'Signatures required': 'Benötigte Signaturen',
  'Choose…': 'Auswählen…',
  'Native SegWit multisig (P2WSH)': 'Native-SegWit-Multisig (P2WSH)',
  'Nested SegWit multisig (P2SH-P2WSH)': 'Nested-SegWit-Multisig (P2SH-P2WSH)',
  'Legacy multisig (P2SH)': 'Legacy-Multisig (P2SH)',
  'Wallet preview': 'Vorschau der Wallet',
  '{threshold} of {count} · {type}': '{threshold} von {count} · {type}',
  'keys in file order (multi)': 'Schlüssel in Dateireihenfolge (multi)',
  'no fingerprint': 'kein Fingerprint',
  'Compare these addresses with your wallet:': 'Vergleiche diese Adressen mit deiner Wallet:',
  Receive: 'Empfang',
  Change: 'Wechselgeld',
  'The first address in the file matches.': 'Die erste Adresse in der Datei stimmt überein.',
  'Clear the text': 'Text löschen',
  'Add multisig wallet': 'Multisig-Wallet hinzufügen',
  // Multisig notes
  'The keys end in /*. They were read as receive branch 0 and change branch 1; compare the first addresses with your wallet.':
    'Die Schlüssel enden auf /*. Sie wurden als Empfangszweig 0 und Wechselgeldzweig 1 gelesen; vergleiche die ersten Adressen mit deiner Wallet.',
  'Only the receive descriptor was given. Change addresses use the same keys with branch 1.':
    'Es wurde nur der Empfangs-Deskriptor angegeben. Wechselgeldadressen verwenden dieselben Schlüssel mit Zweig 1.',
  'A fingerprint or key path did not match its key and was left out. Addresses do not depend on it.':
    'Ein Fingerprint oder Schlüsselpfad passte nicht zu seinem Schlüssel und wurde weggelassen. Die Adressen hängen nicht davon ab.',
  'A key prefix names another script type than the descriptor. The descriptor was followed.':
    'Ein Schlüsselpräfix nennt einen anderen Skripttyp als der Deskriptor. Es gilt der Deskriptor.',
  'The file starts at a later address. Every address up to it is checked, and the gap limit counts from there.':
    'Die Datei beginnt bei einer späteren Adresse. Geprüft werden alle Adressen bis dorthin, und die Lückengrenze zählt ab dort.',
  // Multisig errors
  'The multisig wallet was not added: the text contains an extended private key. Export the watch-only file with public keys only.':
    'Die Multisig-Wallet wurde nicht hinzugefügt: Der Text enthält einen erweiterten privaten Schlüssel. Exportiere die Watch-only-Datei nur mit öffentlichen Schlüsseln.',
  'The multisig wallet was not added: the text contains a private key. Export the watch-only file with public keys only.':
    'Die Multisig-Wallet wurde nicht hinzugefügt: Der Text enthält einen privaten Schlüssel. Exportiere die Watch-only-Datei nur mit öffentlichen Schlüsseln.',
  'The multisig wallet was not added: the text contains a recovery phrase. Export the watch-only file with public keys only.':
    'Die Multisig-Wallet wurde nicht hinzugefügt: Der Text enthält eine Wiederherstellungsphrase. Exportiere die Watch-only-Datei nur mit öffentlichen Schlüsseln.',
  'The multisig wallet was not added: the text contains a bare 64-character key. Export the watch-only file with extended public keys.':
    'Die Multisig-Wallet wurde nicht hinzugefügt: Der Text enthält einen nackten Schlüssel aus 64 Zeichen. Exportiere die Watch-only-Datei mit erweiterten öffentlichen Schlüsseln.',
  'The multisig wallet was not added: the text is too long for a wallet file.':
    'Die Multisig-Wallet wurde nicht hinzugefügt: Der Text ist für eine Wallet-Datei zu lang.',
  'Paste a multisig descriptor or the contents of a multisig wallet file.':
    'Füge einen Multisig-Deskriptor oder den Inhalt einer Multisig-Wallet-Datei ein.',
  'This is not a multisig wallet file this app reads: a descriptor, BSMS, Coldcard or BlueWallet vault text, Caravan or Specter JSON.':
    'Das ist keine Multisig-Wallet-Datei, die diese App liest: Deskriptor, BSMS, Coldcard- oder BlueWallet-Vault-Text, Caravan- oder Specter-JSON.',
  'The descriptor checksum does not match. Copy the descriptor again in full.':
    'Die Prüfsumme des Deskriptors stimmt nicht. Kopiere den Deskriptor noch einmal vollständig.',
  'Only wsh(sortedmulti), sh(wsh(sortedmulti)), sh(sortedmulti) and their multi forms are supported.':
    'Unterstützt werden nur wsh(sortedmulti), sh(wsh(sortedmulti)), sh(sortedmulti) und ihre multi-Formen.',
  'Every cosigner must be an extended public key (xpub, Zpub and the like).':
    'Jeder Cosigner muss ein erweiterter öffentlicher Schlüssel sein (xpub, Zpub und ähnliche).',
  'A cosigner key belongs to another network than this workspace.':
    'Ein Cosigner-Schlüssel gehört zu einem anderen Netzwerk als dieser Workspace.',
  'A multisig wallet lists the same key twice.':
    'Eine Multisig-Wallet enthält denselben Schlüssel zweimal.',
  'Every cosigner key needs its address path, such as /<0;1>/* or /**.':
    'Jeder Cosigner-Schlüssel braucht seinen Adresspfad, etwa /<0;1>/* oder /**.',
  'A cosigner key uses an address path this app cannot follow. Supported: /<0;1>/*, /**, /*, /0/* and /1/*.':
    'Ein Cosigner-Schlüssel verwendet einen Adresspfad, dem diese App nicht folgen kann. Unterstützt: /<0;1>/*, /**, /*, /0/* und /1/*.',
  'The cosigner keys use different address paths.':
    'Die Cosigner-Schlüssel verwenden unterschiedliche Adresspfade.',
  'The number of required signatures must be between 1 and the number of keys.':
    'Die Zahl der benötigten Signaturen muss zwischen 1 und der Zahl der Schlüssel liegen.',
  'This script type holds fewer keys than the file lists.':
    'Dieser Skripttyp fasst weniger Schlüssel, als die Datei enthält.',
  'The descriptors in this text describe different wallets.':
    'Die Deskriptoren in diesem Text beschreiben verschiedene Wallets.',
  'The text holds a change descriptor but no receive descriptor.':
    'Der Text enthält einen Wechselgeld-Deskriptor, aber keinen Empfangs-Deskriptor.',
  'Only BSMS 1.0 records without encryption are supported.':
    'Unterstützt werden nur unverschlüsselte BSMS-1.0-Datensätze.',
  'The BSMS path restrictions are not /0/*,/1/* or No path restrictions.':
    'Die Pfadbeschränkung der BSMS-Datei ist weder /0/*,/1/* noch No path restrictions.',
  'The first address in the file does not match the keys. The file may be damaged or for another network.':
    'Die erste Adresse in der Datei passt nicht zu den Schlüsseln. Die Datei ist vielleicht beschädigt oder für ein anderes Netzwerk.',
  'The file does not say its script type (Format: P2WSH, P2SH-P2WSH or P2SH). Add the line or choose the type.':
    'Die Datei nennt ihren Skripttyp nicht (Format: P2WSH, P2SH-P2WSH oder P2SH). Ergänze die Zeile oder wähle den Typ.',
  'These are cosigner keys without a policy. Enter how many signatures the wallet requires.':
    'Das sind Cosigner-Schlüssel ohne Richtlinie. Gib an, wie viele Signaturen die Wallet benötigt.',
  'The keys name different script types (for example Ypub and Zpub).':
    'Die Schlüssel nennen verschiedene Skripttypen (zum Beispiel Ypub und Zpub).',
  'The file is for another network than this workspace.':
    'Die Datei ist für ein anderes Netzwerk als dieser Workspace.',
  'The file lists another number of keys than its policy says.':
    'Die Datei enthält eine andere Zahl von Schlüsseln, als ihre Richtlinie angibt.',
  "The file's starting address index must be a whole number from 0 to 4,000.":
    'Der Startindex der Adressen in der Datei muss eine ganze Zahl von 0 bis 4.000 sein.',
  // Address-list form
  Addresses: 'Adressen',
  'One address per line, addr(…) descriptors, or the address export of Sparrow or Specter. Only addresses are read; labels can be imported as BIP329 labels afterwards.':
    'Eine Adresse pro Zeile, addr(…)-Deskriptoren oder der Adressexport von Sparrow oder Specter. Gelesen werden nur Adressen; Labels lassen sich danach als BIP329-Labels importieren.',
  '{count} addresses found.': '{count} Adressen gefunden.',
  '{count} repeated.': '{count} doppelt.',
  '{count} entries were left out:': '{count} Einträge wurden ausgelassen:',
  'Line {line}: {reason}': 'Zeile {line}: {reason}',
  'Add address list': 'Adressliste hinzufügen',
  'not a Bitcoin address': 'keine Bitcoin-Adresse',
  'an address of another network': 'eine Adresse eines anderen Netzwerks',
  'descriptor checksum does not match': 'Prüfsumme des Deskriptors stimmt nicht',
  'an extended public key; add it as a wallet instead':
    'ein erweiterter öffentlicher Schlüssel; füge ihn stattdessen als Wallet hinzu',
  'only addr(...) descriptors can be part of an address list':
    'nur addr(...)-Deskriptoren können Teil einer Adressliste sein',
  'already in an address-list wallet': 'bereits in einer Adresslisten-Wallet',
  // Address-list errors
  'The address list was not added: the text contains an extended private key. Paste addresses only.':
    'Die Adressliste wurde nicht hinzugefügt: Der Text enthält einen erweiterten privaten Schlüssel. Füge nur Adressen ein.',
  'The address list was not added: the text contains a private key. Paste addresses only.':
    'Die Adressliste wurde nicht hinzugefügt: Der Text enthält einen privaten Schlüssel. Füge nur Adressen ein.',
  'The address list was not added: the text contains a recovery phrase. Paste addresses only.':
    'Die Adressliste wurde nicht hinzugefügt: Der Text enthält eine Wiederherstellungsphrase. Füge nur Adressen ein.',
  'The address list was not added: the text contains a bare 64-character key. Paste addresses only.':
    'Die Adressliste wurde nicht hinzugefügt: Der Text enthält einen nackten Schlüssel aus 64 Zeichen. Füge nur Adressen ein.',
  'The address list was not added: the text is too long.':
    'Die Adressliste wurde nicht hinzugefügt: Der Text ist zu lang.',
  'Paste at least one address.': 'Füge mindestens eine Adresse ein.',
  'The text contains no address of this network.':
    'Der Text enthält keine Adresse dieses Netzwerks.',
  'An address-list wallet holds at most 10,000 addresses.':
    'Eine Adresslisten-Wallet fasst höchstens 10.000 Adressen.',
  // Wallet dialog tabs and the wallet list
  Multisig: 'Multisig',
  'Multisig and address-list wallets': 'Multisig- und Adresslisten-Wallets',
  '{threshold} of {count} multisig': '{threshold}-von-{count}-Multisig',
  'Address list, {count} addresses': 'Adressliste, {count} Adressen',
  'Rename {name}': '{name} umbenennen',
  Rename: 'Umbenennen',
  'Scan incomplete': 'Scan unvollständig',
  'Coin check incomplete': 'Coin-Prüfung unvollständig',
  '1 address skipped: history exceeds the server limit':
    '1 Adresse übersprungen: Verlauf überschreitet das Serverlimit',
  '{count} addresses skipped: history exceeds the server limit':
    '{count} Adressen übersprungen: Verlauf überschreitet das Serverlimit',
  'The wallet scan failed.': 'Der Wallet-Scan ist fehlgeschlagen.',
  'Open the workspace to add a wallet.': 'Öffne den Workspace, um eine Wallet hinzuzufügen.',
  'That wallet is already in this workspace.': 'Diese Wallet ist bereits in diesem Workspace.',
  'That wallet ID is already in use.': 'Diese Wallet-ID ist bereits vergeben.',
  'An address of this list is already in another address list.':
    'Eine Adresse dieser Liste ist bereits in einer anderen Adressliste.',
  'Add a multisig descriptor in the Multisig tab.':
    'Füge einen Multisig-Deskriptor im Tab Multisig hinzu.',
};
