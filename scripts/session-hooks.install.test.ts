// What the session-start command does, run (session-hooks.test.ts pins its
// text; this runs it). Each test makes a throwaway origin whose `main` carries
// this checkout's .github/review-pre-push.sh, clones it, and runs the
// SessionStart command .claude/settings.json ships, as a session would, in the
// clone. The outcomes: a newer script on origin is fetched before anything is
// installed; a fetch that fails, or hangs, is reported and the clone's own copy
// is installed; a core.hooksPath=.githooks that an earlier setup wrote is
// cleared when .githooks holds only that setup's hook, and kept (nothing
// installed) when it holds hooks of the repo's own.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = '.github/review-pre-push.sh';
const SCRIPT_TEXT = readFileSync(join(ROOT, SCRIPT), 'utf8');
const BASE_REF = 'refs/remotes/origin/main';
const INSTALLED = `review hook: installed .git/hooks/pre-push from ${BASE_REF}`;
const COULD_NOT_FETCH =
  'review hook: could not fetch main from origin within 30 seconds without a prompt; the check comes from' +
  ` ${BASE_REF} as last fetched, which may be out of date`;

/** The SessionStart command that installs the hook, exactly as .claude/settings.json has it. */
const SESSION_START = (() => {
  const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as {
    hooks?: { SessionStart?: { hooks?: { command?: string }[] }[] };
  };
  const commands = (settings.hooks?.SessionStart ?? [])
    .flatMap((entry) => (entry.hooks ?? []).map((hook) => hook.command ?? ''))
    .filter((command) => command.includes('--install'));
  expect(commands).toHaveLength(1);
  return commands[0];
})();

/** A pre-push hook that setups before ops#195 wrote to .githooks, byte for byte (one of the script's
 *  legacy_hook blobs; the first test checks it is). */
const LEGACY_PRE_PUSH =
  "#!/bin/sh\n# Adversarial review gate (patjab/boracaya-cdk#1913): a pushed feature branch\n# must carry .review/<patch-id>.json for exactly its diff. The Mission Control\n# review policy's record_check decides whether a missing record blocks\n# (`block`), warns (`report`) or is ignored (`off`). Installed by a Claude\n# session's SessionStart hook or AGENTS.md step 1 for Codex (git config\n# core.hooksPath .githooks); main,\n# develop and branch deletions are never checked.\nroot=$(git rev-parse --show-toplevel) || exit 0\nengine=\"$root/.adversarial-review/adversarial_review.py\"\n[ -f \"$engine\" ] || exit 0\nfor py in python3 python; do\n  if command -v \"$py\" >/dev/null 2>&1; then\n    exec \"$py\" -I \"$engine\" verify --pre-push\n  fi\ndone\necho \"pre-push: no python on PATH; the review-record check in CI still applies\" >&2\nexit 0\n";

let tmp: string;
let seed: string;
let origin: string;
let clone: string;
let env: NodeJS.ProcessEnv;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
}

/** Runs the session-start command in the clone; `command` overrides it (the hang test shortens its bound). */
function start(command = SESSION_START, extra: NodeJS.ProcessEnv = {}) {
  const began = Date.now();
  const out = spawnSync('sh', ['-c', command], {
    cwd: clone,
    env: { ...env, CLAUDE_PROJECT_DIR: clone, ...extra },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { stdout: out.stdout, status: out.status, seconds: (Date.now() - began) / 1000 };
}

/** Commits `files` on a new branch of the clone (not pushed) and checks it out. */
function commitInClone(branch: string, files: Record<string, string>) {
  git(clone, 'checkout', '-q', '-b', branch);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(clone, path, '..'), { recursive: true });
    writeFileSync(join(clone, path), text);
  }
  git(clone, 'add', '-A');
  git(clone, 'commit', '-q', '-m', branch);
}

/** Pushes a new version of the script to origin's main from the seed. */
function pushScript(text: string) {
  writeFileSync(join(seed, SCRIPT), text);
  git(seed, 'commit', '-q', '-am', 'script');
  git(seed, 'push', '-q', 'origin', 'main');
}

/** An `ssh` for GIT_SSH_COMMAND that runs the remote command here, after `before` (a sleep). */
function fakeSsh(before: string): string {
  const path = join(tmp, `ssh-${before.replace(/\W/g, '')}`);
  writeFileSync(path, `#!/bin/sh\n${before}\nwhile [ $# -gt 1 ]; do shift; done\nexec sh -c "$1"\n`);
  chmodSync(path, 0o755);
  return path;
}

