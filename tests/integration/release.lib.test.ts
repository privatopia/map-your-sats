import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// The release implementation is plain Node.js so it can run before npm install.
// @ts-expect-error TypeScript does not infer declarations for the .mjs CLI library.
import * as releaseTool from '../../scripts/release/release.lib.mjs';

const {
  parseReleaseArgs,
  prepareChangelog,
  RELEASE_CONFIG,
  RELEASE_HELP,
  runReleaseCli,
  validateIndex,
  validatePreparedChangelog,
  releaseAssetNames,
  validateChecksums,
  validateReleaseMapping,
  waitForReleaseDraft,
} = releaseTool;

type Response = { stderr: string; status: number; stdout: string };
type Handler = (invocation: string, args: string[]) => Response | undefined;

const response = (stdout = '', status = 0, stderr = ''): Response => ({ stderr, status, stdout });
const pullHead = '2'.repeat(40);
const mergeCommit = '3'.repeat(40);
const tagOid = '4'.repeat(40);
const preparedChangelog =
  '# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-09-22\n\nRelease notes.\n';

/** Command responses for resuming v0.2.0 after its PR merged and the annotated tag was pushed.
 * `handler` answers first so a test can vary the tag, release and registry state. */
function resumeAfterMerge(directory: string, handler: Handler) {
  const commands: string[] = [];
  const runner = {
    run(command: string, args: string[]) {
      const invocation = [command, ...args].join(' ');
      commands.push(invocation);
      const handled = handler(invocation, args);
      if (handled) return handled;
      if (invocation === 'git rev-parse --show-toplevel') return response(directory);
      if (
        invocation === 'git remote get-url --all origin' ||
        invocation === 'git remote get-url --push --all origin'
      ) {
        return response('https://github.com/privatopia/map-your-sats.git\n');
      }
      if (
        invocation === 'gh repo view privatopia/map-your-sats --json nameWithOwner,defaultBranchRef'
      ) {
        return response(
          JSON.stringify({
            defaultBranchRef: { name: 'main' },
            nameWithOwner: RELEASE_CONFIG.repository,
          }),
        );
      }
      if (invocation === 'gh api repos/privatopia/map-your-sats/branches/main --method GET') {
        return response(JSON.stringify({ protected: true }));
      }
      if (invocation.startsWith('gh pr list ')) {
        return response(
          JSON.stringify([
            {
              baseRefName: 'main',
              headRefName: 'release/v0.2.0',
              headRefOid: pullHead,
              isDraft: false,
              mergeCommit: { oid: mergeCommit },
              mergedAt: '2026-09-22T10:00:00Z',
              number: 42,
              state: 'MERGED',
              url: 'https://github.com/privatopia/map-your-sats/pull/42',
            },
          ]),
        );
      }
      if (invocation === 'gh pr diff 42 --name-only --repo privatopia/map-your-sats') {
        return response('CHANGELOG.md\npackage.json\npackage-lock.json\n');
      }
      for (const commit of [pullHead, mergeCommit]) {
        if (invocation === `git show ${commit}:package.json`) {
          return response(JSON.stringify({ version: '0.2.0' }));
        }
        if (invocation === `git show ${commit}:package-lock.json`) {
          return response(
            JSON.stringify({ packages: { '': { version: '0.2.0' } }, version: '0.2.0' }),
          );
        }
        if (invocation === `git show ${commit}:CHANGELOG.md`) return response(preparedChangelog);
      }
      if (invocation === 'git show-ref --verify --quiet refs/tags/v0.2.0') return response();
      if (invocation === 'git ls-remote origin refs/tags/v0.2.0') {
        return response(`${tagOid}\trefs/tags/v0.2.0\n`);
      }
      if (invocation === 'git cat-file -t refs/tags/v0.2.0') return response('tag\n');
      if (invocation === 'git rev-parse v0.2.0^{commit}') return response(mergeCommit);
      if (invocation === 'git rev-parse refs/tags/v0.2.0') return response(tagOid);
      throw new Error(`Unexpected command: ${invocation}`);
    },
  };
  return { commands, runner };
}

