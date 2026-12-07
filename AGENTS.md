# Agent instructions

<!-- adversarial-review -->
## Adversarial review before every push (patjab/boracaya-cdk#1913)

This repo's merge gate is a review record, `.review/<patch-id>.json`, written by
`.adversarial-review/adversarial_review.py` when a separate headless Codex
reviewer launched by that script has passed exactly this change. The
`review-record` CI check verifies it. The reviewer follows the author's vendor
(#1913): a Codex session's review runs Codex, a Claude session's runs Claude.
Before every push, and before you finish any task that changed code:

1. Once per clone, install the pre-push check (a Claude session does this
   itself when it starts):
   `(export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=true SSH_ASKPASS=true SSH_ASKPASS_REQUIRE=force GCM_INTERACTIVE=never; [ -n "${GIT_SSH_COMMAND-}${GIT_SSH-}$(git config core.sshCommand)" ] || export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10"; if command -v setsid >/dev/null 2>&1; then x=setsid; else x=; set -m 2>/dev/null; fi; $x git fetch -q --no-tags origin +refs/heads/main:refs/remotes/origin/main </dev/null >/dev/null 2>&1 & p=$!; (sleep 30; kill -- -$p 2>/dev/null || kill $p) </dev/null >/dev/null 2>&1 & w=$!; wait $p || echo "review hook: could not fetch main from origin within 30 seconds without a prompt; the check comes from refs/remotes/origin/main as last fetched, which may be out of date"; kill $w 2>/dev/null; true) && if h=$(git show-ref --verify --hash refs/remotes/origin/main 2>/dev/null) && s=$(git show "$h^{commit}:.github/review-pre-push.sh"); then printf '%s\n' "$s" | sh -s -- --install refs/remotes/origin/main; elif [ -z "$h" ]; then echo "review hook: not installed, this clone has no refs/remotes/origin/main (no remote called origin, or main never fetched from it); the review-record check in CI still applies"; else echo "review hook: not installed, refs/remotes/origin/main has no .github/review-pre-push.sh; the review-record check in CI still applies"; fi`.
   It fetches main from origin, then copies that script to git's own hooks
   directory, outside the checkout, where it verifies the record with the
   engine `refs/remotes/origin/main` carries. It prints a line when it
   installs, cannot fetch or cannot install; if it says `not installed`, tell
   the user (the `review-record` CI check still applies).
2. Commit your work (the reviewer reviews commits; a dirty tree is refused).
3. Run `python3 -I .adversarial-review/adversarial_review.py round --vendor codex`
   (it can take 10-30 minutes). Leave the checkout alone until it returns: a
   pass during which any file changed is refused.
4. Exit 0: done, the record is committed - include it in the change. Exit 10:
   answer every finding, then run the round again:
   - verify it first (about 1 in 12 findings is factually wrong);
   - real: fix it with a test, commit, `respond F3 --fixed <sha>`;
   - wrong: `respond F3 --rejected "<evidence>"` - the reviewer rules on it;
   - out of scope: `respond F3 --deferred "<issue>"`.

   Other exits:

   | exit | meaning | do |
   |---|---|---|
   | 4 | escalated: the reviewer upheld a rejection `max_exchanges` times | ask the user and record their call with `respond <id> --owner "<decision>"`; if no user can answer in this session, stop and report it in your summary. Never record an `--owner` decision the user did not give |
   | 5 | round cap reached without a clean final pass | stop and ask the user (or, if none can answer, report it in your summary) |
   | 2 | precondition (dirty tree, protected branch, bad config) | fix what it says |
   | 3 | the reviewer failed (CLI missing, timeout, bad output), or the checkout changed while it ran | retry once; then tell the user. If the message names changed paths, look at them first: put back what you edited, and tell the user about any change you did not make - never run, stage or commit it |
5. Never write `.review/` or edit `.adversarial-review/` yourself.

The reviewer model and effort come from the Mission Control review policy.
Environment setup script (internet is available there) - fetch it once so the
engine has it even if the task itself runs offline:

```bash
(export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=true SSH_ASKPASS=true SSH_ASKPASS_REQUIRE=force GCM_INTERACTIVE=never; [ -n "${GIT_SSH_COMMAND-}${GIT_SSH-}$(git config core.sshCommand)" ] || export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10"; if command -v setsid >/dev/null 2>&1; then x=setsid; else x=; set -m 2>/dev/null; fi; $x git fetch -q --no-tags origin +refs/heads/main:refs/remotes/origin/main </dev/null >/dev/null 2>&1 & p=$!; (sleep 30; kill -- -$p 2>/dev/null || kill $p) </dev/null >/dev/null 2>&1 & w=$!; wait $p || echo "review hook: could not fetch main from origin within 30 seconds without a prompt; the check comes from refs/remotes/origin/main as last fetched, which may be out of date"; kill $w 2>/dev/null; true) && if h=$(git show-ref --verify --hash refs/remotes/origin/main 2>/dev/null) && s=$(git show "$h^{commit}:.github/review-pre-push.sh"); then printf '%s\n' "$s" | sh -s -- --install refs/remotes/origin/main; elif [ -z "$h" ]; then echo "review hook: not installed, this clone has no refs/remotes/origin/main (no remote called origin, or main never fetched from it); the review-record check in CI still applies"; else echo "review hook: not installed, refs/remotes/origin/main has no .github/review-pre-push.sh; the review-record check in CI still applies"; fi
mkdir -p "$HOME/.adversarial-review"
sha=$(git ls-remote https://github.com/patjab/.github refs/heads/review-policy | cut -f1)
[ -n "$sha" ] && curl -fsSL "https://raw.githubusercontent.com/patjab/.github/$sha/review-policy.json" \
  -o "$HOME/.adversarial-review/review-policy.json" || true
```
<!-- /adversarial-review -->
