#!/usr/bin/env bash
# `docker run` and `docker build` for the git hooks, with a CPU limit. The
# pre-push jobs run side by side and a container otherwise takes every core, so
# every container a hook starts goes through here; scripts/hook-docker.test.ts
# fails when one doesn't.
#
# HOOK_CPUS sets the CPUs each container may use, as a whole number, and 0
# removes the limit. Unset, it is 4 (or every CPU, where Docker has fewer),
# except on CI, where there is no limit.
#
# GOMAXPROCS follows the limit, so `go build`, `go test` and golangci-lint start
# no more parallel work than they have CPUs for.
set -euo pipefail

default_cpus=4

command=${1:-}
case "$command" in
run | build) shift ;;
*)
  echo "usage: hook-docker.sh run|build [docker arguments]" >&2
  exit 2
  ;;
esac

cpus=${HOOK_CPUS:-}
if [ -z "$cpus" ]; then
  if [ -n "${CI:-}" ] && [ "$CI" != false ]; then
    cpus=0
  else
    cpus=$default_cpus
    # Docker refuses more CPUs than its host has, which under Docker Desktop is
    # the VM and not this machine.
    available=$(docker info --format '{{.NCPU}}' 2>/dev/null || true)
    if [[ "$available" =~ ^[1-9][0-9]*$ ]] && [ "$available" -lt "$cpus" ]; then
      cpus=$available
    fi
  fi
fi

if ! [[ "$cpus" =~ ^(0|[1-9][0-9]*)$ ]]; then
  echo "HOOK_CPUS must be a whole number of CPUs, or 0 for no limit: got '$cpus'" >&2
  exit 2
fi

if [ "$cpus" -eq 0 ]; then
  exec docker "$command" "$@"
fi

if [ "$command" = run ]; then
  exec docker run --cpus "$cpus" -e "GOMAXPROCS=$cpus" "$@"
fi

# `docker build` has no --cpus. --resource limits each RUN step's container, and
# the Dockerfile's GOMAXPROCS argument carries the number to the Go build.
help=$(docker build --help 2>/dev/null || true)
if [[ "$help" != *--resource* ]]; then
  echo "this docker can't limit a build's CPUs (no 'docker build --resource')." >&2
  echo "Update Docker Buildx, or push with HOOK_CPUS=0 to build without a limit." >&2
  exit 1
fi
exec docker build --resource cpu-period=100000 --resource "cpu-quota=$((cpus * 100000))" \
  --build-arg "GOMAXPROCS=$cpus" "$@"
