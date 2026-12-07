#!/usr/bin/env python3
"""Claude Code PreToolUse hook: only the review engine writes `.review/` (cdk#1915).

A record in `.review/<patch-id>.json` is the claim "a reviewer of the author's
vendor passed exactly this diff". The engine writes and commits it; an author
agent writing one by hand would be forging the gate. This hook denies the
agent's own Write/Edit tools on `.review/`, and any shell command naming
`.review` that is not a plain read (cat, ls, jq, git show, ...) or an engine
call.

Its limit, stated plainly: a command that never names `.review` - a script
file, a patch file applied by path - cannot be judged from its text. The hook
closes the easy paths an agent cutting a corner would take; the record check in
CI and a sampled re-review are what make a forged record costly (cdk#1913).

It also denies git's `--output=<file>` in any git command, whatever the path
(cdk#2777): `git log`, `diff`, `show`, `blame` and the rest of that family
write their output there, so a command that reads as a read is a file write. A
redirect does the same in the open.
Its limit is the same: the words judged are the ones written. An expansion
that builds `git` or `--output` from state (a variable, `eval`, an alias, a
script file) cannot be judged from the text.

Wired in each caller's `.claude/settings.json`:
  "PreToolUse": [{"matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash",
                  "hooks": [{"type": "command",
                             "command": "python3 \\"$CLAUDE_PROJECT_DIR/.adversarial-review/claude_guard.py\\""}]}]
"""
from __future__ import annotations

import hashlib
import json
import os
import pathlib
import re
import shlex
import subprocess
import sys

sys.dont_write_bytecode = True

RECORD_DIR = ".review"
ENGINE_DIR = ".adversarial-review"
ENGINE = "adversarial_review.py"
FILE_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
# `.review` as a whole path segment wherever it appears - after `>`, `>>`,
# `1>`, `:` or anything else - but not inside a longer name (`.reviewers.md`,
# `.review-notes.md`). The old list of allowed preceding characters missed
# `>.review/x.json` (Jeongyeon r5 on codex-review#7).
# Case-insensitive: Windows and macOS filesystems open `.REVIEW/` as `.review/`
# (Jeongyeon r11 on #8).
MENTIONS = re.compile(r"(?<![\w.-])\.review(?![\w.-])", re.I)
# The engine directory, or the engine named anywhere: running or touching it is
# judged even when the command never spells `.review` (Jeongyeon r7 on #8).
ENGINE_MENTIONS = re.compile(r"(?<![\w.-])\.adversarial-review(?![\w.-])|adversarial_review\.py", re.I)
# Running the engine is the one way to write .review/: the command must BE an
# engine call. Judged on bash's own words (shlex, posix) rather than a regex,
# because every regex here eventually disagreed with bash about what runs
# (codex-review#8, Jeongyeon r3-r7): a quoted `REVIEW_MODEL='x python3 <engine> '`
# matched the pattern while bash ran the `cp` after it. The rules:
#   - one simple command: no operator, newline, `$`, backtick or redirection;
#   - leading VAR=value words only for ADVERSARIAL_REVIEW_BASE, REVIEW_MODEL,
#     REVIEW_EFFORT (never PATH, PYTHONPATH or a policy source: F10);
#   - then a system Python in isolated mode (`-I`), then exactly <project>/.adversarial-review/
#     adversarial_review.py - resolved, no `..`, no backslash (r3, r4, r5);
#   - and the engine directory committed and clean (engine_is_committed).
ENV_ALLOWED = ("ADVERSARIAL_REVIEW_BASE", "REVIEW_MODEL", "REVIEW_EFFORT")
PYTHON = re.compile(r"(?:/usr/bin/|/usr/local/bin/|/opt/homebrew/bin/)?python3?(?:\.\d+)?")
UNSAFE = re.compile(r"[\n\r`$;&|<>()]")


def words(cmd: str) -> list[str] | None:
    """The words bash would run for a simple command, or None when it is not one."""
    if UNSAFE.search(cmd):
        return None
    try:
        return shlex.split(cmd, posix=True)
    except ValueError:
        return None