/** Synthetic draft-release files whose SHA256SUMS matches until a test alters a file. */
function releaseFixture() {
  const names = releaseAssetNames('v0.2.0');
  const platforms = {
    'linux/amd64': `sha256:${'a'.repeat(64)}`,
    'linux/arm64': `sha256:${'b'.repeat(64)}`,
  };
  const index = `${JSON.stringify({
    mediaType: 'application/vnd.oci.image.index.v1+json',
    manifests: Object.entries(platforms).map(([platform, digest]) => {
      const [os, architecture] = platform.split('/');
      return {
        mediaType: 'application/vnd.oci.image.manifest.v1+json',
        digest,
        platform: { architecture, os },
      };
    }),
  })}\n`;
  const indexDigest = `sha256:${createHash('sha256').update(index).digest('hex')}`;
  const contents: Record<string, string> = {
    [names.mapping]: JSON.stringify({
      schemaVersion: 1,
      source: { commit: mergeCommit, tag: 'v0.2.0' },
      image: { name: RELEASE_CONFIG.image, indexDigest, platforms },
    }),
    [names.sourceArchive]: 'synthetic source archive',
  };
  contents[names.checksums] = [names.mapping, names.sourceArchive]
    .map((name) => `${createHash('sha256').update(contents[name]).digest('hex')}  ${name}\n`)
    .join('');
  return { contents, index, indexDigest, names };
}

/** Answers for a successful Release workflow whose draft carries the fixture files. */
function finishedRelease(assets: ReturnType<typeof releaseFixture>): Handler {
  return (invocation, args) => {
    if (invocation.startsWith('gh release view v0.2.0 ')) {
      return response(
        JSON.stringify({
          assets: Object.values(assets.names).map((name) => ({ name })),
          isDraft: true,
          isPrerelease: false,
          tagName: 'v0.2.0',
          url: 'https://github.com/privatopia/map-your-sats/releases/tag/v0.2.0',
        }),
      );
    }
    if (invocation.startsWith('gh release download v0.2.0 --pattern ')) {
      const name = args[4];
      writeFileSync(join(args[6], name), assets.contents[name]);
      return response();
    }
    if (
      invocation ===
      `docker buildx imagetools inspect ${RELEASE_CONFIG.image}@${assets.indexDigest} --raw`
    ) {
      return response(assets.index);
    }
    if (invocation.startsWith('gh attestation verify '))
      return response('Verification succeeded!\n');
    return undefined;
  };
}

/** The top-level jobs of a workflow file, keyed by job id, each with its indented body. */
function workflowJobs(workflow: string): Record<string, string> {
  const section = workflow.slice(workflow.indexOf('\njobs:\n') + '\njobs:\n'.length);
  const jobs: Record<string, string> = {};
  for (const part of section.split(/^(?= {2}[a-z][a-z0-9-]*:$)/m)) {
    const id = /^ {2}([a-z][a-z0-9-]*):$/m.exec(part)?.[1];
    if (id) jobs[id] = part;
  }
  return jobs;
}

