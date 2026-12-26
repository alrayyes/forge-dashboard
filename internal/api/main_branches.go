package api

import (
	"context"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// mainBranchesResponse matches components.schemas.MainBranches.
type mainBranchesResponse struct {
	GeneratedAt time.Time `json:"generatedAt"`
	// Forges is each forge's health, as the dashboard snapshot carries it, so
	// the page can lock a control the forge would only refuse.
	Forges   []dashboard.ForgeHealth `json:"forges"`
	Branches []dashboard.MainBranch  `json:"branches"`
}

// mainBranchRows is snap's default branches without the repos the user ignored
// for pull requests, so Branches, and the nav badge the page counts from it,
// follow the same ignore list as the pull requests page (#1337). A repo ignored
// only for issues stays. Failed deployments say whether they are hidden.
func (b boardSettings) mainBranchRows(rows []dashboard.MainBranch) []dashboard.MainBranch {
	out := slices.DeleteFunc(slices.Clone(rows), func(r dashboard.MainBranch) bool {
		return b.ignored[settings.WebhookDeliveryKey(string(r.Forge), r.FullName)].PRs
	})
	for i := range out {
		// The snapshot keeps its own deployments as they are.
		out[i].Deployments = slices.Clone(out[i].Deployments)
		for j := range out[i].Deployments {
			d := &out[i].Deployments[j]
			if d.State != dashboard.DeploymentFailed {
				continue
			}
			d.HideID = deploymentHideID(*d)
			b.needsYouHides.mark(&d.Hiding, settings.HiddenFailedDeployment, out[i].Forge, out[i].FullName)
		}
	}

	return out
}

// deploymentHideID names one failure of one environment: the environment and
// when it failed, or where the forge gave no time, what was deployed.
func deploymentHideID(d dashboard.MainBranchDeployment) string {
	switch {
	case d.At != nil:
		return d.Environment + "@" + d.At.UTC().Format(time.RFC3339)
	case d.SHA != "":
		return d.Environment + "@" + d.SHA
	default:
		return d.Environment + "@" + d.URL
	}
}

// forgetResolvedDeployments drops the hides of failures a row no longer lists.
// A row carried over from an earlier read, or with no deployments read, says
// nothing about them.
func forgetResolvedDeployments(ctx context.Context, deps Deps, rows []dashboard.MainBranch) {
	open := openItems{}
	for _, r := range rows {
		if len(r.Deployments) == 0 || r.StaleSince != nil {
			continue
		}
		open[hideRepo{r.Forge, r.FullName}] = nil
		for _, d := range r.Deployments {
			if d.HideID != "" {
				open.add(r.Forge, r.FullName, d.HideID)
			}
		}
	}
	if _, err := hidesFor(ctx, deps, settings.HiddenFailedDeployment, open); err != nil {
		slog.WarnContext(ctx, "forgetting resolved hidden deployments failed", "error", err)
	}
}

// buildMainBranchesResponse leaves the rows in the order the snapshot holds
// them: the client orders and tallies them. A row the caller passes is never
// left out, whatever its status: the client filters, and its pill counts then
// always match what each pill lists.
func buildMainBranchesResponse(generatedAt time.Time, forges []dashboard.ForgeHealth, branches []dashboard.MainBranch, repos []dashboard.Repo) mainBranchesResponse {
	rows := slices.Clone(branches)
	if rows == nil {
		rows = []dashboard.MainBranch{}
	}
	for i := range rows {
		if rows[i].FailingJobs == nil {
			rows[i].FailingJobs = []string{}
		}
		rows[i].QueuedOnly = rows[i].IsQueuedOnly()
	}
	withRepoFacts(rows, repos)

	return mainBranchesResponse{
		GeneratedAt: generatedAt,
		Forges:      dashboard.WithActionLocks(dashboard.WithCapabilities(forges), time.Now()),
		Branches:    rows,
	}
}

// withRepoFacts copies onto each row what its repository's row says about
// visibility, stars and forks. rows are the caller's own copy.
func withRepoFacts(rows []dashboard.MainBranch, repos []dashboard.Repo) {
	type key struct {
		forge dashboard.Forge
		repo  string
	}
	byName := make(map[key]dashboard.Repo, len(repos))
	for _, r := range repos {
		byName[key{r.Forge, r.FullName}] = r
	}
	for i := range rows {
		r := byName[key{rows[i].Forge, rows[i].FullName}]
		rows[i].Visibility, rows[i].Stars, rows[i].Forks = r.Visibility, r.Stars, r.Forks
	}
}

// withoutRunFacts is page with the runs left off every row, for the MCP tools:
// get_main_branch_checks lists the same jobs, and an agent pays for every token
// of a payload. It copies the rows, so the snapshot's own keep theirs.
func withoutRunFacts(page mainBranchesResponse) mainBranchesResponse {
	page.Branches = slices.Clone(page.Branches)
	for i := range page.Branches {
		page.Branches[i].Runs = nil
	}

	return page
}

// resolveMainBranchesFor answers the CI status of every tracked repo's default
// branch (#1224) from the snapshot the background refresh already holds.
// It never calls a forge, so it costs no rate-limit budget however often it's
// read. Shared by handleMainBranches and the MCP get_main_branches tool so the
// two can't drift.
func resolveMainBranchesFor(ctx context.Context, deps Deps) mainBranchesResponse {
	snap, rows := followedSnapshot(ctx, deps)
	forgetResolvedDeployments(ctx, deps, rows)
	if addScheduledFailures(ctx, deps.SettingsStore, rows) {
		resolveScheduledFailures(ctx, deps, rows)
	}

	return buildMainBranchesResponse(snap.GeneratedAt, snap.Forges, rows, snap.Repos)
}

// followedSnapshot waits for the first refresh, then returns the snapshot with
// the main branch rows the user's Main branches page shows from it.
func followedSnapshot(ctx context.Context, deps Deps) (dashboard.Snapshot, []dashboard.MainBranch) {
	warmUpAggregator(ctx, deps)
	deps.Service.WaitFirstRefresh(ctx, deps.firstLoadWait())

	snap := deps.Service.Get()

	return snap, followedRows(ctx, deps, snap)
}

// followedRows is the one rule for which main branch rows the user follows,
// shared by the page and by the routes that check a repository is followed.
// It reads the board settings, so a caller that may not need the rows calls
// it late.
func followedRows(ctx context.Context, deps Deps, snap dashboard.Snapshot) []dashboard.MainBranch {
	return loadBoardSettings(ctx, deps).mainBranchRows(snap.MainBranches)
}

// handleMainBranches serves resolveMainBranchesFor over HTTP.
func handleMainBranches(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, resolveMainBranchesFor(r.Context(), deps))
	}
}
