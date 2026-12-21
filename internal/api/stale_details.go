package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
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
// the moment it opens. thread, where given, says which comments a read lists,
// so a whole thread is compared with the comments held from deliveries.
func readDetails[T any](
	ctx context.Context, deps Deps, ref settings.DetailsRef, cachedOnly bool,
	freshness func(*T) *dashboard.DetailsFreshness, fetch func() (T, *statusError),
	thread ...func(T) ([]dashboard.DetailsComment, bool),
) (T, *statusError) {
	var zero T
	if cachedOnly {
		kept, readAt, ok := keptDetails(ctx, deps, ref, freshness)
		if !ok {
			markProbeMiss(ctx)

			return zero, &statusError{status: http.StatusNotFound, message: "nothing was read for this before"}
		}
		freshness(&kept).Current = vouchedFor(deps.Service, ref, readAt)

		return kept, nil
	}

	start := deps.Service.StartRead(dashboard.Forge(ref.Forge), ref.Repo, time.Now())
	details, serr := fetch()
	if serr != nil {
		if serr.status == http.StatusTooManyRequests || serr.status == http.StatusBadGateway {
			if kept, _, ok := keptDetails(ctx, deps, ref, freshness); ok {
				freshness(&kept).Stale = &dashboard.DetailsStale{Reason: serr.message, ResetsAt: serr.resetsAt}

				return kept, nil
			}
		}

		return zero, serr
	}

	if len(thread) > 0 {
		if n, isRow := detailsRow(ref); isRow {
			comments, truncated := thread[0](details)
			deps.Service.CompareThread(dashboard.Forge(ref.Forge), ref.Repo, n, start, comments, truncated)
		}
	}

	now := time.Now().UTC()
	freshness(&details).ReadAt = now.Format(time.RFC3339)
	saveDetails(ctx, deps, ref, details, now, start)

	return details, nil
}

// saveDetails keeps a good read under ref and notes when it began, with the time
// it was saved: a later answer from the kept body names that time to find the
// start, so no lock is held across the save.
func saveDetails[T any](ctx context.Context, deps Deps, ref settings.DetailsRef, details T, now time.Time, start dashboard.ReadStart) {
	body, err := json.Marshal(details)
	if err != nil {
		return
	}
	if err := deps.SettingsStore.SaveDetails(ctx, ref, body, now); err != nil {
		slog.Warn("keeping the details read failed", "forge", ref.Forge, "repo", ref.Repo, "error", err)

		return
	}
	if ref.Kind == milestoneIssuesKind {
		deps.Service.KeepMilestoneIssues(dashboard.Forge(ref.Forge), ref.Repo, ref.ID, start, now)
	} else if n, ok := detailsRow(ref); ok {
		deps.Service.KeepDetails(dashboard.Forge(ref.Forge), ref.Repo, n, start, now)
	}
}

// vouchedFor says the read kept under ref, saved at readAt, can be shown as
// current.
func vouchedFor(service *dashboard.Service, ref settings.DetailsRef, readAt time.Time) bool {
	if ref.Kind == milestoneIssuesKind {
		return service.MilestoneIssuesCurrent(dashboard.Forge(ref.Forge), ref.Repo, ref.ID, readAt)
	}
	n, ok := detailsRow(ref)

	return ok && service.DetailsCurrent(dashboard.Forge(ref.Forge), ref.Repo, n, readAt)
}

// detailsRow is the number of the pull request or issue ref reads, and whether
// it reads one: a release isn't vouched for, since no delivery names it.
func detailsRow(ref settings.DetailsRef) (int, bool) {
	if ref.Kind != "pull-request" && ref.Kind != "issue" {
		return 0, false
	}
	n, err := strconv.Atoi(ref.ID)

	return n, err == nil
}

// keptDetails is the last read kept under ref, stamped with when it was made,
// which it returns as saved.
func keptDetails[T any](ctx context.Context, deps Deps, ref settings.DetailsRef, freshness func(*T) *dashboard.DetailsFreshness) (T, time.Time, bool) {
	var kept T
	body, readAt, ok, err := deps.SettingsStore.LoadDetails(ctx, ref)
	if err != nil || !ok {
		if err != nil {
			slog.Warn("loading the kept details failed", "forge", ref.Forge, "repo", ref.Repo, "error", err)
		}

		return kept, time.Time{}, false
	}
	if err := json.Unmarshal(body, &kept); err != nil {
		return kept, time.Time{}, false
	}
	*freshness(&kept) = dashboard.DetailsFreshness{ReadAt: readAt.UTC().Format(time.RFC3339)}

	return kept, readAt, true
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
