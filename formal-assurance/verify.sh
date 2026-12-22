#!/bin/sh
set -eu
formal_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
version=$(sed 's/^leanprover\/lean4:v//' "$formal_dir/lean-toolchain")
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) platform=darwin_aarch64; sha=c2873ef9f2c3432ce57ae33a5a177cc5bb3a1e7d566c154ba3af5b85f0c68676 ;;
  Darwin:x86_64) platform=darwin; sha=2d127193f96664b160b56e6f90e94c054e3835f068161a3c38eeb055f8802c20 ;;
  Linux:x86_64) platform=linux; sha=7b808df6098591a7f3ce1d473e7a6d55043683fc9fb35242db744ce871f25a43 ;;
  Linux:aarch64) platform=linux_aarch64; sha=fa099aaa5180a3fe5ee9765eacab0db88f4c7c510b39fe01d03095643fef0483 ;;
  *) echo "Unsupported platform for the pinned Lean installer." >&2; exit 2 ;;
esac
test "$version" = 4.37.0
install_dir="${TEAMGUARD_LEAN_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/teamguard/lean}"
bundle="lean-$version-$platform"
toolchain="$install_dir/$bundle"

if [ "${1:-}" = --install ]; then
  shift
  if [ -x "$toolchain/bin/lean" ]; then
    "$toolchain/bin/lean" --version
    exit
  fi
  mkdir -p "$install_dir"
  lock="$install_dir/$bundle.lock"
  mkdir "$lock"
  stage=$(mktemp -d "$install_dir/.install.XXXXXXXX")
  trap 'rm -rf -- "$stage"; rmdir "$lock"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  archive="$stage/$bundle.tar.zst"
  if [ "$#" -eq 1 ]; then
    cp -- "$1" "$archive"
  elif [ "$#" -eq 0 ]; then
    curl --fail --silent --show-error --location --retry 2 \
      "https://github.com/leanprover/lean4/releases/download/v$version/$bundle.tar.zst" -o "$archive"
  else
    echo "Usage: verify.sh --install [official archive path]" >&2
    exit 2
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s  %s\n' "$sha" "$archive" | sha256sum -c -
  else
    printf '%s  %s\n' "$sha" "$archive" | shasum -a 256 -c
  fi
  # Decompress first so a failed decompressor cannot be hidden by a pipeline.
  zstd -d --quiet --stdout "$archive" > "$stage/$bundle.tar"
  tar -xf "$stage/$bundle.tar" -C "$stage"
  test -x "$stage/$bundle/bin/lean"
  mv -- "$stage/$bundle" "$toolchain"
  "$toolchain/bin/lean" --version
  exit
fi

if [ ! -x "$toolchain/bin/lean" ]; then
  echo "Pinned Lean toolchain missing. Run: sh formal-assurance/verify.sh --install" >&2
  exit 2
fi
PATH="$toolchain/bin:$PATH"
export PATH
unset LEAN_PATH LEAN_SRC_PATH LEAN_SYSROOT LAKE_OVERRIDE_LEAN
exec node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
  --experimental-transform-types "$formal_dir/check.mjs" "$@"
