# Claude instructions

<!-- adversarial-review -->
## Adversarial review before every push (patjab/boracaya-cdk#1913)

Before pushing a feature branch, run the `adversarial-review` skill
(`.claude/skills/adversarial-review/SKILL.md`): a separate headless Claude
reviewer attacks the change, you answer every finding, and the engine commits
`.review/<patch-id>.json` when a final pass is clean. The pre-push hook and the
`review-record` CI check verify that record; the hook is installed when a
session starts, in git's own hooks directory, outside the checkout. The
reviewer follows the author's vendor (#1913): a Claude session's review runs
Claude, a Codex session's runs Codex. The exit codes are in the skill. Never
write `.review/` or edit `.adversarial-review/` yourself.
<!-- /adversarial-review -->