def is_engine_call(cmd: str, project_dir: str, cwd: str | None = None) -> bool:
    """`cmd` runs the engine installed in this repo (.adversarial-review/), and nothing else."""
    argv = words(cmd)
    if not argv:
        return False
    i = 0
    while i < len(argv) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=.*", argv[i], re.S):
        if argv[i].split("=", 1)[0] not in ENV_ALLOWED:
            return False
        i += 1
    # `-I`, isolated mode, and nothing else between the interpreter and the
    # engine: without it Python runs user-site sitecustomize.py and .pth files,
    # and honours PYTHON* variables, before the byte-checked engine ever loads
    # (Jeongyeon r10 on #8). The engine puts its own directory on sys.path.
    if len(argv) < i + 3 or not PYTHON.fullmatch(argv[i]) or argv[i + 1] != "-I":
        return False
    raw = argv[i + 2]
    # No `..` at all: normpath folds `pivot/..` away lexically, but the kernel
    # follows a symlinked `pivot` first and lands somewhere else (Jeongyeon r4
    # on #8). No backslash: Windows path rules would split on it (r5).
    if "\\" in raw or ".." in raw.split("/") or not raw.endswith(ENGINE):
        return False
    script = os.path.normpath(os.path.join(cwd or project_dir, raw))
    engine = os.path.normpath(os.path.join(project_dir, ENGINE_DIR, ENGINE))
    # Resolved against the project's real directory, not the engine's own real
    # path: a symlinked .adversarial-review/ or engine file resolves elsewhere.
    trusted = os.path.join(os.path.realpath(project_dir), ENGINE_DIR, ENGINE)
    return script == engine and os.path.realpath(script) == trusted and engine_is_committed(project_dir)


def engine_is_committed(project_dir: str) -> bool:
    """Every file in the engine directory is byte-for-byte what HEAD commits, and
    nothing else is there (Jeongyeon r5, r7, r8 on #8).

    The path checks prove where the script is, not what it runs: an earlier
    command could rewrite it, or drop a module beside it that it imports. The
    files on disk are hashed and compared with HEAD's blobs directly - not
    through `git diff`, which `update-index --assume-unchanged/--skip-worktree`
    can blind - and the directory may hold no file HEAD lacks, tracked or not.
    A committed edit shows in the PR's diff and fails the CI record check.
    Fails closed when git cannot answer.
    """
    root = pathlib.Path(project_dir)
    try:
        # --no-replace-objects: a refs/replace/<HEAD> entry would otherwise
        # answer with a forged commit's tree (Jeongyeon r11 on #8).
        listing = subprocess.run(["git", "--no-replace-objects", "-C", project_dir, "ls-tree", "-r", "-z", "HEAD",
                                  "--", f"{ENGINE_DIR}/"],
                                 capture_output=True, text=True, timeout=10)
        if listing.returncode != 0:
            return False
        committed = {}
        for entry in filter(None, listing.stdout.split("\0")):
            meta, path = entry.split("\t", 1)
            committed[path] = meta.split()[2]
        if f"{ENGINE_DIR}/{ENGINE}" not in committed:
            return False
        on_disk = {p.relative_to(root).as_posix() for p in (root / ENGINE_DIR).rglob("*") if not p.is_dir()}
        if on_disk != set(committed):
            return False
        for path, blob in committed.items():
            if blob not in blob_ids((root / path).read_bytes()):
                return False
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return False
    return True


def blob_ids(data: bytes) -> set[str]:
    """Git's blob id for these bytes, as-is and with CRLF folded to LF (an autocrlf
    checkout). Computed here, not by `git hash-object`: a clean filter in the
    repo's .gitattributes could map tampered bytes onto the committed blob."""
    out = set()
    for body in (data, data.replace(b"\r\n", b"\n")):
        out.add(hashlib.sha1(b"blob %d\0" % len(body) + body).hexdigest())
    return out


# An ALLOWLIST, not a list of write commands: three rounds found writers the
# list lacked (`>.review`, then `git apply` - Jeongyeon r5, r7 on
# codex-review#7). Every shell segment that names .review must be one of these
# readers, with no redirection; anything else naming it is denied.
READERS = re.compile(r"^\s*(?:cat|ls|head|tail|wc|jq|grep|rg|stat|file|diff|sha256sum|md5sum|"
                     r"git\s+(?:show|log|diff|status|ls-files|blame|cat-file))\b[^<>`$()]*$")
