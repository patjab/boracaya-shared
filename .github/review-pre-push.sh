#!/bin/sh
# adversarial-review: managed pre-push hook
#
# The review-record check before a push (patjab/boracaya-cdk#1913). The gate of
# record is the `review-record` check in CI; this hook says the same thing
# sooner, on the author's machine.
#
# One file, two uses.
#
# As git's pre-push hook it sits in git's own hooks directory, outside the
# checkout, and runs `verify --pre-push` with the engine the base branch
# carries: .adversarial-review/ as the first of origin/develop, origin/main and
# origin/master that has it, copied to a temporary directory for the run. The
# copy in the checked-out tree is never run, so the check is the same whichever
# branch is checked out.
#
# With `--install <ref>` it puts itself there. A session runs that when it
# starts (.claude/settings.json; AGENTS.md step 1 where that hook does not run):
#     git show <ref>:.github/review-pre-push.sh | sh -s -- --install <ref>
# What gets installed is this file as <ref> has it, not the checked-out copy.
# core.hooksPath is never set, and the value earlier setups wrote (.githooks)
# is cleared. A pre-push hook without the marker on line 2 is somebody else's
# and is left alone.

self=.github/review-pre-push.sh
engine=.adversarial-review
mark='# adversarial-review: managed pre-push hook'
ci='the review-record check in CI still applies'

install_hook() {
  ref=$1
  git rev-parse --show-toplevel >/dev/null 2>&1 || return 0
  if [ "$(git config --local --get core.hooksPath 2>/dev/null)" = .githooks ]; then
    git config --local --unset-all core.hooksPath &&
      echo "review hook: cleared core.hooksPath=.githooks, which an earlier setup wrote"
  fi
  other=$(git config --get core.hooksPath 2>/dev/null)
  if [ -n "$other" ]; then
    echo "review hook: not installed, core.hooksPath is set to $other; $ci"
    return 0
  fi
  want=$(git rev-parse --verify --quiet "$ref:$self" 2>/dev/null)
  if [ -z "$want" ]; then
    echo "review hook: not installed, $ref has no $self; $ci"
    return 0
  fi
  hooks=$(git rev-parse --git-path hooks) || return 0
  dest=$hooks/pre-push
  if [ -L "$dest" ] || [ -e "$dest" ]; then
    if [ -L "$dest" ] || ! grep -qxF "$mark" "$dest" 2>/dev/null; then
      echo "review hook: kept $dest, which this setup did not write; $ci"
      return 0
    fi
    if [ "$(git hash-object --no-filters "$dest" 2>/dev/null)" = "$want" ]; then
      [ -x "$dest" ] || chmod +x "$dest"
      return 0
    fi
  fi
  new=$dest.new.$$
  if mkdir -p "$hooks" && git cat-file blob "$want" >"$new" && grep -qxF "$mark" "$new" &&
    chmod +x "$new" && mv -f "$new" "$dest"; then
    echo "review hook: installed $dest from $ref"
  else
    rm -f "$new"
    echo "review hook: could not write $dest; $ci"
  fi
  return 0
}

pre_push() {
  git rev-parse --show-toplevel >/dev/null 2>&1 || exit 0
  ref=
  base=
  for r in origin/develop origin/main origin/master; do
    git rev-parse --verify --quiet "$r^{commit}" >/dev/null 2>&1 || continue
    base=$r
    if git cat-file -e "$r:$engine/adversarial_review.py" 2>/dev/null; then
      ref=$r
      break
    fi
  done
  if [ -z "$ref" ] && [ -n "$base" ]; then
    echo "pre-push: $base has no $engine/adversarial_review.py, so nothing is checked here; $ci" >&2
    exit 0
  fi
  if [ -z "$ref" ]; then
    # No base branch to take the engine from. A deletion, a tag and a protected
    # branch need no record (the engine's own rule); any other push is refused.
    while read -r _ours sha remote _theirs; do
      case $remote in
        refs/heads/main | refs/heads/master | refs/heads/develop) ;;
        refs/heads/*)
          case $sha in
            *[!0]*)
              echo "pre-push: refused. The review-record check runs the engine from origin/develop," >&2
              echo "origin/main or origin/master, and this clone has none of them. Fetch the branch this" >&2
              echo "change targets and push again. For develop (main likewise):" >&2
              echo "  git fetch origin develop:refs/remotes/origin/develop" >&2
              exit 1
              ;;
          esac
          ;;
      esac
    done
    exit 0
  fi
  py=
  for p in python3 python; do
    if command -v "$p" >/dev/null 2>&1; then
      py=$p
      break
    fi
  done
  if [ -z "$py" ]; then
    echo "pre-push: no python on PATH; $ci" >&2
    exit 0
  fi
  if ! tmp=$(mktemp -d 2>/dev/null) || [ ! -d "$tmp" ]; then
    echo "pre-push: refused. No temporary directory to run the review-record check from." >&2
    exit 1
  fi
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 1' HUP INT TERM
  # In a directory of its own, so the engine finds nothing beside itself but
  # the two files copied here.
  mkdir "$tmp/engine" || exit 1
  for f in adversarial_review.py review_config.py; do
    if ! git cat-file blob "$ref:$engine/$f" >"$tmp/engine/$f" 2>/dev/null; then
      echo "pre-push: refused. Could not read $engine/$f from $ref." >&2
      exit 1
    fi
  done
  "$py" -I "$tmp/engine/adversarial_review.py" verify --pre-push
  exit $?
}

case ${1-} in
  --install)
    if [ -z "${2-}" ]; then
      echo "usage: --install <ref>   (for example origin/develop)" >&2
      exit 2
    fi
    install_hook "$2"
    ;;
  *)
    pre_push
    ;;
esac
