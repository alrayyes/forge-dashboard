#!/usr/bin/env bash
# Runs a Go toolchain command inside the pinned golang image rather than
# the host binary, so the version doing the work is what go.mod's own `go`
# directive says, not whatever the host package manager currently has —
# those two can drift independently and did, once, on this account.
# rules/go-mod.md has the full reasoning and the exact invocation this
# mirrors.
set -euo pipefail

cd "$(dirname "$0")/.."

mkdir -p "$HOME/.cache/go-build-docker" "$HOME/.cache/go-mod-docker"

scripts/hook-docker.sh run --rm --user "$(id -u):$(id -g)" \
  -v "$(pwd):/src" -w /src \
  -e GOCACHE=/gocache -v "$HOME/.cache/go-build-docker:/gocache" \
  -e GOMODCACHE=/gomod -v "$HOME/.cache/go-mod-docker:/gomod" \
  golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e \
  "$@"