# Reader flags that write or run something: git's --output=<file>, rg's
# --pre=<command> (local adversarial review F9). less/more are out of the list
# altogether (-o/-O write a log file).
WRITING_FLAGS = re.compile(r"(?:^|\s)--(?:output|pre|pre-glob)\b")
SEGMENTS = re.compile(r"\|\||&&|[;|&\n]")


# git's revision and diff commands (log, diff, show, blame, shortlog, rev-list,
# format-patch, ...) all take --output=<file> or --output <file> and write
# there (cdk#2777). git accepts no abbreviation of it (`--outp` is ambiguous
# with --output-indicator-*) and no short form: `-o` is not a diff option, and
# where a subcommand has one (format-patch, archive) it is that command's
# plain purpose. A flag built by expansion (`$X`, `$'...'`) is outside what a
# command's text shows.
GIT = re.compile(r"git(?:\.exe)?", re.I)
GIT_OUTPUT = re.compile(r"--output(?:=.*)?", re.S)
# A `$` that opens an ANSI-C or locale string; git_output reads those as plain quotes.
DOLLAR_QUOTE = re.compile(r"\$(?=['\"])")


def redirection(cmd: str, i: int, cur: list[str]) -> bool:
    """The `&` or `|` at cmd[i] is part of a redirection, not a command boundary:
    `2>&1`, `<&0`, `&>f`, `>|f` (Codex r8 on codex-review#43)."""
    after_angle = bool(cur) and cur[-1] in ("<", ">")
    return (cmd[i] in "&|" and after_angle) or (cmd[i] == "&" and cmd.startswith(">", i + 1))


def shell_words(seg: str) -> list[str]:
    """The words bash would pass, with redirection operators split off as words of
    their own: `git</dev/null diff` runs git (Codex r8 on codex-review#43). A
    redirection's target stays a word, so the guard may read `> --output=f` as the
    flag: more than bash runs, never less. An unclosed quote cannot be parsed, so
    the bare words are judged."""
    try:
        lex = shlex.shlex(seg, posix=True, punctuation_chars="<>&|")
        lex.whitespace_split, lex.commenters = True, ""
        return list(lex)
    except ValueError:
        return [w for w in re.split(r"[\s<>&|]+", dequoted(seg)) if w]


def simple_commands(cmd: str) -> list[str]:
    """`cmd` cut where bash starts another command: at an unquoted `;`, `&`, `|`,
    newline, parenthesis or backtick, except an `&` or `|` inside a redirection.
    Quote-aware, unlike SEGMENTS: a `;` inside `--format='a;b'` is part of the word.
    Continued lines are joined by the caller (git_output), not here."""
    out, cur, quote, i = [], [], "", 0
    while i < len(cmd):
        ch = cmd[i]
        if ch == "\\" and quote != "'" and i + 1 < len(cmd):
            cur.append(cmd[i:i + 2])
            i += 2
            continue
        if quote:
            quote = "" if ch == quote else quote
        elif ch in "'\"":
            quote = ch
        elif ch in ";&|\n()`" and not redirection(cmd, i, cur):
            out.append("".join(cur))
            cur = []
            i += 1
            continue
        cur.append(ch)
        i += 1
    return out + ["".join(cur)]


def substitutions(cmd: str) -> list[str]:
    """For each `$(` and backtick bash may expand in `cmd`, double-quoted ones
    included (`echo "$(git diff --output=f)"`, Codex r5 on codex-review#43), the
    text from just after it to the end of `cmd`. Before the first one the quoting
    is read as bash reads it, so a single-quoted `'$(...)'` is none. From the first
    one on, quoting is no longer trusted: inside a substitution bash starts a fresh
    quote context that only a full parse can follow (`"$(printf ')'; ...)"`,
    Codex r6; `"$(true)'$(git diff --output=f)"`, Codex r7), so every later `$(`
    and backtick counts, escaped or quoted. So the guard reads more than bash runs,
    never less. Not cut at a closing `)` or backtick: the rest of the line is split
    again by simple_commands. One flat list, so a nested substitution is a later
    entry and nothing recurses."""
    out, quote, i = [], "", 0
    while i < len(cmd):
        ch = cmd[i]
        if out:
            if cmd.startswith("$(", i):
                out.append(cmd[i + 2:])
                i += 2
                continue
            if ch == "`":
                out.append(cmd[i + 1:])
            i += 1
            continue
        if ch == "\\" and quote != "'" and i + 1 < len(cmd):
            i += 2
            continue
        if quote == "'":
            quote = "" if ch == "'" else quote
        elif ch == "'" and not quote:
            quote = "'"
        elif ch == '"':
            quote = "" if quote == '"' else '"'
        elif cmd.startswith("$(", i):
            out.append(cmd[i + 2:])
            i += 2
            continue
        elif ch == "`":
            out.append(cmd[i + 1:])
        i += 1
    return out


