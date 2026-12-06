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
// hooks directory by one exact command, which reads the script from the base
// branch's remote-tracking ref, named in full and resolved exactly: git's own
// lookup of `origin/main`, or even of `refs/remotes/origin/main`, also tries tags
// and local branches. The script itself is pinned to its git blob, the same in
// every repository that carries it. The review record is checked by the
// `review-record` workflow.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The branch pull requests here target, as the record check names it. */
const BASE_REF = 'refs/remotes/origin/main';
const SCRIPT = '.github/review-pre-push.sh';
// The ref is resolved exactly (`git show-ref --verify`): git's own lookup of a name also tries tags and
// local branches, and takes them when the tracking ref is missing. Without the ref nothing is read or run.
const INSTALL = `git show "$(git show-ref --verify --hash ${BASE_REF} 2>/dev/null)^{commit}:${SCRIPT}" | sh -s -- --install ${BASE_REF}`;
const SESSION_START = `cd "$CLAUDE_PROJECT_DIR" && ${INSTALL}`;
/** `git hash-object .github/review-pre-push.sh`: one blob in every repository that carries the script. */
const SCRIPT_BLOB = 'ef906789f2b1189026f05e955b6994083a386c10';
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
