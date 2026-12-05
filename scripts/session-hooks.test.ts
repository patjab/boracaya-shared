// What an agent session is told to set up in a checkout of this repo (ops#195).
//
// Git reads its hooks from `.git/hooks`, which is not part of the checkout, and
// session setup here leaves that default in place: none of the files a session
// reads when it starts (the Claude settings and skills, AGENTS.md, CLAUDE.md,
// or a hooks directory if one is ever committed) names the `core.hooksPath`
// setting. The review record is checked by the `review-record` workflow.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Files directly inside `dir` (repo-relative), or none when it does not exist. */
function filesIn(dir: string): string[] {
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${dir}/${entry.name}`);
}

/** Every skill's instructions: `.claude/skills/<name>/SKILL.md`. */
function skills(): string[] {
  const dir = '.claude/skills';
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${dir}/${entry.name}/SKILL.md`)
    .filter((path) => existsSync(join(ROOT, path)));
}

const SESSION_FILES = ['.claude/settings.json', 'AGENTS.md', 'CLAUDE.md', ...skills(), ...filesIn('.githooks')];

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
  });

  it('leaves git reading its hooks from .git/hooks: no session file names core.hooksPath', () => {
    // Git config keys are case-insensitive, so the match is too.
    const naming = SESSION_FILES.filter((path) => /hookspath/i.test(readFileSync(join(ROOT, path), 'utf8')));
    expect(naming).toEqual([]);
  });
});
