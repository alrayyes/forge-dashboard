package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

var errCouldNotLoadMilestones = errors.New("could not load milestones")

// badMilestoneParam is why a parameter of the milestones list was refused.
type badMilestoneParam string

func (e badMilestoneParam) Error() string { return string(e) }

// milestoneListParams are the filters, sort and page of GET /api/v1/milestones,
// and the arguments of the list_milestones tool. A zero field doesn't narrow.
// Page or PerPage asks for one page and the filter counts.
type milestoneListParams struct {
	Forge      string `json:"forge,omitempty" jsonschema:"github or forgejo; both when empty"`
	Repository string `json:"repository,omitempty" jsonschema:"one repository as owner/repo"`
	State      string `json:"state,omitempty" jsonschema:"open or closed; both when empty"`
	Due        string `json:"due,omitempty" jsonschema:"overdue, soon (the next 14 days) or none (no due date); any when empty"`
	Today      string `json:"today,omitempty" jsonschema:"the reader's date as YYYY-MM-DD; needed for due overdue or soon, and with page or perPage"`
	Search     string `json:"q,omitempty" jsonschema:"text to find in the title, repository or description"`
	Sort       string `json:"sort,omitempty" jsonschema:"due, progress, updated or repo; with page or perPage it is due when empty"`
	Page       int    `json:"page,omitempty" jsonschema:"the page, from 1; asks for one page and the filter counts"`
	PerPage    int    `json:"perPage,omitempty" jsonschema:"milestones per page, 25 by default and 100 at most"`
}

func (p milestoneListParams) paged() bool { return p.Page != 0 || p.PerPage != 0 }

func (p milestoneListParams) query() dashboard.MilestoneQuery {
	q := dashboard.MilestoneQuery{
		Forge: dashboard.Forge(p.Forge), Repo: p.Repository, State: dashboard.MilestoneState(p.State),
		Due: p.Due, Today: p.Today, Search: p.Search, Sort: p.Sort, Page: p.Page, PerPage: p.PerPage,
	}
	if q.Sort == "" && p.paged() {
		q.Sort = dashboard.MilestoneSortDue
	}

	return q
}

func (p milestoneListParams) validate() error {
	switch {
	case !slices.Contains([]string{"", string(dashboard.ForgeGitHub), string(dashboard.ForgeForgejo)}, p.Forge):
		return badMilestoneParam("forge must be github or forgejo")
	case !slices.Contains([]string{"", string(dashboard.MilestoneOpen), string(dashboard.MilestoneClosed)}, p.State):
		return badMilestoneParam("state must be open or closed")
	case !slices.Contains([]string{"", dashboard.MilestoneDueOverdue, dashboard.MilestoneDueSoon, dashboard.MilestoneDueNone}, p.Due):
		return badMilestoneParam("due must be overdue, soon or none")
	case !slices.Contains([]string{
		"", dashboard.MilestoneSortDue, dashboard.MilestoneSortProgress,
		dashboard.MilestoneSortUpdated, dashboard.MilestoneSortRepo,
	}, p.Sort):
		return badMilestoneParam("sort must be due, progress, updated or repo")
	case p.Page < 0:
		return badMilestoneParam("page must be 1 or more")
	case p.PerPage < 0 || p.PerPage > dashboard.MaxMilestonesPerPage:
		return badMilestoneParam("perPage must be between 1 and 100")
	}

	return p.validateToday()
}

func (p milestoneListParams) validateToday() error {
	if p.Today != "" {
		if _, err := time.Parse(time.DateOnly, p.Today); err != nil {
			return badMilestoneParam("today must be a date as YYYY-MM-DD")
		}

		return nil
	}
	if p.paged() || p.Due == dashboard.MilestoneDueOverdue || p.Due == dashboard.MilestoneDueSoon {
		return badMilestoneParam("today is needed with page, perPage, and due overdue or soon")
	}

	return nil
}

func milestoneListParamsFrom(v url.Values) (milestoneListParams, error) {
	p := milestoneListParams{
		Forge: v.Get("forge"), Repository: v.Get("repository"), State: v.Get("state"),
		Due: v.Get("due"), Today: v.Get("today"), Search: v.Get("q"), Sort: v.Get("sort"),
	}
	for name, into := range map[string]*int{"page": &p.Page, "perPage": &p.PerPage} {
		if raw := v.Get(name); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil || n < 1 {
				return p, badMilestoneParam(name + " must be a positive number")
			}
			*into = n
		}
	}

	return p, nil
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

// milestoneForge is a release list's forge entry, and whether the forge pushes
// every milestone change.
type milestoneForge struct {
	releaseForge

	Pushed bool `json:"pushed"`
}

// milestonesReply matches components.schemas.MilestoneList.
type milestonesReply struct {
	Milestones []listedMilestone `json:"milestones"`
	Forges     []milestoneForge  `json:"forges"`
	// Filling says some repository has not been read yet.
	Filling bool `json:"filling"`
	// The rest is there only for a page.
	Total   *int                       `json:"total,omitempty"`
	All     *int                       `json:"all,omitempty"`
	Page    *int                       `json:"page,omitempty"`
	PerPage *int                       `json:"perPage,omitempty"`
	Counts  *dashboard.MilestoneCounts `json:"counts,omitempty"`
}

// handleMilestonesList implements GET /api/v1/milestones. It reads this app's
// own store and the snapshot in memory, never a forge.
func handleMilestonesList(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		params, err := milestoneListParamsFrom(r.URL.Query())
		if err == nil {
			err = params.validate()
		}
		if err != nil {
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
	// A page's counts cover both forges, whatever is picked.
	if params.Forge != string(dashboard.ForgeGitHub) || params.paged() {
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
	stored = slices.DeleteFunc(stored, func(m dashboard.RepoMilestone) bool { return !shown(m.Forge, m.Repo) })
	var matched []dashboard.RepoMilestone
	if params.paged() {
		page := dashboard.QueryMilestones(stored, params.query())
		matched = page.Milestones
		reply.Total, reply.All, reply.Page, reply.PerPage = &page.Total, &page.All, &page.Page, &page.PerPage
		reply.Counts = &page.Counts
	} else {
		matched = dashboard.SelectMilestones(stored, params.query())
	}
	for _, m := range matched {
		reply.Milestones = append(reply.Milestones, listMilestoneOf(m))
	}

	return reply, nil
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

	forges := []milestoneForge{}
	for _, f := range readForges(snapshot, generic, shown) {
		caps, _ := dashboard.CapabilitiesOf(f.Forge)
		forges = append(forges, milestoneForge{releaseForge: f, Pushed: caps.MilestonesViaWebhook})
	}

	return forges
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
