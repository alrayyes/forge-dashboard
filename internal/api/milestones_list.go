package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

var errCouldNotLoadMilestones = errors.New("could not load milestones")

// badMilestoneParam is why a parameter of the milestones list was refused.
type badMilestoneParam string

func (e badMilestoneParam) Error() string { return string(e) }

// milestoneListParams are the filters of GET /api/v1/milestones and the
// arguments of the list_milestones tool. A zero field doesn't narrow.
type milestoneListParams struct {
	Forge      string `json:"forge,omitempty" jsonschema:"github or forgejo; both when empty"`
	Repository string `json:"repository,omitempty" jsonschema:"one repository as owner/repo"`
	State      string `json:"state,omitempty" jsonschema:"open or closed; both when empty"`
}

func (p milestoneListParams) validate() error {
	switch {
	case !slices.Contains([]string{"", string(dashboard.ForgeGitHub), string(dashboard.ForgeForgejo)}, p.Forge):
		return badMilestoneParam("forge must be github or forgejo")
	case !slices.Contains([]string{"", string(dashboard.MilestoneOpen), string(dashboard.MilestoneClosed)}, p.State):
		return badMilestoneParam("state must be open or closed")
	}

	return nil
}

func milestoneListParamsFrom(v url.Values) milestoneListParams {
	return milestoneListParams{Forge: v.Get("forge"), Repository: v.Get("repository"), State: v.Get("state")}
}

// listedMilestone matches components.schemas.ListedMilestone.
type listedMilestone struct {
	Forge       dashboard.Forge          `json:"forge"`
	Repo        string                   `json:"repo"`
	Number      int                      `json:"number"`
	Title       string                   `json:"title"`
	Description string                   `json:"description"`
	State       dashboard.MilestoneState `json:"state"`
	DueOn       *string                  `json:"dueOn"`
	OpenCount   int                      `json:"openCount"`
	ClosedCount int                      `json:"closedCount"`
	URL         string                   `json:"url"`
	UpdatedAt   time.Time                `json:"updatedAt"`
}

// milestoneForge is shaped like a release list's forge entry.
type milestoneForge = releaseForge

// milestonesReply matches components.schemas.MilestoneList.
type milestonesReply struct {
	Milestones []listedMilestone `json:"milestones"`
	Forges     []milestoneForge  `json:"forges"`
	// Filling says some repository has not been read yet.
	Filling bool `json:"filling"`
}

// handleMilestonesList implements GET /api/v1/milestones. It reads this app's
// own store and the snapshot in memory, never a forge.
func handleMilestonesList(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		params := milestoneListParamsFrom(r.URL.Query())
		if err := params.validate(); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))

			return
		}
		reply, err := resolveMilestonesFor(r.Context(), deps, params)
		if err != nil {
			serverError(w, r, err, err.Error())

			return
		}
		writeJSON(w, http.StatusOK, reply)
	}
}

// resolveMilestonesFor is shared by the HTTP handler and the MCP tool so both
// answer the same.
func resolveMilestonesFor(ctx context.Context, deps Deps, params milestoneListParams) (milestonesReply, error) {
	reply, err := readMilestones(ctx, deps, params)
	if err != nil {
		logRequestFailure(ctx, "could not list milestones", err)

		return milestonesReply{}, errCouldNotLoadMilestones
	}

	return reply, nil
}

func readMilestones(ctx context.Context, deps Deps, params milestoneListParams) (milestonesReply, error) {
	// Forgejo sends no event for a milestone closed, edited or deleted, so a
	// visit reads the lists that have gone a minute or two without one. The
	// rest is served from the store.
	if params.Forge != string(dashboard.ForgeGitHub) {
		deps.Service.RereadStaleForgejoMilestones(ctx)
	}
	stored, err := deps.SettingsStore.Milestones(ctx)
	if err != nil {
		return milestonesReply{}, fmt.Errorf("milestones: %w", err)
	}
	reads, err := deps.SettingsStore.MilestoneReads(ctx)
	if err != nil {
		return milestonesReply{}, fmt.Errorf("milestone reads: %w", err)
	}
	ignored, err := deps.SettingsStore.IgnoredRepos(ctx)
	if err != nil {
		return milestonesReply{}, fmt.Errorf("ignored repositories: %w", err)
	}
	snapshot := deps.Service.Get()
	shown := shownRepos(snapshot, ignored)
	reply := milestonesReply{
		Milestones: []listedMilestone{},
		Forges:     milestoneForges(snapshot, reads, shown),
		Filling:    milestonesFilling(snapshot, reads, shown),
	}
	for _, m := range stored {
		if shown(m.Forge, m.Repo) && params.matches(m) {
			reply.Milestones = append(reply.Milestones, listMilestoneOf(m))
		}
	}

	return reply, nil
}

