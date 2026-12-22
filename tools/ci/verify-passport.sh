#!/bin/sh
# Optional CI gate: verify a TeamGuard Decision Passport with the existing offline verifier.
#
# Needs only Node.js. It makes no network call, needs no Atlassian scope, account or token, and never talks to Jira.
# It fails (exit 1) unless the Passport is intact, signed by a key in YOUR trust store, bound to YOUR tenant,
# not revoked, of a supported version and younger than the maximum age. Usage errors exit 64.
#
#   tools/ci/verify-passport.sh <passport.json> <trust-store.json> <tenant-id> [max-age-hours]
#
# The verifier copy is checked against its pinned SHA-256 first, so a modified verifier cannot pass the gate.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
dist="$here/../../verifier/dist"
if [ "$#" -lt 3 ] || [ "$#" -gt 4 ]; then
  echo "usage: $0 <passport.json> <trust-store.json> <tenant-id> [max-age-hours]" >&2
  exit 64
fi
passport=$1; trust=$2; tenant=$3; max_age=${4:-168}
# 1. The verifier itself must match its pinned checksums (shasum on macOS, sha256sum on Linux).
if command -v sha256sum >/dev/null 2>&1; then check="sha256sum -c --quiet"; else check="shasum -a 256 -c --quiet"; fi
(cd "$dist" && $check SHA256SUMS) || { echo "verifier checksum mismatch: refusing to verify" >&2; exit 1; }
# 2. The Passport, under the strict trust policy. Age is measured against this machine's clock.
#    --require-signature alone is NOT a trust gate: it accepts a valid signature by a key that is not in the trust store
#    ("signer not established") with exit 0. --require-trusted-signer makes the verifier itself reject that (exit 1,
#    SIGNER_NOT_TRUSTED). The gate then checks three separate facts in the verifier's own report, as defence in depth:
#    the signer is trusted (TRUSTED_SIGNER_VERIFIED), the evidence is intact, and it is accepted under the policy.
report=$(mktemp)
trap 'rm -f "$report"' EXIT
status=0
node "$dist/king-verify.mjs" verify "$passport" --trust "$trust" --expect-tenant "$tenant" --require-trusted-signer --max-age-hours "$max_age" --json >"$report" || status=$?
if [ "$status" -ne 0 ]; then
  node -e 'try { const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.error(`Passport rejected: ${r.summary?.verdict ?? "unknown"} (${r.summary?.authenticity ?? "unknown"}; ${r.summary?.trustPolicy?.explanation ?? "no trust policy result"})`); } catch { console.error("Passport rejected."); }' "$report"
  exit "$status"
fi
node -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const policy = r.summary?.trustPolicy;
  const ok = r.summary?.authenticity === "TRUSTED_SIGNER_VERIFIED" && r.summary?.evidenceIntegrity === "INTACT"
    && policy?.requirement === "TRUSTED_SIGNER" && policy?.signer === "TRUSTED" && policy?.acceptedUnderPolicy === true;
  console.log(`Passport ${ok ? "accepted" : "rejected"}: ${r.summary?.verdict} · integrity ${r.summary?.evidenceIntegrity} · authenticity ${r.summary?.authenticity} · trust policy ${policy?.acceptedUnderPolicy ? "met" : "not met"} · root ${r.passportRoot}`);
  process.exit(ok ? 0 : 1);
' "$report"
