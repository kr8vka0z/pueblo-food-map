#!/usr/bin/env bash
# audit-fix.sh — the work of .github/workflows/security-fix.yml (daily): when dev's production
# dependencies fail the required "Dependency CVE Audit" check, patch what `bun audit fix` can patch
# in bun.lock, ship it as an auto-merging PR into dev, and keep ONE open issue while dev's own
# lockfile stays red. Tests: audit-fix.test.mjs.
# Env: GH_TOKEN (App token: push, PR, auto-merge), ISSUE_TOKEN (issues only), GITHUB_REPOSITORY.
#
# State machine ("gate" = scripts/security/audit-prod.mjs, the required check):
#   dev passes gate                                             -> nothing to ship; close stale PR/issue
#   dev fails gate, fix changes bun.lock AND gate now passes    -> ship a PR, arm auto-merge
#   dev fails gate, fix changes bun.lock but gate still fails   -> ship NOTHING (see below)
#   dev fails gate, nothing changes                             -> nothing to ship; open/update issue
# Whatever was open and is no longer wanted gets closed. The issue follows dev's OWN lockfile.
set -euo pipefail
: "${GH_TOKEN:?}" "${ISSUE_TOKEN:?}" "${GITHUB_REPOSITORY:?}"

MIN_RELEASE_AGE=259200 # 3 days in seconds (publish-then-yank / hijacked release buffer)
BRANCH=fix/security-advisories
TITLE='fix(deps): patch security advisories (automated)'
ISSUE_TITLE='Security check is failing and cannot be fixed automatically'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Both dev and post-fix checks go through audit-prod.mjs, the same gate CI runs (its ignore list of
# build-only advisories included), so this job never disagrees with the required check.
# Exit 0 = clean, 1 = high/critical prod advisories printed on stdout, 2 = audit error (red run).
audit_prod="$(cd "$(dirname "$0")" && pwd)/audit-prod.mjs"
run_gate() {
  local __var=$1 out rc=0
  out=$(node "$audit_prod") || rc=$?
  if [ "$rc" -eq 2 ] || { [ "$rc" -ne 0 ] && [ -z "$out" ]; }; then
    echo "bun audit failed without naming a high or critical package" >&2
    exit 1
  fi
  printf -v "$__var" '%s' "$out"
  return "$rc"
}

# Only a same-repo PR may ever be reused: `--head` matches the branch NAME, so a fork PR from a branch called
# like ours would otherwise be adopted and have auto-merge armed on it by the App token.
# Result "<number> <auto-merge already on?>", empty when none.
open=$(gh pr list --head "$BRANCH" --base dev --state open --json number,autoMergeRequest,isCrossRepository \
  --jq '[.[] | select(.isCrossRepository == false)][0] | select(.) | "\(.number) \(.autoMergeRequest != null)"')
pr=${open% *}
armed=${open#* }
pr_at_start=$pr

dev_list=
if run_gate dev_list; then
  gate_dev=true
else
  gate_dev=false
fi

changed=false
gate_fixed=$gate_dev
still=
held=

# Run `bun audit fix` only when dev's production gate is red: unlike npm's `--omit=dev`, Bun's
# `audit fix` also upgrades dev-only packages, so skipping it while prod is clean keeps build-tool
# updates in Monday's Dependabot PRs instead of churning them daily.
if ! $gate_dev; then
  cp bun.lock "$tmp/before.lock"
  # --lockfile-only --ignore-scripts: never install packages or run postinstall scripts beside a
  #   repo-write token.
  # --minimum-release-age=259200: never lock a version published in the last 3 days, because this
  #   PR merges with no human. Bun notes held-back packages on stdout/stderr; those lines go into
  #   the issue.
  # Exits 1 while any advisory stays unfixed (dev-only ones often do), so its exit code means nothing.
  bun audit fix --lockfile-only --ignore-scripts --minimum-release-age="$MIN_RELEASE_AGE" > "$tmp/fix.out" 2>&1 || true
  cat "$tmp/fix.out" >&2
  held=$(grep -i 'release-age' "$tmp/fix.out" || true)

  # One table row per lockfile package whose resolved version differs. bun.lock is JSONC (trailing
  # commas), so strip trailing commas outside string literals before JSON.parse.
  node -e '
    const fs = require("node:fs");
    const parse = (p) => JSON.parse(fs.readFileSync(p, "utf8").replace(/"(?:\\.|[^"\\])*"|,(\s*[}\]])/g, (m, c) => c ?? m)).packages ?? {};
    const ver = (entry) => {
      const s = Array.isArray(entry) ? String(entry[0] ?? "") : "";
      const i = s.lastIndexOf("@");
      return i > 0 ? s.slice(i + 1) : "";
    };
    const a = parse(process.argv[1]), b = parse(process.argv[2]);
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const va = ver(a[k]), vb = ver(b[k]);
      if (va !== vb) console.log(`| ${k} | ${va || "-"} | ${vb || "-"} |`);
    }
  ' "$tmp/before.lock" bun.lock > "$tmp/rows.md"

  [ ! -s "$tmp/rows.md" ] || changed=true
  if $changed; then
    if run_gate still; then
      gate_fixed=true
    else
      gate_fixed=false
    fi
  fi
fi

created=false stuck_pr=
if $changed && $gate_fixed; then
  [ "$(git status --porcelain)" = " M bun.lock" ] || {
    echo "Expected only bun.lock to change; got:" >&2; git status --porcelain >&2; exit 1; }
  # The push below carries a repo-write token, so prove it still goes to this repo.
  bash scripts/release/check-push-target.sh "$GITHUB_REPOSITORY"

  git config user.name "pueblo-release-bot"
  git config user.email "pueblo-release-bot@users.noreply.github.com"
  git switch -C "$BRANCH"
  git add bun.lock
  git commit -q -m "$TITLE"
  # One fixed branch, recreated from current dev each run: a stale or conflicted PR heals itself next run.
  git push -q --force origin "$BRANCH"

  if [ -z "$pr" ]; then
    {
      echo "Automated fix for known security advisories in production dependencies. Only \`bun.lock\` changed; \`package.json\` is unchanged."
      printf '\n| package | before | after |\n|---|---|---|\n'
      cat "$tmp/rows.md"
      printf '\nMade with `bun audit fix --lockfile-only --ignore-scripts --minimum-release-age=%s`.\n' "$MIN_RELEASE_AGE"
    } > "$tmp/body.md"
    pr=$(gh pr create --base dev --head "$BRANCH" --title "$TITLE" --body-file "$tmp/body.md")
    created=true armed=false
  fi
  stuck_pr=$pr_at_start # a PR that was already open yesterday and still has not merged
  # dev's ruleset requires four status checks, so --auto waits for green. Also armed on a PR left open by a
  # run that died between create and this call, or nobody would merge it. --match-head-commit: never merge
  # content this run did not just push.
  [ "$armed" = true ] || gh pr merge --auto --squash --match-head-commit "$(git rev-parse HEAD)" "$pr"
else
  # A fix that cannot turn the gate green is not shipped. While the check is red on dev, nothing can merge
  # unless that one PR makes it green, so a partial fix PR could never land, and a hand-made bump PR would
  # stay red on the in-range advisory: a deadlock.
  [ ! -f "$tmp/before.lock" ] || cp "$tmp/before.lock" bun.lock # also drops metadata-only churn
  reason='dev needs no automatic fix any more.'
  ! $changed || reason='this fix alone would not make the security check pass, so it could never merge (see the open issue).'
  [ -z "$pr" ] || gh pr close "$pr" --delete-branch --comment "Closing automatically: $reason"
fi

bot_issue=$(GH_TOKEN="$ISSUE_TOKEN" gh issue list --state open --limit 1000 --json number,title,author \
  | jq -r --arg t "$ISSUE_TITLE" '[.[] | select(.title == $t and .author.is_bot)][0].number // empty')
if $gate_dev; then
  [ -z "$bot_issue" ] || GH_TOKEN="$ISSUE_TOKEN" gh issue close "$bot_issue" --comment "The security check passes again, so this is closed."
elif $created; then
  : # dev is red but the fix PR is minutes from merging: not worth an issue
else
  {
    echo "The check that scans the packages our live site depends on for known security problems is failing on \`dev\`, and the daily fix job could not repair it. **Every pull request into \`dev\` is blocked until this is fixed.**"
    printf '\nWhat the check names:\n\n%s\n' "$dev_list"
    [ -z "$stuck_pr" ] || printf '\nThe fix pull request #%s has been open since an earlier run and has not merged, so its checks need a look.\n' "$stuck_pr"
    if $changed && ! $gate_fixed; then
      printf '\nThe automatic fixer can update these packages, but the job did not open a pull request because the check would still fail afterwards:\n\n| package | before | after |\n|---|---|---|\n%s\n\nStill failing after those updates:\n\n%s\n' "$(cat "$tmp/rows.md")" "$still"
    fi
    [ -z "$held" ] || printf '\nSome fixes were held back because the fixed version is less than 3 days old (a safety delay against hijacked releases). The job picks them up by itself once they are 3 days old. For an urgent hand fix, add `--minimum-release-age-excludes=<package>` to the commands below.\n\n```\n%s\n```\n' "$held"
    # Not said when a fix PR is merely stuck: then the cause is that PR's failing checks, not a pin.
    [ -n "$stuck_pr" ] || printf '\n%s\n' "The usual cause is a package pinned to an exact version in package.json, which the automatic fixer cannot touch. Monday's Dependabot version update normally bumps it."
    printf '\nTo fix it by hand, make both changes in ONE pull request into `dev`, from a new branch (never push to `%s`: the job owns it and overwrites it every run). `--exact` matters: without it Bun turns an exact pin into a range.\n\n```\nbun add --exact --lockfile-only --ignore-scripts <package>@<fixed version>\nbun audit fix --lockfile-only --ignore-scripts\n```\n' "$BRANCH"
    printf '\nLast checked: %s. This issue closes itself when the check passes again.\n' "$(date -u +%F)"
  } > "$tmp/issue.md"
  # Exit 0 on purpose: the issue is the signal; a red scheduled run every day would only spam failure emails.
  if [ -n "$bot_issue" ]; then
    GH_TOKEN="$ISSUE_TOKEN" gh issue edit "$bot_issue" --body-file "$tmp/issue.md"
  else
    GH_TOKEN="$ISSUE_TOKEN" gh issue create --title "$ISSUE_TITLE" --body-file "$tmp/issue.md"
  fi
fi