def continued(cmd: str) -> str:
    """`cmd` with each backslash-newline that bash drops removed, and only those:
    an unescaped backslash outside single quotes, `$'...'` and a `#` comment. In
    `echo x\\\\<newline>git diff \\<newline>--output=f` the first newline still ends
    `echo` and the second joins `--output=f` to git (Codex r9, r10 and r11 on
    codex-review#43). Inside a substitution bash starts a fresh quote context that
    this does not follow, so git_output judges two other readings beside it."""
    out: list[str] = []
    quote, i, n = "", 0, len(cmd)
    while i < n:
        ch = cmd[i]
        if quote in ("'", "$'"):
            if quote == "$'" and ch == "\\" and i + 1 < n:
                out.append(cmd[i:i + 2])
                i += 2
                continue
            quote = "" if ch == "'" else quote
        elif ch == "\\" and i + 1 < n:
            if cmd[i + 1] != "\n":
                out.append(cmd[i:i + 2])
            i += 2
            continue
        elif quote == '"':
            quote = "" if ch == '"' else quote
        elif ch == "'":
            quote = "$'" if out and out[-1] == "$" else "'"
        elif ch == '"':
            quote = '"'
        elif ch == "#" and (not out or (len(out[-1]) == 1 and out[-1] in " \t\n;&|()")):
            end = cmd.find("\n", i)
            end = n if end < 0 else end
            out.append(cmd[i:end])
            i = end
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def git_output(cmd: str) -> bool:
    """Some command in `cmd` runs git with --output. Judged on the words bash
    would pass: `git commit -m "... --output ..."` carries the flag inside one
    quoted word and is not one. A substitution's text is a command of its own,
    even inside double quotes. Three readings are judged, and any one finding git
    with --output is enough, so the guard reads more than bash runs, never less:
    the lines joined as bash joins them (continued()), the text as written, and the
    text with every backslash-newline dropped. The last two cover a quote that
    continued() pairs differently from bash inside a substitution. Each of those
    reads quoting across the whole text, so a quote that bash does not see (in a
    heredoc's body, Codex r12 on codex-review#43) could hide every later line; so
    the commands line_chains() reads from each line are judged on their own too."""
    readings = [continued(cmd), cmd, cmd.replace("\\\n", ""), *line_chains(cmd)]
    readings += [ansi_c_flattened(text) for text in readings]
    # `$'put'` and `$"put"` inside a word are `put` to bash; read as quotes,
    # `--out$'put'=f` is `--output=f` (approximate: escapes are kept as written).
    readings += [DOLLAR_QUOTE.sub("", text) for text in readings]
    # A substitution starts a fresh quote context, so its own ANSI-C strings are
    # flattened there too (`"$(: $'\\''; git diff --output=f # ')"`, Codex r15).
    return any(_runs_git_output(text)
               for whole in dict.fromkeys(readings)
               for text in [whole, *(t for sub in substitutions(whole) for t in (sub, ansi_c_flattened(sub)))])