const hook = () => join(clone, '.git', 'hooks', 'pre-push');
const hooksPath = () =>
  spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: clone, env, encoding: 'utf8' }).stdout.trim();

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'session-hooks-'));
  env = {
    PATH: process.env.PATH,
    HOME: tmp,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  seed = join(tmp, 'seed');
  origin = join(tmp, 'origin.git');
  clone = join(tmp, 'clone');
  mkdirSync(join(seed, '.github'), { recursive: true });
  git(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(seed, SCRIPT), SCRIPT_TEXT);
  writeFileSync(join(seed, 'app.txt'), 'x\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  git(seed, 'remote', 'add', 'origin', origin);
  git(seed, 'push', '-q', 'origin', 'main');
  git(tmp, 'clone', '-q', origin, clone);
  git(clone, 'config', 'commit.gpgsign', 'false');
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('the session-start command, run', () => {
  it('installs the script the base branch carries', () => {
    expect(execFileSync('git', ['hash-object', '--stdin'], { input: LEGACY_PRE_PUSH, encoding: 'utf8' }).trim()).toBe(
      '8b379a5329748c6830c35e87739e28ca20bbe061',
    );
    const out = start();
    expect(out.status).toBe(0);
    expect(out.stdout).toBe(`${INSTALLED}\n`);
    expect(readFileSync(hook(), 'utf8')).toBe(SCRIPT_TEXT);
    expect(hooksPath()).toBe('');
  });

  it('fetches the base before it installs: a newer script on origin is the one installed, however slow the fetch', () => {
    const newer = `${SCRIPT_TEXT}# a later version\n`;
    pushScript(newer);
    // The fetch takes three seconds; were the install not to wait for it, the clone's older copy would go in.
    git(clone, 'remote', 'set-url', 'origin', `localhost:${origin}`);
    const out = start(SESSION_START, { GIT_SSH_COMMAND: fakeSsh('sleep 3') });
    expect(out.stdout).toBe(`${INSTALLED}\n`);
    expect(out.seconds).toBeGreaterThanOrEqual(3);
    expect(readFileSync(hook(), 'utf8')).toBe(newer);
  }, 60_000);

  it('says when the fetch fails, and installs the copy the clone has', () => {
    pushScript(`${SCRIPT_TEXT}# never fetched\n`);
    renameSync(origin, join(tmp, 'gone.git'));
    const out = start();
    expect(out.stdout).toBe(`${COULD_NOT_FETCH}\n${INSTALLED}\n`);
    expect(readFileSync(hook(), 'utf8')).toBe(SCRIPT_TEXT);
  });

  it('stops a fetch that hangs, says so, and installs the copy the clone has', () => {
    git(clone, 'remote', 'set-url', 'origin', `localhost:${origin}`);
    // The transport hangs 40 s; the command's 30 s bound is cut to 2 s here. Without a bound the command waits
    // out the hang and fails the timing below.
    const quick = SESSION_START.replace('(sleep 30;', '(sleep 2;');
    expect(quick).not.toBe(SESSION_START);
    const out = start(quick, { GIT_SSH_COMMAND: fakeSsh('sleep 40') });
    expect(out.seconds).toBeLessThan(20);
    expect(out.stdout).toBe(`${COULD_NOT_FETCH}\n${INSTALLED}\n`);
    expect(readFileSync(hook(), 'utf8')).toBe(SCRIPT_TEXT);
  }, 60_000);

  it.each([
    ['only the hook an earlier setup wrote', { '.githooks/pre-push': LEGACY_PRE_PUSH }],
    ['a pre-push hook with the marker', { '.githooks/pre-push': '#!/bin/sh\n# adversarial-review: managed pre-push hook\n' }],
    ['no .githooks at all', {}],
  ])('clears a core.hooksPath=.githooks whose directory holds %s, and installs', (_name, files) => {
    commitInClone('old', { ...files, 'app.txt': 'y\n' });
    git(clone, 'config', 'core.hooksPath', '.githooks');
    const out = start();
    expect(out.stdout).toBe(`review hook: cleared core.hooksPath=.githooks, which an earlier setup wrote\n${INSTALLED}\n`);
    expect(hooksPath()).toBe('');
    expect(readFileSync(hook(), 'utf8')).toBe(SCRIPT_TEXT);
  });

  it.each([
    ['a pre-commit hook beside the old one', { 'pre-commit': '#!/bin/sh\nnpm run lint\n', 'pre-push': LEGACY_PRE_PUSH }, 'pre-commit'],
    ['a pre-push hook of its own', { 'pre-push': '#!/bin/sh\nnpm test\n' }, 'pre-push'],
    [
      'the old hook with a line the repo added',
      { 'pre-push': LEGACY_PRE_PUSH.replace('for py in', 'npm run lint || exit 1\nfor py in') },
      'pre-push',
    ],
  ])('keeps a core.hooksPath=.githooks whose directory holds %s, installs nothing, and says so', (_name, hooks, kept) => {
    commitInClone(
      'old',
      Object.fromEntries([...Object.entries(hooks).map(([name, text]) => [`.githooks/${name}`, text]), ['app.txt', 'y\n']]),
    );
    git(clone, 'config', 'core.hooksPath', '.githooks');
    const out = start();
    expect(out.stdout).toBe(
      `review hook: kept core.hooksPath=.githooks, whose directory holds hooks this setup did not write (${kept});` +
        ' not installed; the review-record check in CI still applies\n',
    );
    expect(hooksPath()).toBe('.githooks');
    expect(existsSync(hook())).toBe(false);
  });
});
