import assert from 'node:assert/strict';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { MAX_ENCRYPTED_FILE_BYTES } from '../src/Core/Workspace/Persistence';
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
const directives = new Map(
  HOSTED_CSP.split(';').map((directive) => {
    const [name, ...values] = directive.trim().split(/\s+/);
    return [name, values] as const;
  }),
);
assert.deepEqual(directives.get('default-src'), ["'none'"], 'default-src must be none.');
assert(
  ["'self'", "'none'"].includes(directives.get('connect-src')?.join(' ') ?? ''),
  "connect-src must be 'self' or 'none'.",
);
assert(!/unsafe-(?:inline|eval)|https?:|wss?:|\*/.test(HOSTED_CSP), 'CSP allows more than files.');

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

const linkHosts = new Set([
  // Links the visitor may choose to open, and XML or schema identifiers that are never fetched.
  'github.com',
  'privatopia.de',
  'opensource.org',
  'react.dev',
  'developer.bitcoin.org',
  'cseweb.ucsd.edu',
  'www.w3.org',
  'json-schema.org',
]);
const forbidden = [
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'sendBeacon',
  'RTCPeerConnection',
  'importScripts',
  'serviceWorker',
];
let workers = 0;
let fonts = 0;
for (const file of files) {
  const path = relative(file);
  if (extname(file) === '.js' || extname(file) === '.html') {
    const source = await readFile(file, 'utf8');
    assert(!source.includes('/api'), `${path} contains a backend /api path.`);
    for (const name of forbidden) assert(!source.includes(name), `${path} uses ${name}.`);
    assert(!/fetch\(\s*["'`](?:https?:)?\/\//.test(source), `${path} fetches another origin.`);
    for (const [, host] of source.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z]{2,})/gi))
      assert(linkHosts.has(host.toLowerCase()), `${path} names an unexpected host: ${host}`);
  }
  if (extname(file) === '.js') {
    const source = await readFile(file, 'utf8');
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
assert(fonts >= 2, 'Expected bundled fonts.');

// Cloudflare headers match the build policy.
const headers = await readFile(resolve(root, '_headers'), 'utf8');
assert.equal(headers, hostedHeadersFile(), '_headers differs from scripts/hostedSite.ts.');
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
  `Hosted site passed: ${files.length} files, ${references} references, ${workers} workers, ${fonts} fonts, demo ${Math.round(demoSize / 1024)} KiB. No /api paths or external connect targets.`,
);
