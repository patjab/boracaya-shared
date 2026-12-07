// What an agent session is told to set up in a checkout of this repo (ops#195).
//
// Git reads its hooks from `.git/hooks`, which is not part of the checkout, so
// the hooks that run are never the ones of whichever branch is checked out.
// Session setup leaves that default in place: none of the files a session reads
// when it starts (every file under .claude/, any AGENTS.md or CLAUDE.md, .codex/,
// a hooks directory if one is ever committed, or a package.json script) names
// the `core.hooksPath` setting, and no package.json brings in a git-hook manager.
//
// The pre-push check is `.github/review-pre-push.sh`, installed into git's own
// hooks directory by one exact command, which first fetches the base branch from
// origin without a prompt (or says the copy it has may be out of date), then
// reads the script from the base branch's remote-tracking ref, named in full and
// resolved exactly: git's own lookup of `origin/main`, or even of
// `refs/remotes/origin/main`, also tries tags and local branches. The script
// itself is pinned to its git blob, the same in every repository that carries
// it. The review record is checked by the `review-record` workflow.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The branch pull requests here target, as the record check names it. */
const BASE = 'main';
const BASE_REF = `refs/remotes/origin/${BASE}`;
const SCRIPT = '.github/review-pre-push.sh';
const CI_APPLIES = 'the review-record check in CI still applies';
// The base is fetched first, with no prompt and within 30 seconds (codex-review local/install.py INSTALL);
// a failed fetch is reported and the copy the clone has is used. The ref is then resolved exactly
// (`git show-ref --verify`): git's own lookup of a name also tries tags and local branches, and takes them
// when the tracking ref is missing. Without the ref, or without the script on it, nothing is run and the
// command says why.
const INSTALL =
  '(export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=true SSH_ASKPASS=true SSH_ASKPASS_REQUIRE=force GCM_INTERACTIVE=never;' +
  ' [ -n "${GIT_SSH_COMMAND-}${GIT_SSH-}$(git config core.sshCommand)" ]' +
  ' || export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10";' +
  ' if command -v setsid >/dev/null 2>&1; then x=setsid; else x=; set -m 2>/dev/null; fi;' +
  ` $x git fetch -q --no-tags origin +refs/heads/${BASE}:${BASE_REF} </dev/null >/dev/null 2>&1` +
  ' & p=$!; (sleep 30; kill -- -$p 2>/dev/null || kill $p) </dev/null >/dev/null 2>&1 & w=$!;' +
  ` wait $p || echo "review hook: could not fetch ${BASE} from origin within 30 seconds without a prompt;` +
  ` the check comes from ${BASE_REF} as last fetched, which may be out of date"; kill $w 2>/dev/null; true)` +
  ` && if h=$(git show-ref --verify --hash ${BASE_REF} 2>/dev/null) && s=$(git show "$h^{commit}:${SCRIPT}");` +
  ` then printf '%s\\n' "$s" | sh -s -- --install ${BASE_REF};` +
  ` elif [ -z "$h" ]; then echo "review hook: not installed, this clone has no ${BASE_REF}` +
  ` (no remote called origin, or ${BASE} never fetched from it); ${CI_APPLIES}";` +
  ` else echo "review hook: not installed, ${BASE_REF} has no ${SCRIPT}; ${CI_APPLIES}"; fi`;
const SESSION_START = `cd "$CLAUDE_PROJECT_DIR" && ${INSTALL}`;
/** `git hash-object .github/review-pre-push.sh`: one blob in every repository that carries the script. */
const SCRIPT_BLOB = 'ed28dd3d56e6d0250e6197e82b83ea25739fc8f7';
/** `origin/<branch>` not preceded by `refs/remotes/`. */
const SHORT_REF = /(?<![\w/])origin\//;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** Tracked files a session reads, or runs from, when it starts. */
const TRACKED = git('ls-files', '-z')
  .split('\0')
  .filter((path) => path && existsSync(join(ROOT, path)));
const SESSION_FILES = TRACKED.filter(
  (path) =>
    path.startsWith('.claude/') ||
    /(^|\/)(AGENTS|CLAUDE)\.md$/.test(path) ||
    path.startsWith('.codex/') ||
    path.startsWith('.githooks/'),
);
const PACKAGES = TRACKED.filter((path) => /(^|\/)package\.json$/.test(path));

/** Every SessionStart command in .claude/settings.json. */
function sessionStartCommands(): string[] {
  const settings = JSON.parse(read('.claude/settings.json')) as {
    hooks?: { SessionStart?: { hooks?: { command?: string }[] }[] };
  };
  return (settings.hooks?.SessionStart ?? []).flatMap((entry) => (entry.hooks ?? []).map((hook) => hook.command ?? ''));
}

describe('session setup', () => {
  it('reads the files a session starts from', () => {
    expect(SESSION_FILES).toEqual(
      expect.arrayContaining([
        '.claude/settings.json',
        'AGENTS.md',
        'CLAUDE.md',
        '.claude/skills/adversarial-review/SKILL.md',
      ]),
    );
    expect(PACKAGES).toContain('package.json');
  });

  it('leaves git reading its hooks from .git/hooks: no session file names core.hooksPath', () => {
    // Git config keys are case-insensitive, so the match is too.
    const naming = SESSION_FILES.filter((path) => /hookspath/i.test(read(path)));
    const scripts = PACKAGES.filter((path) =>
      /hookspath/i.test(JSON.stringify((JSON.parse(read(path)) as { scripts?: unknown }).scripts ?? {})),
    );
    expect([...naming, ...scripts]).toEqual([]);
  });

  it('uses no git-hook manager, which would point core.hooksPath at the checkout', () => {
    // husky's `prepare` sets core.hooksPath to an in-tree directory without naming it; simple-git-hooks and
    // lefthook write hooks from the checked-out tree.
    const managers = PACKAGES.filter((path) => {
      const pkg = JSON.parse(read(path)) as { dependencies?: object; devDependencies?: object; optionalDependencies?: object; scripts?: object };
      const named = [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.scripts].map((part) =>
        JSON.stringify(part ?? {}),
      );
      return named.some((text) => /husky|simple-git-hooks|lefthook/i.test(text));
    });
    expect(managers).toEqual([]);
  });

  it('installs the pre-push check from the base branch named in full, by one exact command', () => {
    const commands = sessionStartCommands();
    expect(commands).toContain(SESSION_START);
    expect(commands.filter((command) => /pre-push|hooks/i.test(command))).toEqual([SESSION_START]);
    // AGENTS.md gives the same command twice (step 1 and the setup script) and names the script nowhere else.
    const agents = read('AGENTS.md');
    expect(agents.split(INSTALL).length - 1).toBe(2);
    expect(agents.split(INSTALL).join('')).not.toContain('review-pre-push');
  });

  it('names the base branch in full wherever the check is set up', () => {
    const lines = [...SESSION_FILES.map(read), read(SCRIPT)]
      .join('\n')
      .split('\n')
      .filter((line) => /review-pre-push|--install|adversarial-review\.base/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => SHORT_REF.test(line))).toEqual([]);
    expect(SHORT_REF.test(read(SCRIPT))).toBe(false);
  });

  it('carries the one pre-push script every repository shares', () => {
    expect(git('hash-object', '--', SCRIPT).trim()).toBe(SCRIPT_BLOB);
  });
});
