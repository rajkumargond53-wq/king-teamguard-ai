#!/bin/sh
# Optional CI gate: connected release evidence for a TeamGuard Decision Passport, with the existing offline verifier.
#
# Needs only Node.js. No network call, no Atlassian scope, account or token, no paid service; it never talks to Jira or to a
# CI provider, and it changes no repository. It fails (exit 1) unless the evidence record is intact, bound to THIS Passport
# and YOUR tenant, fresh, signed by a key in YOUR trust store, consistent with the commit you pass, and meets the policy.
# Usage errors exit 64. Anything the verifier cannot establish fails: there is no "pass on error".
#
#   tools/ci/verify-release-evidence.sh <release-evidence.json> <passport.json> <trust-store.json> <tenant-id> <commit> [more king-verify evidence options]
#
# Pass the commit your CI is actually building (for example "$GITHUB_SHA"), so the commit is checked here, not just claimed.
# Useful extra options: --expect-repository owner/name, --expect-environment staging, --require build,deployment,approval,
# --min-approvals 2, --max-age-hours 24, --previous <the record the decision was accepted on>.
# A trusted signature shows who vouches for the record. It does not show that the build ran or the approval was given.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
dist="$here/../../verifier/dist"
if [ "$#" -lt 5 ]; then
  echo "usage: $0 <release-evidence.json> <passport.json> <trust-store.json> <tenant-id> <commit> [options]" >&2
  exit 64
fi
evidence=$1; passport=$2; trust=$3; tenant=$4; commit=$5; shift 5
# 1. The verifier itself must match its pinned checksums (shasum on macOS, sha256sum on Linux).
if command -v sha256sum >/dev/null 2>&1; then check="sha256sum -c --quiet"; else check="shasum -a 256 -c --quiet"; fi
(cd "$dist" && $check SHA256SUMS) || { echo "verifier checksum mismatch: refusing to verify" >&2; exit 1; }
# 2. The check. Its exit code decides; the JSON report is then read again as defence in depth.
report=$(mktemp)
trap 'rm -f "$report"' EXIT
status=0
node "$dist/king-verify.mjs" evidence "$evidence" --passport "$passport" --trust "$trust" --expect-tenant "$tenant" --expect-commit "$commit" "$@" --json >"$report" || status=$?
if [ "$status" -eq 64 ]; then exit 64; fi
node -e '
  let r = null; try { r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch { console.error("Release evidence rejected: no readable report."); process.exit(1); }
  const ok = process.argv[2] === "0" && r.decision === "PASS" && r.verification?.verdict === "ACCEPTED" && r.verification?.signer?.trust === "TRUSTED" && (r.reasons ?? []).length === 0;
  const why = (r.reasons ?? []).map((item) => item.code).join(", ") || "none";
  (ok ? console.log : console.error)(`Release evidence ${ok ? "accepted" : "rejected"}: ${r.decision} · signer ${r.verification?.signer?.trust ?? "unknown"} · reasons ${why} · record ${r.evidenceRoot ?? "unreadable"} · passport ${r.passportRoot ?? "unreadable"}`);
  process.exit(ok ? 0 : 1);
' "$report" "$status"
