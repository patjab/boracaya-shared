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
# (.claude/settings.json; AGENTS.md step 1 where that hook does not run; the
# full command is install_command below): it fetches <base> from origin, or says
# the copy it has may be out of date, and then
#     h=$(git show-ref --verify --hash refs/remotes/origin/<base>) &&
#       git show "$h^{commit}:.github/review-pre-push.sh" | sh -s -- --install refs/remotes/origin/<base>
# or says the clone has no such ref, or that ref has no such script (cdk#2937). What gets installed is this
# file as that ref has it, not the checked-out copy. Each way the install can
# fail prints a line, which a session shows.
# Only a full refs/remotes/origin/ name is taken, and it is looked up exactly
# (git show-ref --verify), there and in the command above, so a branch or a tag
# whose name looks like it is never read; without the ref nothing is read. core.hooksPath is never set, and the value earlier setups wrote
# (.githooks) is cleared, unless the checkout's .githooks holds hooks besides
# the one they wrote: then it stays, nothing is installed, and the session is
# told. A pre-push hook without the marker on line 2 is somebody else's and is
# left alone.
#
# As git's pre-push hook it runs `verify --pre-push` with the engine
# (.adversarial-review/) of the recorded base and of no other ref, copied to a
# temporary directory for the run, and gives the engine that base's commit to
# diff against (ADVERSARIAL_REVIEW_BASE). The engine copy in the checked-out tree
# is never run, and the engine reads the review config (.github/codex-review.yml
# and its skip_paths) as that base has it, as CI's review-record check does
# (cdk#2937); so the check is the same whichever branch is checked out.

self=.github/review-pre-push.sh
engine=.adversarial-review
mark='# adversarial-review: managed pre-push hook'
key=adversarial-review.base
ci='the review-record check in CI still applies'

# Whether $1 is, byte for byte once its CRs are dropped, a pre-push hook that
# setups before ops#195 wrote to .githooks (git blob ids; install.py's
# LEGACY_HOOK_BLOBS). One with a line of the repo's own is the repo's.
legacy_hook() {
  case $(tr -d '\r' <"$1" | git hash-object --stdin 2>/dev/null) in
    43c64e03efdf20d6d8b49d077359737d4f49b4cf|584d582de5a6c66f78de6f9c713d4e2cce8889a4|8b379a5329748c6830c35e87739e28ca20bbe061) return 0 ;;
  esac
  return 1
}

# What the checkout's .githooks holds besides the pre-push hook earlier setups
# wrote there (an exact copy of that hook, or one with the marker): its names,
# space-separated; nothing when it holds nothing else or is not there.
githooks_others() {
  d=$(git rev-parse --show-toplevel)/.githooks
  if [ ! -d "$d" ]; then
    if [ -e "$d" ] || [ -L "$d" ]; then printf '%s ' .githooks; fi
    return 0
  fi
  for h in "$d"/* "$d"/.[!.]* "$d"/..?*; do
    [ -e "$h" ] || [ -L "$h" ] || continue
    if [ "${h##*/}" = pre-push ] && [ -f "$h" ] && [ ! -L "$h" ] && { grep -qxF "$mark" "$h" || legacy_hook "$h"; }; then
      continue
    fi
    printf '%s ' "${h##*/}"
  done
}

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
  if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
    echo "review hook: not installed, this is not a git checkout; $ci"
    return 0
  fi
  if [ "$(git config --local --get core.hooksPath 2>/dev/null)" = .githooks ]; then
    # Cleared only when that switches off no hook but the one earlier setups wrote.
    others=$(githooks_others)
    if [ -n "$others" ]; then
      echo "review hook: kept core.hooksPath=.githooks, whose directory holds hooks this setup did not write (${others% }); not installed; $ci"
      return 0
    fi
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
  if ! hooks=$(git rev-parse --git-path hooks); then
    echo "review hook: not installed, git names no hooks directory here; $ci"
    return 0
  fi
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
    echo "review hook: not installed, could not write $dest; $ci"
  fi
  return 0
}

# The command a session runs at its start, for the base $1 (install.py INSTALL).
install_command() {
  b=${1#refs/remotes/origin/}
  printf '%s\n' "(export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=true SSH_ASKPASS=true SSH_ASKPASS_REQUIRE=force GCM_INTERACTIVE=never; [ -n \"\${GIT_SSH_COMMAND-}\${GIT_SSH-}\$(git config core.sshCommand)\" ] || export GIT_SSH_COMMAND=\"ssh -o BatchMode=yes -o ConnectTimeout=10\"; if command -v setsid >/dev/null 2>&1; then x=setsid; else x=; set -m 2>/dev/null; fi; \$x git fetch -q --no-tags origin +refs/heads/$b:$1 </dev/null >/dev/null 2>&1 & p=\$!; (sleep 30; kill -- -\$p 2>/dev/null || kill \$p) </dev/null >/dev/null 2>&1 & w=\$!; wait \$p || echo \"review hook: could not fetch $b from origin within 30 seconds without a prompt; the check comes from $1 as last fetched, which may be out of date\"; kill \$w 2>/dev/null; true) && if h=\$(git show-ref --verify --hash $1 2>/dev/null) && s=\$(git show \"\$h^{commit}:$self\"); then printf '%s\\n' \"\$s\" | sh -s -- --install $1; elif [ -z \"\$h\" ]; then echo \"review hook: not installed, this clone has no $1 (no remote called origin, or $b never fetched from it); $ci\"; else echo \"review hook: not installed, $1 has no $self; $ci\"; fi"
}

# Why there is no engine to run, and the command that fixes it.
no_base() {
  case ${1-} in
    refs/remotes/origin/[A-Za-z0-9]*)
      echo "pre-push: refused. The review-record check runs the engine $1 carries, and this" >&2
      echo "clone has no $1. Fetch it and push again:" >&2
      echo "  git fetch origin ${1#refs/remotes/origin/}:$1" >&2
      echo "If the remote is not called origin, rename it to origin and install the check again:" >&2
      printf '  %s\n' "$(install_command "$1")" >&2
      ;;
    *)
      echo "pre-push: refused. This clone records no base branch to take the review-record" >&2
      echo "check's engine from (git config $key). Install the check for the branch this change" >&2
      echo "targets and push again. For develop (main likewise):" >&2
      printf '  %s\n' "$(install_command refs/remotes/origin/develop)" >&2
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
