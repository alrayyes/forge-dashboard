package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// readDetails answers a dialog read with the last one kept when the forge
// can't be read now (#5087). fetch is the live read, already shaped for the
// client. A good read is kept under ref and stamped with its time. A read the
// forge rate-limited or couldn't be reached for answers the kept one, marked
// stale with the reason and, where known, when the limit lifts. A read the
// forge refused, or an item it says is gone, stays the error: those aren't a
// forge that can't be read. With cachedOnly set the forge isn't asked at all:
// the kept read, or a 404 where none is kept, so a dialog can show something
// the moment it opens.
func readDetails[T any](
	ctx context.Context, deps Deps, ref settings.DetailsRef, cachedOnly bool,
	freshness func(*T) *dashboard.DetailsFreshness, fetch func() (T, error),
) (T, *statusError) {
	var zero T
	if cachedOnly {
		kept, ok := keptDetails(ctx, deps, ref, freshness)
		if !ok {
			return zero, &statusError{status: http.StatusNotFound, message: "nothing was read for this before"}
		}

		return kept, nil
	}

	details, err := fetch()
	if err != nil {
		serr := forgeReadError(err)
		if serr.status == http.StatusTooManyRequests || serr.status == http.StatusBadGateway {
			if kept, ok := keptDetails(ctx, deps, ref, freshness); ok {
				freshness(&kept).Stale = &dashboard.DetailsStale{Reason: serr.message, ResetsAt: serr.resetsAt}

				return kept, nil
			}
		}

		return zero, serr
	}

	now := time.Now().UTC()
	freshness(&details).ReadAt = now.Format(time.RFC3339)
	if body, err := json.Marshal(details); err == nil {
		if err := deps.SettingsStore.SaveDetails(ctx, ref, body, now); err != nil {
			slog.Warn("keeping the details read failed", "forge", ref.Forge, "repo", ref.Repo, "error", err)
		}
	}

	return details, nil
}

// keptDetails is the last read kept under ref, stamped with when it was made.
func keptDetails[T any](ctx context.Context, deps Deps, ref settings.DetailsRef, freshness func(*T) *dashboard.DetailsFreshness) (T, bool) {
	var kept T
	body, readAt, ok, err := deps.SettingsStore.LoadDetails(ctx, ref)
	if err != nil || !ok {
		if err != nil {
			slog.Warn("loading the kept details failed", "forge", ref.Forge, "repo", ref.Repo, "error", err)
		}

		return kept, false
	}
	if err := json.Unmarshal(body, &kept); err != nil {
		return kept, false
	}
	*freshness(&kept) = dashboard.DetailsFreshness{ReadAt: readAt.UTC().Format(time.RFC3339)}

	return kept, true
}

func prFreshness(d *dashboard.PullRequestDetails) *dashboard.DetailsFreshness {
	return &d.DetailsFreshness
}

func issueFreshness(d *dashboard.IssueDetails) *dashboard.DetailsFreshness {
	return &d.DetailsFreshness
}

func releaseFreshness(d *dashboard.ReleaseDetails) *dashboard.DetailsFreshness {
	return &d.DetailsFreshness
}

// cachedOnly reports whether the request asks for the kept read alone.
func cachedOnly(r *http.Request) bool { return r.URL.Query().Get("cached") == "true" }
