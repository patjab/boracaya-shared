#!/bin/sh
# adversarial-review: managed pre-push hook
#
# The review-record check before a push (patjab/boracaya-cdk#1913). The gate of
# record is the `review-record` check in CI; this hook says the same thing
# sooner, on the author's machine.
#
# One file, two uses.
#
# With `--install refs/remotes/origin/<base>` it puts itself in git's own hooks
# directory, outside the checkout, and records that ref as this clone's base
# (git config adversarial-review.base). A session runs that when it starts
# (.claude/settings.json; AGENTS.md step 1 where that hook does not run):
#     git show "$(git show-ref --verify --hash refs/remotes/origin/<base> 2>/dev/null)^{commit}:.github/review-pre-push.sh" |
#       sh -s -- --install refs/remotes/origin/<base>
# What gets installed is this file as that ref has it, not the checked-out copy.
# Only a full refs/remotes/origin/ name is taken, and it is looked up exactly
# (git show-ref --verify), there and in the command above, so a branch or a tag
# whose name looks like it is never read; without the ref nothing is read. core.hooksPath is never set, and the value earlier setups wrote
# (.githooks) is cleared. A pre-push hook without the marker on line 2 is
# somebody else's and is left alone.
#
# As git's pre-push hook it runs `verify --pre-push` with the engine
# (.adversarial-review/) of the recorded base and of no other ref, copied to a
# temporary directory for the run, and gives the engine that base's commit to
# diff against (ADVERSARIAL_REVIEW_BASE). The engine copy in the checked-out tree
# is never run. The review config (.github/codex-review.yml and its skip_paths)
# is still read from the working tree, so this local check is a pre-check; CI's
# review-record check, which reads the base's config, is the gate (cdk#2937).

self=.github/review-pre-push.sh
engine=.adversarial-review
mark='# adversarial-review: managed pre-push hook'
key=adversarial-review.base
ci='the review-record check in CI still applies'

# The commit that the full remote-tracking ref $1 names, looked up exactly; no
# output when $1 is not refs/remotes/origin/<branch> or this clone lacks it.
tip_of() {
  case ${1-} in
    refs/remotes/origin/[A-Za-z0-9]*) ;;
    *) return 0 ;;
  esac
  git check-ref-format "$1" || return 0
  oid=$(git show-ref --verify --hash -- "$1" 2>/dev/null) || return 0
  git rev-parse --verify --quiet "$oid^{commit}" 2>/dev/null
  return 0
}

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
  tip=$(tip_of "$ref")
  want=
  [ -n "$tip" ] && want=$(git rev-parse --verify --quiet "$tip:$self" 2>/dev/null)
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
  fi
  # The base first: a hook without one refuses every push that needs a record.
  if [ "$(git config --local --get "$key" 2>/dev/null)" != "$ref" ]; then
    if ! git config --local "$key" "$ref"; then
      echo "review hook: not installed, could not record $ref as this clone's base; $ci"
      return 0
    fi
    based=1
  fi
  if [ -f "$dest" ] && [ "$(git hash-object --no-filters "$dest" 2>/dev/null)" = "$want" ]; then
    [ -x "$dest" ] || chmod +x "$dest"
    [ -z "${based-}" ] || echo "review hook: pushes are now checked with the engine $ref carries"
    return 0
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

# The command a session runs at its start, for the base $1.
install_command() {
  echo "git show \"\$(git show-ref --verify --hash $1 2>/dev/null)^{commit}:$self\" | sh -s -- --install $1"
}

# Why there is no engine to run, and the command that fixes it.
no_base() {
  case ${1-} in
    refs/remotes/origin/[A-Za-z0-9]*)
      echo "pre-push: refused. The review-record check runs the engine $1 carries, and this" >&2
      echo "clone has no $1. Fetch it and push again:" >&2
      echo "  git fetch origin ${1#refs/remotes/origin/}:$1" >&2
      echo "If the remote is not called origin, rename it to origin, fetch, and install the check again:" >&2
      echo "  $(install_command "$1")" >&2
      ;;
    *)
      echo "pre-push: refused. This clone records no base branch to take the review-record" >&2
      echo "check's engine from (git config $key). Install the check for the branch this change" >&2
      echo "targets and push again. For develop (main likewise):" >&2
      echo "  $(install_command refs/remotes/origin/develop)" >&2
      ;;
  esac
}

pre_push() {
  git rev-parse --show-toplevel >/dev/null 2>&1 || exit 0
  base=$(git config --local --get "$key" 2>/dev/null)
  tip=$(tip_of "$base")
  if [ -z "$tip" ]; then
    # No base to take the engine from, and no other ref is tried. A deletion, a
    # tag and a protected branch need no record (the engine's own rule); any
    # other push is refused.
    while read -r _ours sha remote _theirs; do
      case $remote in
        refs/heads/main | refs/heads/master | refs/heads/develop) ;;
        refs/heads/*)
          case $sha in
            *[!0]*)
              no_base "$base"
              exit 1
              ;;
          esac
          ;;
      esac
    done
    exit 0
  fi
  if ! git cat-file -e "$tip:$engine/adversarial_review.py" 2>/dev/null; then
    echo "pre-push: $base has no $engine/adversarial_review.py, so nothing is checked here; $ci" >&2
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
    if ! git cat-file blob "$tip:$engine/$f" >"$tmp/engine/$f" 2>/dev/null; then
      echo "pre-push: refused. Could not read $engine/$f from $base." >&2
      exit 1
    fi
  done
  ADVERSARIAL_REVIEW_BASE=$tip "$py" -I "$tmp/engine/adversarial_review.py" verify --pre-push
  exit $?
}

case ${1-} in
  --install)
    case ${2-} in
      refs/remotes/origin/[A-Za-z0-9]*) install_hook "$2" ;;
      *)
        echo "usage: --install refs/remotes/origin/<base>   (the full name, for example refs/remotes/origin/develop)" >&2
        exit 2
        ;;
    esac
    ;;
  *)
    pre_push
    ;;
esac
