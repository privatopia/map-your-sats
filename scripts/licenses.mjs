import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const lexicalCompare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const normalize = (text) =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const sections = [
  '# Third-party notices\n\nMap Your Sats application code is MIT-licensed. The following notices belong to installed runtime dependencies, locally served fonts and vendored data. Generated with `npm run licenses` from the lockfile and installed package license files. Research-only projects are not included because their source is not shipped.\n',
];
for (const [folder, pkg] of Object.entries(lock.packages).sort(([a], [b]) =>
  lexicalCompare(a, b),
)) {
  if (!folder || pkg.dev) continue;
  let names;
  try {
    names = await readdir(folder);
  } catch {
    continue;
  }
  const files = names
    .filter((n) => /^(licen[sc]e|copying|ofl)(\.|$)/i.test(n))
    .sort(lexicalCompare);
  if (!files.length) continue;
  sections.push(
    `## ${folder.replace(/^node_modules\//, '')} ${pkg.version}\n\nDeclared license: ${pkg.license ?? 'see notice below'}\n`,
  );
  for (const name of files) {
    const text = await readFile(path.join(folder, name), 'utf8');
    sections.push(`\n\`\`\`text\n${normalize(text)}\n\`\`\`\n`);
  }
}
// Font files served from the repository rather than installed from npm.
const localFonts = [
  {
    name: 'Work Sans 2.012',
    folder: 'src/App/Brand/fonts',
    license: 'OFL-1.1',
    source: 'https://github.com/weiweihuanghuang/Work-Sans',
  },
];
for (const font of localFonts) {
  const text = await readFile(path.join(font.folder, 'OFL.txt'), 'utf8');
  sections.push(
    `## ${font.name} (${font.folder})\n\nDeclared license: ${font.license}\nSource: ${font.source}\n`,
    `\n\`\`\`text\n${normalize(text)}\n\`\`\`\n`,
  );
}
// Code and data vendored into the repository, each with its notice beside it.
const localData = [
  {
    name: 'BTC-Tracker exchange CSV parsers',
    file: 'src/Core/Workspace/Trades/import/',
    notice: 'src/Core/Workspace/Trades/import/BTC-Tracker.LICENSE.txt',
    license: 'MIT',
    source: 'https://github.com/wilqq-the/BTC-Tracker',
  },
  {
    name: 'Kassiber assistant tool mechanisms',
    file: 'src/Core/Assistant/',
    notice: 'src/Core/Assistant/Kassiber.LICENSE.txt',
    license: 'MIT',
    source: 'https://github.com/bitcoinaustria/kassiber',
  },
  {
    name: 'BIP39 English wordlist',
    file: 'src/Core/Workspace/Wallets/bip39English.ts',
    notice: 'src/Core/Workspace/Wallets/bip39English.LICENSE.txt',
    license: 'MIT',
    source: 'https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt',
  },
];
for (const data of localData) {
  const text = await readFile(data.notice, 'utf8');
  sections.push(
    `## ${data.name} (${data.file})\n\nDeclared license: ${data.license}\nSource: ${data.source}\n`,
    `\n\`\`\`text\n${normalize(text)}\n\`\`\`\n`,
  );
}
await writeFile('THIRD_PARTY_NOTICES.md', sections.join('\n'));
console.log('Runtime dependency notices regenerated.');
