import assert from 'node:assert/strict';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { buildModeFor } from '../src/buildMode';
import { MAX_ENCRYPTED_FILE_BYTES } from '../src/Core/Workspace/Persistence';
import { checkHostedCsp, checkHostedScripts, checkProviderTable } from './hostedBundleRules';
import { HOSTED_CSP, HOSTED_DEMO_FILE, HOSTED_OUT_DIR, hostedHeadersFile } from './hostedSite';

// Inspects the emitted hosted site only: no server, browser or network requests.
const root = await realpath(resolve(process.argv[2] ?? HOSTED_OUT_DIR));
const entries = await readdir(root, { recursive: true, withFileTypes: true });
assert(
  !entries.some((entry) => entry.isSymbolicLink()),
  'The hosted site must not contain symlinks.',
);
const files = entries
  .filter((entry) => entry.isFile())
  .map((entry) => resolve(entry.parentPath, entry.name));
const emitted = new Set(files);
const relative = (file: string) => file.slice(root.length + 1).replaceAll('\\', '/');

// Policy in index.html: the exact build policy, ahead of every script.
const html = (await readFile(resolve(root, 'index.html'), 'utf8')).replaceAll('&#39;', "'");
const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
assert.equal(csp, HOSTED_CSP, 'index.html must carry the hosted Content-Security-Policy.');
assert(
  html.indexOf('Content-Security-Policy') < html.indexOf('<script'),
  'CSP must precede scripts.',
);
assert(
  html.includes('<meta name="referrer" content="no-referrer">'),
  'Referrer policy is missing.',
);
// The exact expected policy: 'self' plus the provider origins for connections, WebAssembly
// compilation for the Liquid library and nothing broader (see scripts/hostedBundleRules.ts).
checkProviderTable();
checkHostedCsp(csp);

// Every referenced file is emitted and stays on this origin.
const origin = 'https://hosted.invalid';
let references = 0;
function checkReference(reference: string, from = 'index.html') {
  if (reference.startsWith('data:')) return;
  const url = new URL(reference, `${origin}/${from}`);
  assert(url.origin === origin, `Reference leaves the site: ${reference}`);
  const file = resolve(root, decodeURIComponent(url.pathname.slice(1)));
  assert(file.startsWith(root + sep) && emitted.has(file), `Missing emitted file: ${reference}`);
  references++;
}
for (const [, reference] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) checkReference(reference);

const js = new Map<string, string>();
let workers = 0;
let fonts = 0;
for (const file of files) {
  const path = relative(file);
  assert(extname(file) !== '.html' || path === 'index.html', `Unexpected HTML file: ${path}`);
  if (extname(file) === '.js') {
    const source = await readFile(file, 'utf8');
    js.set(path, source);
    if (path.includes('.worker-')) workers++;
    for (const [, reference] of source.matchAll(/["'`](\/assets\/[^"'`\s]+)["'`]/g))
      checkReference(reference, path);
    for (const [, reference] of source.matchAll(/["'`](\.{1,2}\/[^"'`\s]+\.(?:js|css))["'`]/g))
      checkReference(reference, path);
  }
  if (extname(file) === '.css')
    for (const [, reference] of (await readFile(file, 'utf8')).matchAll(
      /url\(["']?([^"')]+)["']?\)/g,
    ))
      checkReference(reference, path);
  if (/\.woff2?$/.test(file)) fonts++;
}
assert(workers >= 3, 'Expected the workspace, label and scan workers.');

// Network rules for every script; the Liquid library and Esplora chunks get narrow exceptions.
const loadedScripts = [
  ...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g),
  ...html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g),
].map(([, reference]) => new URL(reference, `${origin}/`).pathname.slice(1));
assert(loadedScripts.length > 0, 'index.html loads no script.');
const chainAccess = buildModeFor(true).chainAccess;
const { liquidLibrary, esplora } = checkHostedScripts({
  js,
  // The policy itself was checked above; its provider origins are not a host the page names.
  html: html.replace(csp, ''),
  entries: loadedScripts,
  chainAccess,
});
assert(fonts >= 2, 'Expected bundled fonts.');

// Cloudflare headers match the build policy.
const headers = await readFile(resolve(root, '_headers'), 'utf8');
assert.equal(headers, hostedHeadersFile(), '_headers differs from scripts/hostedSite.ts.');
const headerPolicies = [...headers.matchAll(/Content-Security-Policy: (.+)/g)].map(([, v]) => v);
assert.deepEqual(
  headerPolicies,
  [`${csp}; frame-ancestors 'none'`],
  '_headers must carry the meta policy plus frame-ancestors, once.',
);
for (const header of [
  "frame-ancestors 'none'",
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: no-referrer',
  'Permissions-Policy:',
])
  assert(headers.includes(header), `_headers is missing ${header}`);

// The demo workspace is an encrypted export generated during the build.
const demo = resolve(root, HOSTED_DEMO_FILE);
assert(emitted.has(demo), `Missing ${HOSTED_DEMO_FILE}; run npm run build:hosted.`);
const demoSize = (await stat(demo)).size;
assert(demoSize > 0 && demoSize <= MAX_ENCRYPTED_FILE_BYTES, 'Demo workspace size is invalid.');
const envelope = JSON.parse(await readFile(demo, 'utf8')) as Record<string, unknown>;
assert(
  envelope.format === 'chaingraph-workspace' && typeof envelope.ciphertext === 'string',
  'Demo workspace is not an encrypted workspace export.',
);

console.log(
  `Hosted site passed: ${files.length} files, ${references} references, ${workers} workers, ${fonts} fonts, demo ${Math.round(demoSize / 1024)} KiB. Chain access ${chainAccess}; Liquid library ${liquidLibrary}; Esplora chunk ${esplora ?? 'none'}. No other outside hosts or /api paths.`,
);
