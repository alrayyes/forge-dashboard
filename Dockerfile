# The SvelteKit frontend (web/) builds to plain static files that
# //go:embed reads at Go compile time — this has to run and land in
# internal/api/static before the Go build stage below, not after.
# scripts/sync-web-build.sh does the merge; see its own header comment
# for why it's a merge and not a directory replace.
# The Bun version is package.json's packageManager; scripts/bun-pins.test.ts
# fails when they differ.
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS web-build

WORKDIR /src

COPY package.json bun.lock bunfig.toml ./
COPY web/package.json web/
RUN bun install --frozen-lockfile --ignore-scripts

COPY web/ web/
COPY scripts/sync-web-build.sh scripts/changelog-json.ts scripts/
# The changelog page is built from this at build time (#813).
COPY CHANGELOG.md ./
# The Licence page shows this file, read at build time (#6659).
COPY LICENSE ./
# The Help pages are built from these; only the listed ones reach the app.
COPY docs/*.md docs/
# The pictures the Help pages show ship from the same build.
COPY docs/pictures/ docs/pictures/
COPY internal/api/static/ internal/api/static/
RUN bun run --filter web build && ./scripts/sync-web-build.sh

# Multi-stage: compile in a full toolchain image, copy only the binary into
# the runtime stage. Distroless because the build is static — there's no libc
# to bring along, and nothing left in the image to exec into if it's ever
# reached from outside.
FROM golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e AS build

WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
# Overwrite with the real build — the COPY above already has this directory's
# tracked static files, plus whatever stale merge output a previous local
# build left there; web-build's output is the source of truth.
COPY --from=web-build /src/internal/api/static/ internal/api/static/

# Unset by default, so Go uses what it's given. `scripts/hook-docker.sh build`
# passes its CPU limit here.
ARG GOMAXPROCS

# Static, so the distroless base below is enough. -trimpath keeps build
# machine paths out of the binary.
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/forge-dashboard ./cmd/forge-dashboard

# A throwaway stage purely to mkdir — distroless below has no shell to do
# it in, and this is the only content this stage ever produces.
FROM busybox:1.38.0@sha256:850f8d5ddea5167d5818f023fbbf809d9dcffc9d3c844e597e26b27b401ab7d5 AS data-dir
RUN mkdir -p /data

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab

COPY --from=build /out/forge-dashboard /forge-dashboard
# The credit the embedded CC BY-SA logo is owed.
COPY THIRD-PARTY-NOTICES.md /THIRD-PARTY-NOTICES.md
# Docker seeds a freshly created named volume from the image directory it's
# mounted over, ownership included — this is what lets a volume at /data
# come up already writable by nonroot, with no separate chown step needed
# at first run. The auth database (passkeys, sessions) lives here.
COPY --from=data-dir --chown=nonroot:nonroot /data /data

# The :nonroot base image variant already sets the user, so this is explicit
# rather than load-bearing — a project stamped from this template that swaps
# the base image keeps the guarantee anyway.
USER nonroot:nonroot

EXPOSE 8080

# Exec form, not shell form - distroless has no shell to interpret one. The
# binary's own "healthcheck" argument (checked first thing in main, before
# any of the real startup) exists for exactly this: nothing else in this
# image (no curl, no wget) could otherwise probe the server. It asks
# /readyz (database answers, first dashboard refresh done or 30 seconds
# gone), not /healthz: Docker keeps one health state, and Compose's
# service_healthy and the deploy pipeline read it as "can serve". The
# refresh wait is bounded so a slow forge can't keep a serving container
# unready. --start-period is failure-free time for a cold volume and the
# schema setup; the first refresh only starts once someone signs in, so a
# restarted container is ready on the database alone.
# Readiness stays off the forges on purpose: a restarted container serves the
# saved rows, and the page marks each forge "starting" until the first refresh
# has asked it, so a start-up gap is never shown as an outage.
#
# Resource note: a container's pids limit counts OS threads, and the
# healthcheck is a second process that needs one more. A refresh from
# six tabs against a 20-repo stub peaked at 18 to 20 threads, the runtime and
# SQLite baseline, and the code does not enforce that bound. A limit of 64 is
# margin over what was measured. /readyz reports the live `threads` and
# `goroutines`; alert on `threads` well before the limit (#902).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["/forge-dashboard", "healthcheck"]

ENTRYPOINT ["/forge-dashboard"]