describe('release library', () => {
  it('provides concise command help without repository access', async () => {
    const writes: string[] = [];
    const exitCode = await runReleaseCli(['--help'], {
      runner: {
        run() {
          throw new Error('help must not run commands');
        },
      },
      write: (message: string) => writes.push(message),
    });

    expect(exitCode).toBe(0);
    expect(writes).toEqual([RELEASE_HELP]);
    expect(RELEASE_HELP).toContain('abort <X.Y.Z>');
  });

  it('refuses to release from an unprotected default branch', async () => {
    const directory = '/synthetic/map-your-sats';
    const response = (stdout = '', status = 0, stderr = '') => ({ stderr, status, stdout });

    await expect(
      runReleaseCli(['0.2.0', '--dry-run'], {
        cwd: directory,
        runner: {
          run(command: string, args: string[]) {
            const invocation = [command, ...args].join(' ');
            if (invocation === 'git rev-parse --show-toplevel') return response(directory);
            if (
              invocation === 'git remote get-url --all origin' ||
              invocation === 'git remote get-url --push --all origin'
            ) {
              return response('https://github.com/privatopia/map-your-sats.git\n');
            }
            if (
              invocation ===
              'gh repo view privatopia/map-your-sats --json nameWithOwner,defaultBranchRef'
            ) {
              return response(
                JSON.stringify({
                  defaultBranchRef: { name: 'main' },
                  nameWithOwner: RELEASE_CONFIG.repository,
                }),
              );
            }
            if (invocation === 'gh api repos/privatopia/map-your-sats/branches/main --method GET') {
              return response(JSON.stringify({ protected: false }));
            }
            throw new Error(`Unexpected command: ${invocation}`);
          },
        },
      }),
    ).rejects.toThrow('GitHub default branch main must be protected.');
  });

  it.each([
    {
      fetchUrls: 'https://evilgithub.com/privatopia/map-your-sats.git\n',
      name: 'a lookalike fetch host',
      pushUrls: 'https://github.com/privatopia/map-your-sats.git\n',
    },
    {
      fetchUrls: 'https://github.com/privatopia/map-your-sats.git\n',
      name: 'an additional push destination',
      pushUrls:
        'git@github.com:privatopia/map-your-sats.git\ngit@evilgithub.com:privatopia/map-your-sats.git\n',
    },
  ])('refuses $name on origin', async ({ fetchUrls, pushUrls }) => {
    const directory = '/synthetic/map-your-sats';
    const response = (stdout = '', status = 0, stderr = '') => ({ stderr, status, stdout });

    await expect(
      runReleaseCli(['0.2.0', '--dry-run'], {
        cwd: directory,
        runner: {
          run(command: string, args: string[]) {
            const invocation = [command, ...args].join(' ');
            if (invocation === 'git rev-parse --show-toplevel') return response(directory);
            if (invocation === 'git remote get-url --all origin') return response(fetchUrls);
            if (invocation === 'git remote get-url --push --all origin') {
              return response(pushUrls);
            }
            throw new Error(`Unexpected command: ${invocation}`);
          },
        },
      }),
    ).rejects.toThrow(
      'Every Git remote origin URL must target github.com/privatopia/map-your-sats for fetch and push.',
    );
  });

  it('accepts stable and prerelease versions without build metadata', () => {
    expect(parseReleaseArgs(['1.2.3'])).toMatchObject({
      abort: false,
      prerelease: false,
      tag: 'v1.2.3',
    });
    expect(parseReleaseArgs(['abort', '1.2.3-rc.1', '--dry-run'])).toMatchObject({
      abort: true,
      dryRun: true,
      prerelease: true,
      tag: 'v1.2.3-rc.1',
    });
    expect(() => parseReleaseArgs(['v1.2.3'])).toThrow(/without a leading v/);
    expect(() => parseReleaseArgs(['1.2.3+build.1'])).toThrow(/build metadata/);
    expect(() => parseReleaseArgs(['1.2.3-01'])).toThrow(/SemVer/);
  });

  it('prepares the initial version and leaves a fresh Unreleased section', () => {
    const source = '# Changelog\n\n## [0.1.0] - Unreleased\n\nFirst release.\n';
    const result = prepareChangelog(source, '0.1.0', '2026-09-22');

    expect(result.changelog).toBe(
      '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] - 2026-09-22\n\nFirst release.\n',
    );
    expect(validatePreparedChangelog(result.changelog, '0.1.0')).toEqual({
      date: '2026-09-22',
      notes: 'First release.',
    });
  });

  it('moves future Unreleased notes into the requested version', () => {
    const source = [
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '- A new feature.',
      '',
      '## [0.1.0] - 2026-09-22',
      '',
      'First release.',
      '',
    ].join('\n');
    const result = prepareChangelog(source, '0.2.0', '2026-10-03');

    expect(result.changelog).toContain(
      '## [Unreleased]\n\n## [0.2.0] - 2026-10-03\n\n- A new feature.',
    );
    expect(result.notes).toBe('- A new feature.');
  });

  it('rejects empty or ambiguous changelog entries', () => {
    expect(() =>
      prepareChangelog('# Changelog\n\n## [Unreleased]\n', '0.2.0', '2026-10-03'),
    ).toThrow(/notes.*empty/);
    expect(() =>
      validatePreparedChangelog(
        '# Changelog\n\n## [Unreleased]\n\n## [Unreleased]\n\n## [0.2.0] - 2026-10-03\n\nNotes.\n',
        '0.2.0',
      ),
    ).toThrow(/exactly one fresh/);
    expect(() =>
      validatePreparedChangelog(
        '# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-02-30\n\nNotes.\n',
        '0.2.0',
      ),
    ).toThrow(/invalid UTC release date/);
  });

  it('validates the signed mapping against the immutable OCI index', () => {
    const manifests = {
      'linux/amd64': `sha256:${'a'.repeat(64)}`,
      'linux/arm64': `sha256:${'b'.repeat(64)}`,
    };
    const raw = `${JSON.stringify({
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: Object.entries(manifests).map(([platform, digest]) => {
        const [os, architecture] = platform.split('/');
        return {
          mediaType: 'application/vnd.oci.image.manifest.v1+json',
          digest,
          platform: { architecture, os },
        };
      }),
    })}\n`;
    const mapping = {
      schemaVersion: 1,
      source: { commit: '1'.repeat(40), tag: 'v1.2.3' },
      image: {
        name: RELEASE_CONFIG.image,
        indexDigest: `sha256:${createHash('sha256').update(raw).digest('hex')}`,
        platforms: manifests,
      },
    };

    expect(() =>
      validateReleaseMapping(mapping, {
        commit: '1'.repeat(40),
        image: RELEASE_CONFIG.image,
        tag: 'v1.2.3',
      }),
    ).not.toThrow();
    expect(() => validateIndex(raw, mapping)).not.toThrow();
    expect(() => validateIndex(raw.replace('linux', 'other'), mapping)).toThrow(/digest mismatch/);
  });

  it('accepts SHA256SUMS only when it lists exactly the release files with matching digests', () => {
    const names = releaseAssetNames('v1.2.3');
    const files = {
      [names.mapping]: Buffer.from('{"schemaVersion":1}\n'),
      [names.sourceArchive]: Buffer.from('archive bytes'),
    };
    const sum = (value: Buffer) => createHash('sha256').update(value).digest('hex');
    const manifest = Object.entries(files)
      .map(([name, value]) => `${sum(value)}  ${name}`)
      .join('\n');

    expect(() => validateChecksums(`${manifest}\n`, files)).not.toThrow();
    expect(() =>
      validateChecksums(manifest, { ...files, [names.sourceArchive]: Buffer.from('tampered') }),
    ).toThrow(`Checksum mismatch for ${names.sourceArchive}.`);
    expect(() => validateChecksums(manifest.split('\n')[0], files)).toThrow(/must list exactly/);
    expect(() => validateChecksums(`${manifest}\n${'0'.repeat(64)}  extra.bin`, files)).toThrow(
      /must list exactly/,
    );
    expect(() => validateChecksums('not a checksum line', files)).toThrow(
      'SHA256SUMS is malformed.',
    );
  });

  it('signs releases with GitHub artifact attestations instead of a maintainer key', async () => {
    const workflow = await readFile('.github/workflows/release.yml', 'utf8');
    const library = await readFile('scripts/release/release.lib.mjs', 'utf8');

    for (const source of [workflow, library]) {
      expect(source).not.toMatch(/\bgpg\b|GNUPG|FINGERPRINT|git verify-tag|\.asc\b/i);
    }
    // Every attestation uses a commit-pinned action and the jobs that call it may mint OIDC tokens.
    const attestSteps = workflow.match(/uses: actions\/attest@[a-f0-9]{40} # v\d+/g) ?? [];
    expect(attestSteps).toHaveLength(2);
    expect(workflow.match(/^ {6}id-token: write$/gm)).toHaveLength(2);
    expect(workflow.match(/^ {6}attestations: write$/gm)).toHaveLength(2);
    expect(workflow).toContain('push-to-registry: true');
    const names = releaseAssetNames('${{ github.ref_name }}');
    for (const name of Object.values(names)) {
      expect(workflow).toContain(`\${{ runner.temp }}/release-files/${name}`);
    }
    expect(RELEASE_CONFIG.signerWorkflow).toBe(
      `${RELEASE_CONFIG.repository}/.github/workflows/${RELEASE_CONFIG.releaseWorkflow}`,
    );
    // Published verification instructions pin the signer workflow and the release tag.
    expect(workflow).toContain('--signer-workflow %s --source-ref refs/tags/%s');
  });

  it('releases only reviewed default-branch commits after environment approval', async () => {
    const workflow = await readFile('.github/workflows/release.yml', 'utf8');
    const jobs = workflowJobs(workflow);
    expect(Object.keys(jobs)).toEqual(['verify', 'build-platform', 'publish', 'release']);

    // The tag must point into the protected default branch, checked against full history.
    expect(jobs.verify).toMatch(/^ {10}fetch-depth: 0$/m);
    expect(jobs.verify).toContain(
      "git fetch --no-tags --prune origin '+refs/heads/main:refs/remotes/origin/main'",
    );
    expect(jobs.verify).toContain(
      'git merge-base --is-ancestor "$commit" refs/remotes/origin/main',
    );

    // Tagging, attesting and drafting the release wait for the release environment's reviewers.
    for (const name of ['publish', 'release']) {
      expect(jobs[name]).toMatch(/^ {4}environment: release$/m);
    }
    for (const name of ['verify', 'build-platform']) {
      expect(jobs[name]).not.toMatch(/^ {4}environment:/m);
    }

    // Jobs that can write must not leave the checkout token in .git/config.
    for (const [name, body] of Object.entries(jobs)) {
      const writes = /^ {6}[a-z-]+: write$/m.test(body);
      const checkouts = body
        .split(/(?=^ {6}- uses: )/m)
        .filter((step) => step.includes('actions/checkout@'));
      for (const step of checkouts) {
        if (writes) expect(step, name).toMatch(/^ {10}persist-credentials: false$/m);
      }
      if (name === 'build-platform' || name === 'release') expect(checkouts).toHaveLength(1);
    }
  });

  it('waits for the tag workflow, watches it, then returns the draft release', async () => {
    const commit = '3'.repeat(40);
    const commands: string[] = [];
    const events: string[] = [];
    let releaseLookups = 0;
    let runLookups = 0;
    let sleeps = 0;
    const response = (stdout = '', status = 0, stderr = '') => ({ stderr, status, stdout });
    const draft = {
      assets: [{ name: 'map-your-sats-v0.2.0.release.json' }],
      isDraft: true,
      isPrerelease: false,
      tagName: 'v0.2.0',
      url: 'https://github.com/privatopia/map-your-sats/releases/tag/v0.2.0',
    };

    const release = await waitForReleaseDraft(
      {
        cwd: '/synthetic/map-your-sats',
        runner: {
          run(command: string, args: string[]) {
            const invocation = [command, ...args].join(' ');
            commands.push(invocation);
            if (invocation.startsWith('gh release view v0.2.0 ')) {
              releaseLookups += 1;
              return releaseLookups < 3
                ? response('', 1, 'release not found\n')
                : response(JSON.stringify(draft));
            }
            if (invocation.startsWith('gh run list ')) {
              runLookups += 1;
              if (runLookups === 1) return response('[]');
              const completed = runLookups >= 3;
              return response(
                JSON.stringify([
                  {
                    conclusion: completed ? 'success' : '',
                    databaseId: 123,
                    event: 'push',
                    headBranch: 'v0.2.0',
                    headSha: commit,
                    status: completed ? 'completed' : 'in_progress',
                    url: 'https://github.com/privatopia/map-your-sats/actions/runs/123',
                  },
                ]),
              );
            }
            if (
              invocation ===
              'gh run watch 123 --exit-status --compact --repo privatopia/map-your-sats'
            ) {
              return response();
            }
            throw new Error(`Unexpected command: ${invocation}`);
          },
        },
        sleep: async () => {
          sleeps += 1;
        },
      },
      { json: false, tag: 'v0.2.0', version: '0.2.0' },
      {
        add(_kind: string, message: string) {
          events.push(message);
        },
      },
      commit,
    );

    expect(release).toEqual(draft);
    expect(sleeps).toBeGreaterThan(0);
    expect(commands).toContain(
      'gh run watch 123 --exit-status --compact --repo privatopia/map-your-sats',
    );
    expect(events.join('\n')).toContain('Press Ctrl+C to stop watching');
  });

  it('requires a default-branch push check before tagging', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'map-your-sats-release-check-test-'));
    const pullHead = '2'.repeat(40);
    const mergeCommit = '3'.repeat(40);
    const branch = 'release/v0.2.0';
    const changelog =
      '# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-09-22\n\nRelease notes.\n';
    const response = (stdout = '', status = 0, stderr = '') => ({ stderr, status, stdout });
    try {
      await Promise.all([
        writeFile(join(directory, 'package.json'), JSON.stringify({ version: '0.2.0' })),
        writeFile(
          join(directory, 'package-lock.json'),
          JSON.stringify({ packages: { '': { version: '0.2.0' } }, version: '0.2.0' }),
        ),
        writeFile(join(directory, 'CHANGELOG.md'), changelog),
      ]);

      await expect(
        runReleaseCli(['0.2.0', '--dry-run'], {
          cwd: directory,
          isTTY: false,
          now: () => new Date('2026-09-22T12:00:00.000Z'),
          runner: {
            run(command: string, args: string[]) {
              const invocation = [command, ...args].join(' ');
              if (invocation === 'git rev-parse --show-toplevel') return response(directory);
              if (
                invocation === 'git remote get-url --all origin' ||
                invocation === 'git remote get-url --push --all origin'
              ) {
                return response('https://github.com/privatopia/map-your-sats.git\n');
              }
              if (
                invocation ===
                'gh repo view privatopia/map-your-sats --json nameWithOwner,defaultBranchRef'
              ) {
                return response(
                  JSON.stringify({
                    defaultBranchRef: { name: 'main' },
                    nameWithOwner: RELEASE_CONFIG.repository,
                  }),
                );
              }
              if (
                invocation === 'gh api repos/privatopia/map-your-sats/branches/main --method GET'
              ) {
                return response(JSON.stringify({ protected: true }));
              }
              if (invocation.startsWith('gh pr list ')) {
                return response(
                  JSON.stringify([
                    {
                      baseRefName: 'main',
                      headRefName: branch,
                      headRefOid: pullHead,
                      isDraft: false,
                      mergeCommit: { oid: mergeCommit },
                      mergedAt: '2026-09-22T10:00:00Z',
                      number: 42,
                      state: 'MERGED',
                      url: 'https://github.com/privatopia/map-your-sats/pull/42',
                    },
                  ]),
                );
              }
              if (invocation === 'gh pr diff 42 --name-only --repo privatopia/map-your-sats') {
                return response('CHANGELOG.md\npackage.json\npackage-lock.json\n');
              }
              if (invocation === `git show ${pullHead}:package.json`) {
                return response(JSON.stringify({ version: '0.2.0' }));
              }
              if (invocation === `git show ${pullHead}:package-lock.json`) {
                return response(
                  JSON.stringify({ packages: { '': { version: '0.2.0' } }, version: '0.2.0' }),
                );
              }
              if (invocation === `git show ${pullHead}:CHANGELOG.md`) return response(changelog);
              if (invocation === 'git show-ref --verify --quiet refs/tags/v0.2.0') {
                return response('', 1);
              }
              if (invocation === 'git ls-remote origin refs/tags/v0.2.0') return response();
              if (invocation === 'git branch --show-current') return response('main');
              if (invocation === 'git status --porcelain=v1 --untracked-files=all') {
                return response();
              }
              if (invocation === 'git rev-parse HEAD') return response(mergeCommit);
              if (invocation === 'git ls-remote origin refs/heads/main') {
                return response(`${mergeCommit}\trefs/heads/main\n`);
              }
              if (invocation === 'node scripts/release-check.mjs --tag v0.2.0') {
                return response();
              }
              if (
                invocation ===
                `gh run list --workflow check.yml --commit ${mergeCommit} --limit 20 --json databaseId,status,conclusion,headBranch,headSha,url,event --repo privatopia/map-your-sats`
              ) {
                return response(
                  JSON.stringify([
                    {
                      conclusion: 'success',
                      databaseId: 101,
                      event: 'pull_request',
                      headBranch: branch,
                      headSha: mergeCommit,
                      status: 'completed',
                      url: 'https://github.com/privatopia/map-your-sats/actions/runs/101',
                    },
                    {
                      conclusion: 'success',
                      databaseId: 102,
                      event: 'push',
                      headBranch: 'other-branch',
                      headSha: mergeCommit,
                      status: 'completed',
                      url: 'https://github.com/privatopia/map-your-sats/actions/runs/102',
                    },
                  ]),
                );
              }
              throw new Error(`Unexpected command: ${invocation}`);
            },
          },
          write: () => {},
        }),
      ).rejects.toThrow(`No Check workflow run exists for ${mergeCommit}.`);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('refuses a remote tag object that differs from the verified local tag', async () => {
    const localTagOid = '4'.repeat(40);
    const remoteTagOid = '5'.repeat(40);
    const { runner } = resumeAfterMerge('/synthetic/map-your-sats', (invocation) => {
      if (invocation === 'git ls-remote origin refs/tags/v0.2.0') {
        return response(`${remoteTagOid}\trefs/tags/v0.2.0\n`);
      }
      if (invocation === 'git rev-parse refs/tags/v0.2.0') return response(localTagOid);
      return undefined;
    });

    await expect(
      runReleaseCli(['0.2.0', '--dry-run'], {
        cwd: '/synthetic/map-your-sats',
        isTTY: false,
        runner,
        write: () => {},
      }),
    ).rejects.toThrow('The remote release tag does not match the verified local tag object.');
  });

  it('runs without a maintainer key and verifies checksums and attestations before publishing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'map-your-sats-release-finish-test-'));
    try {
      const assets = releaseFixture();
      const { commands, runner } = resumeAfterMerge(directory, finishedRelease(assets));

      const exitCode = await runReleaseCli(['0.2.0', '--json'], {
        cwd: directory,
        isTTY: false,
        now: () => new Date('2026-09-22T12:00:00.000Z'),
        runner,
        write: () => {},
      });

      expect(exitCode).toBe(0);
      const status = JSON.parse(
        await readFile(join(directory, 'artifacts', 'releases', 'v0.2.0', 'status.json'), 'utf8'),
      );
      // Publication waits for a human only after every file and the image index were verified.
      expect(status.status).toBe('awaiting-publication');
      const verified = commands
        .filter((invocation) => invocation.startsWith('gh attestation verify '))
        .map((invocation) => invocation.split(' ')[3]);
      expect(verified).toEqual([
        join(directory, 'artifacts', 'releases', 'v0.2.0', assets.names.mapping),
        join(directory, 'artifacts', 'releases', 'v0.2.0', assets.names.sourceArchive),
        join(directory, 'artifacts', 'releases', 'v0.2.0', assets.names.checksums),
        `oci://${RELEASE_CONFIG.image}@${assets.indexDigest}`,
      ]);
      for (const invocation of commands.filter((item) => item.startsWith('gh attestation'))) {
        expect(invocation).toMatch(
          ` --source-ref refs/tags/v0.2.0 --signer-workflow ${RELEASE_CONFIG.signerWorkflow} --repo ${RELEASE_CONFIG.repository}`,
        );
      }
      expect(commands.some((invocation) => /^gpg\b|git verify-tag/.test(invocation))).toBe(false);
      expect(commands).not.toContain(
        'gh release edit v0.2.0 --draft=false --repo privatopia/map-your-sats',
      );
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('stops before attestation checks or publication when a release file differs from SHA256SUMS', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'map-your-sats-release-tamper-test-'));
    try {
      const assets = releaseFixture();
      assets.contents[assets.names.sourceArchive] = 'substituted archive';
      const { commands, runner } = resumeAfterMerge(directory, finishedRelease(assets));

      await expect(
        runReleaseCli(['0.2.0'], {
          cwd: directory,
          isTTY: true,
          now: () => new Date('2026-09-22T12:00:00.000Z'),
          prompt: async () => 'y',
          runner,
          write: () => {},
        }),
      ).rejects.toThrow(`Checksum mismatch for ${assets.names.sourceArchive}.`);
      expect(commands.some((invocation) => invocation.startsWith('gh attestation'))).toBe(false);
      expect(commands.some((invocation) => invocation.startsWith('gh release edit'))).toBe(false);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('refuses to publish when a GitHub attestation does not verify', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'map-your-sats-release-attest-test-'));
    try {
      const assets = releaseFixture();
      const finish = finishedRelease(assets);
      const { commands, runner } = resumeAfterMerge(directory, (invocation, args) => {
        if (invocation.startsWith('gh attestation verify oci://')) {
          return response('', 1, 'no matching attestations found\n');
        }
        return finish(invocation, args);
      });

      await expect(
        runReleaseCli(['0.2.0'], {
          cwd: directory,
          isTTY: true,
          now: () => new Date('2026-09-22T12:00:00.000Z'),
          prompt: async () => 'y',
          runner,
          write: () => {},
        }),
      ).rejects.toThrow(/GitHub attestation for oci:\/\/.+ could not be verified/);
      expect(commands.some((invocation) => invocation.startsWith('gh release edit'))).toBe(false);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('keeps preparation dry-runs read-only through the command seam', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'map-your-sats-release-test-'));
    const commands: string[] = [];
    const writes: string[] = [];
    const commit = '1'.repeat(40);
    const response = (stdout = '', status = 0, stderr = '') => ({ stderr, status, stdout });
    try {
      await writeFile(
        join(directory, 'CHANGELOG.md'),
        '# Changelog\n\n## [0.1.0] - Unreleased\n\nFirst release.\n',
      );
      const exitCode = await runReleaseCli(['0.1.0', '--dry-run'], {
        cwd: directory,
        isTTY: false,
        now: () => new Date('2026-09-22T12:00:00.000Z'),
        prompt: () => {
          throw new Error('dry-run must not prompt');
        },
        runner: {
          run(command: string, args: string[]) {
            const invocation = [command, ...args].join(' ');
            commands.push(invocation);
            if (invocation === 'git rev-parse --show-toplevel') return response(directory);
            if (
              invocation === 'git remote get-url --all origin' ||
              invocation === 'git remote get-url --push --all origin'
            ) {
              return response('git@github.com:privatopia/map-your-sats.git\n');
            }
            if (
              invocation ===
              'gh repo view privatopia/map-your-sats --json nameWithOwner,defaultBranchRef'
            ) {
              return response(
                JSON.stringify({
                  defaultBranchRef: { name: 'main' },
                  nameWithOwner: RELEASE_CONFIG.repository,
                }),
              );
            }
            if (invocation === 'gh api repos/privatopia/map-your-sats/branches/main --method GET') {
              return response(JSON.stringify({ protected: true }));
            }
            if (invocation.startsWith('gh pr list ')) return response('[]');
            if (invocation.startsWith('gh release view v0.1.0 ')) {
              return response('', 1, 'release not found\n');
            }
            if (invocation === 'git branch --show-current') return response('main');
            if (invocation === 'git ls-remote origin refs/heads/main') {
              return response(`${commit}\trefs/heads/main`);
            }
            if (invocation === 'git ls-remote origin refs/heads/release/v0.1.0') {
              return response();
            }
            if (invocation === 'git ls-remote origin refs/tags/v0.1.0') {
              return response();
            }
            if (invocation === 'git status --porcelain=v1 --untracked-files=all') {
              return response();
            }
            if (invocation === 'git rev-parse HEAD') return response(commit);
            if (invocation === 'git show-ref --verify --quiet refs/heads/release/v0.1.0') {
              return response('', 1);
            }
            if (invocation === 'git show-ref --verify --quiet refs/tags/v0.1.0') {
              return response('', 1);
            }
            throw new Error(`Unexpected command: ${invocation}`);
          },
        },
        write: (message: string) => writes.push(message),
      });

      expect(exitCode).toBe(0);
      expect(commands.some((command) => command.includes(' fetch '))).toBe(false);
      expect(commands.some((command) => command.includes(' switch '))).toBe(false);
      expect(commands.some((command) => command.includes(' push '))).toBe(false);
      expect(writes.join('\n')).toContain('Release notes preview');
      const status = JSON.parse(
        await readFile(join(directory, 'artifacts/releases/v0.1.0/status.json'), 'utf8'),
      );
      expect(status.status).toBe('dry-run');
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('previews abort without closing the PR or deleting branches', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'map-your-sats-abort-test-'));
    const commands: string[] = [];
    const writes: string[] = [];
    const base = '1'.repeat(40);
    const head = '2'.repeat(40);
    const branch = 'release/v0.2.0';
    const response = (stdout = '', status = 0, stderr = '') => ({ stderr, status, stdout });
    try {
      const exitCode = await runReleaseCli(['abort', '0.2.0', '--dry-run'], {
        cwd: directory,
        isTTY: false,
        now: () => new Date('2026-09-22T12:00:00.000Z'),
        prompt: () => {
          throw new Error('dry-run must not prompt');
        },
        runner: {
          run(command: string, args: string[]) {
            const invocation = [command, ...args].join(' ');
            commands.push(invocation);
            if (invocation === 'git rev-parse --show-toplevel') return response(directory);
            if (
              invocation === 'git remote get-url --all origin' ||
              invocation === 'git remote get-url --push --all origin'
            ) {
              return response('https://github.com/privatopia/map-your-sats.git\n');
            }
            if (
              invocation ===
              'gh repo view privatopia/map-your-sats --json nameWithOwner,defaultBranchRef'
            ) {
              return response(
                JSON.stringify({
                  defaultBranchRef: { name: 'main' },
                  nameWithOwner: RELEASE_CONFIG.repository,
                }),
              );
            }
            if (invocation === 'gh api repos/privatopia/map-your-sats/branches/main --method GET') {
              return response(JSON.stringify({ protected: true }));
            }
            if (invocation === 'git status --porcelain=v1 --untracked-files=all') {
              return response();
            }
            if (invocation === 'git branch --show-current') return response(branch);
            if (invocation === 'git show-ref --verify --quiet refs/tags/v0.2.0') {
              return response('', 1);
            }
            if (invocation === 'git ls-remote origin refs/tags/v0.2.0') {
              return response();
            }
            if (invocation.startsWith('gh release view v0.2.0 ')) {
              return response('', 1, 'release not found\n');
            }
            if (invocation.startsWith('gh pr list ')) {
              return response(
                JSON.stringify([
                  {
                    baseRefName: 'main',
                    headRefName: branch,
                    headRefOid: head,
                    isDraft: true,
                    mergeCommit: null,
                    mergedAt: null,
                    number: 42,
                    state: 'OPEN',
                    url: 'https://github.com/privatopia/map-your-sats/pull/42',
                  },
                ]),
              );
            }
            if (invocation === 'gh pr diff 42 --name-only --repo privatopia/map-your-sats') {
              return response('CHANGELOG.md\npackage.json\npackage-lock.json\n');
            }
            if (invocation === `git show-ref --verify --quiet refs/heads/${branch}`) {
              return response();
            }
            if (invocation === `git ls-remote origin refs/heads/${branch}`) {
              return response(`${head}\trefs/heads/${branch}\n`);
            }
            if (invocation === 'git ls-remote origin refs/heads/main') {
              return response(`${base}\trefs/heads/main\n`);
            }
            if (invocation === `git rev-parse ${branch}`) return response(head);
            if (invocation === `git rev-parse origin/${branch}`) return response(head);
            if (invocation === `git diff --name-only ${base}...${head}`) {
              return response('CHANGELOG.md\npackage.json\npackage-lock.json\n');
            }
            if (invocation === 'git show-ref --verify --quiet refs/heads/main') {
              return response();
            }
            if (invocation === `git merge-base --is-ancestor main ${base}`) {
              return response();
            }
            throw new Error(`Unexpected command: ${invocation}`);
          },
        },
        write: (message: string) => writes.push(message),
      });

      expect(exitCode).toBe(0);
      expect(writes.join('\n')).toContain('Abort v0.2.0:');
      expect(commands.some((command) => command.startsWith('gh pr close '))).toBe(false);
      expect(commands.some((command) => command.includes(' push origin --delete '))).toBe(false);
      const status = JSON.parse(
        await readFile(join(directory, 'artifacts/releases/v0.2.0/status.json'), 'utf8'),
      );
      expect(status.status).toBe('dry-run');
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
