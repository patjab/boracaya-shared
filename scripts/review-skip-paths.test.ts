// Which changes get a review round (cdk#2817).
//
// `.github/codex-review.yml` lists `skip_paths`: a change whose every file
// matches gets a record without a reviewer pass and no automatic round. The
// list names prose only - Markdown under docs/, READMEs and the licence - so the
// agent instructions (CLAUDE.md, AGENTS.md, .claude/) and the data files under
// docs/ that tools read are reviewed like code.
//
// No YAML parser (a dependency this repo does not carry): the config is a flat
// subset with the list inline, and the parse asserts it found it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CONFIG = readFileSync(new URL('../.github/codex-review.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function inlineList(key: string): string[] {
  const line = CONFIG.split('\n').find((l) => l.startsWith(`${key}:`));
  const items = line?.match(/^[a-z_]+:\s*\[(.*)\]\s*$/)?.[1];
  if (items === undefined) throw new Error(`no inline list "${key}" in .github/codex-review.yml`);
  return items.split(',').map((item) => item.trim().replace(/^(["'])(.*)\1$/, '$2'));
}

/**
 * The glob rules of the tools that read the list: a double star followed by a
 * slash spans zero or more directories, `*` and `?` stay in one path segment,
 * and the whole path must match. The record engine reads a pattern as written;
 * the PR-side readers also match a bare name at any depth (`bareNameAnyDepth`).
 */
function globRegex(pattern: string, bareNameAnyDepth: boolean): RegExp {
  let glob = pattern;
  if (bareNameAnyDepth && !glob.replace(/\/+$/, '').includes('/')) glob = `**/${glob}`;
  if (bareNameAnyDepth && glob.endsWith('/')) glob += '**';
  let out = '';
  for (let i = 0; i < glob.length; ) {
    if (glob.startsWith('**/', i)) {
      out += '(?:.*/)?';
      i += 3;
    } else if (glob.startsWith('**', i)) {
      out += '.*';
      i += 2;
    } else if (glob[i] === '*') {
      out += '[^/]*';
      i += 1;
    } else if (glob[i] === '?') {
      out += '[^/]';
      i += 1;
    } else {
      out += glob[i].replace(/[.*+?^${}()|[\]\\]/, '\\$&');
      i += 1;
    }
  }
  return new RegExp(`^${out}$`);
}

const SKIP = inlineList('skip_paths');
const READERS: [string, boolean][] = [
  ['the record engine', false],
  ['the PR-side readers', true],
];
const skipped = (path: string, bareNameAnyDepth: boolean) =>
  SKIP.some((pattern) => globRegex(pattern, bareNameAnyDepth).test(path));

describe('review scope', () => {
  it('skips named prose only', () => {
    expect(SKIP).toEqual(['README.md', 'docs/**/*.md', 'LICENSE']);
  });

  // The record engine, whose record the merge needs, reads README.md as the
  // root one only, so nothing under .claude/ is skipped there: a change to it
  // needs a reviewer pass. The PR-side readers match a bare name at any depth,
  // so for them README.md also covers a README under .claude/, and a change to
  // only such files gets no automatic Codex round. No pattern that skips the
  // root README.md can avoid that on the PR side.
  it.each(['.claude/README.md', '.claude/skills/adversarial-review/README.md'])(
    '%s is reviewed by the record engine',
    (path) => {
      expect(skipped(path, false)).toBe(false);
    },
  );

  it.each(['.claude/README.md', '.claude/skills/adversarial-review/README.md'])(
    '%s gets no automatic round from the PR-side readers (bare README.md)',
    (path) => {
      expect(skipped(path, true)).toBe(true);
    },
  );

  describe.each(READERS)('read by %s', (_reader, bareNameAnyDepth) => {
    it.each([
      'CLAUDE.md',
      'AGENTS.md',
      '.claude/settings.json',
      '.claude/skills/adversarial-review/SKILL.md',
      'docs/advisory-dispositions.json',
      'docs/setup.sh',
      '.github/codex-review.yml',
      'src/index.ts',
    ])('%s is reviewed', (path) => {
      expect(skipped(path, bareNameAnyDepth)).toBe(false);
    });

    it.each(['README.md', 'docs/tree-shaking.md', 'docs/guides/usage.md', 'LICENSE'])('%s is prose', (path) => {
      expect(skipped(path, bareNameAnyDepth)).toBe(true);
    });
  });
});