def ansi_c_flattened(cmd: str) -> str:
    """`cmd` with each ANSI-C quoted string (`$'...'`, where a backslash escapes,
    `\\'` included) replaced by one plain word, `_`. The other readings take
    `$'\\''` for a single-quoted string that a later `'` closes, which swallows a
    command after it (`: $'\\''; git diff --output=f # '`, Codex r14 on
    codex-review#43). Quoting outside it is followed as bash reads it, so a `$'`
    inside '...' or "..." is not one. An unclosed one runs to the end."""
    out: list[str] = []
    quote, i, n = "", 0, len(cmd)
    while i < n:
        ch = cmd[i]
        if quote == "'":
            quote = "" if ch == "'" else quote
        elif ch == "\\" and i + 1 < n:
            out.append(cmd[i:i + 2])
            i += 2
            continue
        elif quote == '"':
            quote = "" if ch == '"' else quote
        elif cmd.startswith("$'", i):
            j = i + 2
            while j < n and cmd[j] != "'":
                j += 2 if cmd[j] == "\\" else 1
            out.append("_")
            i = j + 1
            continue
        elif ch in "'\"":
            quote = ch
        out.append(ch)
        i += 1
    return "".join(out)


CHAIN_BUDGET = 1 << 20    # characters line_chains() may build for one run of continued lines


def line_chains(cmd: str) -> list[str]:
    """Commands read from each physical line of `cmd`, from a fresh quote state.
    A line ending in an odd run of backslashes may be a continuation or not: not
    in a quoted heredoc delimiter or inside quotes (Codex r13 on codex-review#43).
    So both are read: a chain starts at every line, and from there joins the
    following lines while each ends in an odd run. A line after an even run, or
    after no backslash, is never joined to. Every start of a run builds its suffix,
    which is quadratic in the run; past CHAIN_BUDGET the run is read twice with its
    quotes removed, its lines joined as continued and as separate words, which reads
    more than bash runs, never less."""
    lines = cmd.split("\n")
    chains: list[str] = []
    i = 0
    while i < len(lines):
        j = i
        while j < len(lines) - 1 and (len(lines[j]) - len(lines[j].rstrip("\\"))) % 2:
            j += 1
        run = [line[:-1] for line in lines[i:j]] + [lines[j]]
        if sum(map(len, run)) * len(run) <= CHAIN_BUDGET:
            chains += ["".join(run[k:]) for k in range(len(run))]
        else:
            chains += [dequoted("".join(run)), dequoted(" ".join(run))]
        i = j + 1
    return chains


CASE = re.compile(r"case(?![\w-])")
WORDISH = re.compile(r"[\w-]")


def list_elements(cmd: str) -> list[str]:
    """`cmd` cut only at a `;`, `&`, `|` or newline that ends a command at the top
    level: outside quotes and outside every group (`$(...)`, `<(...)`, `>(...)`,
    a backtick, a subshell). A group's words, and the words around it, stay in
    one element, so `git diff <(true) --output=f` and `git diff $(true; true)
    --output=f` are one command with both words (Codex r16 on codex-review#43).
    Each group is read in a fresh quote context, as bash reads it. Only a cut
    can hide a word, so every doubt cuts nothing: a cut also needs every `(` and
    backtick counted, quoted or not, to be closed; and once a group holds what
    this does not follow (a `case`, a heredoc, a comment, `${`), nothing after
    it is cut."""
    out: list[str] = []
    start, quote, i, n = 0, "", 0, len(cmd)
    groups: list[tuple[str, str]] = []    # (closer, the quote it was opened in)
    parens = ticks = 0                    # every ( and backtick, quoted or not
    while i < n:
        ch = cmd[i]
        parens = max(0, parens + (ch == "(") - (ch == ")"))
        ticks += ch == "`"
        if quote == "'":
            quote = "" if ch == "'" else quote
        elif ch == "\\" and i + 1 < n:
            i += 2
            continue
        elif quote == "$'":
            quote = "" if ch == "'" else quote
        elif cmd.startswith("$(", i) or (not quote and ch == "("):
            j = i + 1 if ch == "$" else i
            parens += ch == "$"
            groups.append((")", quote))
            quote, i = "", j + 1
            continue
        elif ch == "`" and groups and groups[-1][0] == "`":
            quote = groups.pop()[1]
        elif ch == "`":
            groups.append(("`", quote))
            quote = ""
        elif quote == '"':
            quote = "" if ch == '"' else quote
        elif ch == ")" and groups and groups[-1][0] == ")":
            quote = groups.pop()[1]
        elif ch in "'\"":
            quote = "$'" if ch == "'" and i and cmd[i - 1] == "$" else ch
        elif groups and (cmd.startswith("<<", i) or cmd.startswith("${", i)
                         or (ch == "#" and (i == 0 or cmd[i - 1] in " \t\n;&|()"))
                         or (CASE.match(cmd, i) and (i == 0 or not WORDISH.match(cmd[i - 1])))):
            return out + [cmd[start:]]
        elif (ch in ";&|\n" and not groups and not parens and not ticks % 2
              and not redirection(cmd, i, list(cmd[start:i]))):
            out.append(cmd[start:i])
            start = i + 1
        i += 1
    return out + [cmd[start:]]


