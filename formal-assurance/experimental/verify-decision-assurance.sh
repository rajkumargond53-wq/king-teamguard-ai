#!/bin/sh
# Replay the additive model with the same pinned toolchain as the existing 26 proofs.
set -eu
formal_root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
test "$(cat "$formal_root/lean-toolchain")" = 'leanprover/lean4:v4.37.0'
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) platform=darwin_aarch64 ;;
  Darwin:x86_64) platform=darwin ;;
  Linux:x86_64) platform=linux ;;
  Linux:aarch64) platform=linux_aarch64 ;;
  *) echo 'Unsupported pinned Lean platform' >&2; exit 2 ;;
esac
install_root="${TEAMGUARD_LEAN_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/teamguard/lean}"
lean_bin="$install_root/lean-4.37.0-$platform/bin/lean"
test -x "$lean_bin"
"$lean_bin" --version
proof_tmp=$(mktemp -d /tmp/teamguard-assurance-proof.XXXXXXXX)
trap 'rm -rf -- "$proof_tmp"' EXIT HUP INT TERM
mkdir "$proof_tmp/Assurance"
"$lean_bin" -o "$proof_tmp/Assurance/Policy.olean" "$formal_root/Assurance/Policy.lean"
export LEAN_PATH="$proof_tmp"
"$lean_bin" -o "$proof_tmp/DecisionAssurance.olean" "$formal_root/experimental/DecisionAssurance.lean"
cat > "$proof_tmp/NegativePartial.lean" <<'LEAN'
import DecisionAssurance
example : Assurance.DecisionAssurance.recommend false true [] [] 1 = some 1 := by rfl
LEAN
cat > "$proof_tmp/NegativeUnknown.lean" <<'LEAN'
import DecisionAssurance
example : Assurance.DecisionAssurance.recommend true true []
  [[⟨"unknown", .eligibility, some true, some .unknown⟩]] 1 = some 1 := by rfl
LEAN
for name in NegativePartial NegativeUnknown; do
  if "$lean_bin" "$proof_tmp/$name.lean" > "$proof_tmp/$name.log" 2>&1; then
    echo "Negative proof unexpectedly passed: $name" >&2
    exit 1
  fi
  grep -q 'Tactic `rfl` failed' "$proof_tmp/$name.log"
  echo "Negative proof rejected: $name"
done
# Digests identify the checked model; these are unsigned provenance, not signatures.
shasum -a 256 "$formal_root/Assurance/Policy.lean" "$formal_root/experimental/DecisionAssurance.lean"
