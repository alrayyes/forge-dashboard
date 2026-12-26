package api

import (
	"context"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// resolveReleaseDetailsFor reads one published release's title and notes: it
// resolves which source answers and has dashboard.ReleaseDetailer do the
// per-forge fetch. Shared by handleReleaseDetails and the MCP
// get_release_details tool so the two can't drift. The *statusError carries
// the HTTP status the handler answers with.
func resolveReleaseDetailsFor(ctx context.Context, deps Deps, forge, fullName, tag string, cached bool) (dashboard.ReleaseDetails, *statusError) {
	if tag == "" {
		return dashboard.ReleaseDetails{}, &statusError{status: http.StatusBadRequest, message: "tag is required"}
	}
	owner, name, ok := splitFullName(fullName)
	if !ok {
		return dashboard.ReleaseDetails{}, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}

	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return dashboard.ReleaseDetails{}, serr
	}
	detailer, serr := capabilityFor[dashboard.ReleaseDetailer](src, forge, "doesn't support reading releases")
	if serr != nil {
		return dashboard.ReleaseDetails{}, serr
	}

	details, serr := readReleaseDetails(ctx, deps, src, detailer, settings.DetailsRef{Forge: forge, Kind: "release", Repo: fullName, ID: tag}, owner, name, cached)
	linkReleaseAuthor(&details, dashboard.Forge(forge), fullName)

	return details, serr
}

// linkReleaseAuthor gives the publisher a profile page on the forge the
// release's own address names. It copies the person, which a held or a
// source's own release may share.
func linkReleaseAuthor(details *dashboard.ReleaseDetails, forge dashboard.Forge, fullName string) {
	if details.Author == nil {
		return
	}
	author := *details.Author
	author.URL = dashboard.ProfileURL(forge, dashboard.WebBase(details.URL, fullName), author.Login)
	details.Author = &author
}

// readReleaseDetails answers from the delivery-held release, the kept copy or
// the forge, in that order.
func readReleaseDetails(ctx context.Context, deps Deps, src dashboard.Source, detailer dashboard.ReleaseDetailer, ref settings.DetailsRef, owner, name string, cached bool) (dashboard.ReleaseDetails, *statusError) {
	forge, fullName, tag := ref.Forge, ref.Repo, ref.ID
	if cached {
		if held, serr, ok := heldReleaseFor(ctx, deps, ref); ok {
			return held, serr
		}
	}

	return readDetails(ctx, deps, ref, cached, releaseFreshness, func() (dashboard.ReleaseDetails, *statusError) {
		details, err := detailer.GetReleaseDetails(ctx, owner, name, tag)
		if err != nil {
			warnReadFailed("release details fetch failed", src, owner, name, "forge", forge, "repo", fullName, "tag", tag, "error", err)

			return details, forgeReadErrorFor(ctx, deps, src, owner, name, err)
		}

		return details, nil
	})
}

// heldReleaseFor answers a kept-only read from the release a delivery stated, so
// the dialog opens with no forge read. ok is false where none is held, or where
// a live read saved since is newer: the kept copy answers then, as before. A
// release the last delivery took away is a 404, whatever copy was kept.
func heldReleaseFor(ctx context.Context, deps Deps, ref settings.DetailsRef) (dashboard.ReleaseDetails, *statusError, bool) {
	held, at, ok, gone := deps.Service.HeldRelease(dashboard.Forge(ref.Forge), ref.Repo, ref.ID)
	if !ok {
		return dashboard.ReleaseDetails{}, nil, false
	}
	if _, readAt, kept := keptDetails(ctx, deps, ref, releaseFreshness); kept && readAt.After(at) {
		return dashboard.ReleaseDetails{}, nil, false
	}
	if gone {
		return dashboard.ReleaseDetails{}, &statusError{status: http.StatusNotFound, message: "that release was taken down"}, true
	}
	held.ReadAt = at.UTC().Format(time.RFC3339)
	held.Current = true

	return held, nil, true
}

// handleReleaseDetails serves resolveReleaseDetailsFor over HTTP, for the Main
// branches page's release dialog. A GET that fetches on demand and writes
// nothing, never part of the snapshot.
func handleReleaseDetails(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		details, serr := resolveReleaseDetailsFor(r.Context(), deps, r.URL.Query().Get("forge"), r.URL.Query().Get("fullName"), r.URL.Query().Get("tag"), cachedOnly(r))
		if serr != nil {
			serr.write(w, r)

			return
		}

		writeJSON(w, http.StatusOK, details)
	}
}