func (p milestoneListParams) matches(m dashboard.RepoMilestone) bool {
	return (p.Forge == "" || p.Forge == string(m.Forge)) &&
		(p.Repository == "" || p.Repository == m.Repo) &&
		(p.State == "" || p.State == string(m.State))
}

func listMilestoneOf(m dashboard.RepoMilestone) listedMilestone {
	out := listedMilestone{
		Forge: m.Forge, Repo: m.Repo, Number: m.Number, Title: m.Title, Description: m.Description,
		State: m.State, OpenCount: m.OpenCount, ClosedCount: m.ClosedCount, URL: m.URL, UpdatedAt: m.UpdatedAt,
	}
	if m.DueOn != "" {
		due := m.DueOn
		out.DueOn = &due
	}

	return out
}

func milestoneForges(snapshot dashboard.Snapshot, reads []dashboard.MilestoneRead, shown func(dashboard.Forge, string) bool) []milestoneForge {
	generic := make([]forgeRead, 0, len(reads))
	for _, r := range reads {
		generic = append(generic, forgeRead{Forge: r.Forge, Repo: r.Repo, ReadAt: r.ReadAt, Failed: r.Failed})
	}

	return readForges(snapshot, generic, shown)
}

// milestonesFilling says whether a repository may still have milestones the
// list lacks: a forge hasn't said what it holds yet, or a repository it lists
// was never read. A failed one doesn't count: its forge says it can't be read.
func milestonesFilling(snapshot dashboard.Snapshot, reads []dashboard.MilestoneRead, shown func(dashboard.Forge, string) bool) bool {
	settled := map[string]bool{}
	for _, read := range reads {
		settled[settings.WebhookDeliveryKey(string(read.Forge), read.Repo)] = read.Failed || !read.ReadAt.IsZero()
	}

	return slices.ContainsFunc(snapshot.Forges, func(h dashboard.ForgeHealth) bool { return h.Starting }) ||
		slices.ContainsFunc(snapshot.Repos, func(r dashboard.Repo) bool {
			return shown(r.Forge, r.FullName) && !settled[settings.WebhookDeliveryKey(string(r.Forge), r.FullName)]
		})
}

// applyMilestoneDelivery puts what a delivery says about a milestone into the
// stored list, or marks the repository's list stale when it says something the
// counts can only follow by a read.
func applyMilestoneDelivery(ctx context.Context, store *settings.Store, service *dashboard.Service, c *dashboard.RepoChange) {
	if c == nil || (c.Milestone == nil && !c.MilestonesStale) {
		return
	}
	var err error
	if m := c.Milestone; m != nil {
		updated, perr := time.Parse(time.RFC3339, m.UpdatedAt)
		if perr != nil {
			updated = time.Time{}
		}
		err = store.ApplyMilestoneDelivery(ctx, dashboard.RepoMilestone{
			Forge: c.Forge, Repo: c.Repo, Number: m.Number, Title: m.Title, Description: m.Description,
			State: m.State, DueOn: m.DueOn, URL: m.URL, UpdatedAt: updated.UTC(),
		}, m.Removed, time.Now())
	}
	if err == nil && c.MilestonesStale {
		err = store.MarkMilestonesStale(ctx, c.Forge, c.Repo)
	}
	if err != nil {
		slog.Warn("storing a milestone delivery failed", "forge", c.Forge, "repo", c.Repo, "error", err)
	}
	service.MilestonesChanged()
	// The open count beside the navigation is built from what was just stored.
	service.Republish()
}