def _runs_git_output(cmd: str) -> bool:
    """A git word and an --output word in one command, its groups' words included:
    where bash's grammar puts a word inside the command is what every bypass so far
    hid in (Codex r6-r16 on codex-review#43), so the words of one list element are
    judged together. `git status && esbuild --output=x` is two commands and stays
    allowed; `(git status; esbuild --output=x)` is one element and is denied: more
    than bash runs, never less."""
    # Each line is read on its own as well: a quote or a `#` comment that this
    # reading pairs differently from bash must not hide the line after it.
    lines = cmd.split("\n")
    for text in [cmd] + (lines if len(lines) > 1 else []):
        for element in list_elements(text):
            argv = [w for seg in simple_commands(element) for w in shell_words(seg)]
            if (any(GIT.fullmatch(re.split(r"[\\/]", w)[-1]) for w in argv)
                    and any(GIT_OUTPUT.fullmatch(w) for w in argv)):
                return True
    return False


def dequoted(cmd: str) -> str:
    """The command with the quoting bash removes before it opens a path: `.re\\view`,
    `.re''view` and `".review"` all name .review (Jeongyeon r8 on #8)."""
    return re.sub(r"[\\'\"]", "", cmd)


def bash_denied(cmd: str, project_dir: str = ".", cwd: str | None = None) -> bool:
    plain = dequoted(cmd)
    if not any(rx.search(text) for rx in (MENTIONS, ENGINE_MENTIONS) for text in (cmd, plain)):
        return False
    if is_engine_call(cmd, os.path.abspath(project_dir), cwd):
        return False
    if "<<" in cmd or "`" in cmd or "$(" in cmd:
        return True  # heredocs and substitutions hide what they write
    # Outside a verified engine call, the record and engine directories may only be read.
    return any((MENTIONS.search(dequoted(seg)) or ENGINE_MENTIONS.search(dequoted(seg)))
               and (not READERS.match(seg) or WRITING_FLAGS.search(seg))
               for seg in SEGMENTS.split(cmd))


def denied(event: dict, project_dir: str) -> str | None:
    tool = event.get("tool_name", "")
    data = event.get("tool_input") or {}
    if tool in FILE_TOOLS:
        path = data.get("file_path") or data.get("notebook_path") or ""
        full = os.path.normpath(os.path.join(project_dir, path))
        # case-folded: `.REVIEW/x.json` is `.review/x.json` on Windows and macOS (Jeongyeon r11 on #8)
        rel = os.path.relpath(full, project_dir).replace("\\", "/").lower()
        if rel == ENGINE_DIR or rel.startswith(ENGINE_DIR + "/"):
            return (f"{rel} is the vendored review engine; it changes only through codex-review's install.py "
                    "(Jeongyeon r5 on codex-review#8).")
        if rel == RECORD_DIR or rel.startswith(RECORD_DIR + "/"):
            return (f"{rel} is written only by the adversarial review engine. Run the adversarial-review "
                    f"skill (python3 -I .adversarial-review/{ENGINE} round --vendor claude) instead.")
        return None
    if tool == "Bash":
        cmd = str(data.get("command", ""))
        if git_output(cmd):
            return ("git's --output=<file> writes a file from a command that reads as a read (cdk#2777). "
                    "Redirect instead - `git diff ... > file` - so the write is in the open.")
        if bash_denied(cmd, project_dir, event.get("cwd")):
            return ("this command writes under .review/, which only the adversarial review engine does. "
                    f"Run python3 -I .adversarial-review/{ENGINE} round --vendor claude instead.")
    return None


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except ValueError:
        return 0
    reason = denied(event, os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd") or os.getcwd())
    if reason:
        json.dump({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                          "permissionDecisionReason": reason}}, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
