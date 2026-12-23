package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

var errCouldNotLoadReleases = errors.New("could not load releases")

// badReleaseParam is why a parameter of the releases list was refused.
type badReleaseParam string

func (e badReleaseParam) Error() string { return string(e) }

// releaseListParams are the filters, sort and page of GET /api/v1/releases,
// and the arguments of the list_releases tool. A zero field doesn't narrow.
type releaseListParams struct {
	Status          string `json:"status,omitempty" jsonschema:"published or prerelease; both when empty"`
	Forge           string `json:"forge,omitempty" jsonschema:"github or forgejo; both when empty"`
	Repository      string `json:"repository,omitempty" jsonschema:"one repository as owner/repo"`
	Latest          bool   `json:"latest,omitempty" jsonschema:"only each repository's latest release"`
	PublishedAfter  string `json:"publishedAfter,omitempty" jsonschema:"published at or after this RFC 3339 time"`
	PublishedBefore string `json:"publishedBefore,omitempty" jsonschema:"published before this RFC 3339 time"`
	Search          string `json:"q,omitempty" jsonschema:"text to find in the repository, tag or title"`
	Sort            string `json:"sort,omitempty" jsonschema:"newest (default) or repository"`
	Page            int    `json:"page,omitempty" jsonschema:"the page, from 1"`
	PerPage         int    `json:"perPage,omitempty" jsonschema:"releases per page, 25 by default and 100 at most"`
}

func (p releaseListParams) query() (dashboard.ReleaseQuery, error) {
	q := dashboard.ReleaseQuery{
		Status: p.Status, Forge: dashboard.Forge(p.Forge), Repo: p.Repository, LatestOnly: p.Latest,
		Search: p.Search, Sort: p.Sort, Page: p.Page, PerPage: p.PerPage,
	}
	switch {
	case !slices.Contains([]string{"", dashboard.ReleaseStatusPublished, dashboard.ReleaseStatusPrerelease}, p.Status):
		return q, badReleaseParam("status must be published or prerelease")
	case !slices.Contains([]dashboard.Forge{"", dashboard.ForgeGitHub, dashboard.ForgeForgejo}, q.Forge):
		return q, badReleaseParam("forge must be github or forgejo")
	case !slices.Contains([]string{"", dashboard.ReleaseSortNewest, dashboard.ReleaseSortRepository}, p.Sort):
		return q, badReleaseParam("sort must be newest or repository")
	case p.Page < 0:
		return q, badReleaseParam("page must be 1 or more")
	case p.PerPage < 0 || p.PerPage > dashboard.MaxReleasesPerPage:
		return q, badReleaseParam("perPage must be between 1 and 100")
	}
	for _, bound := range []struct {
		name, value string
		into        *time.Time
	}{{"publishedAfter", p.PublishedAfter, &q.PublishedAfter}, {"publishedBefore", p.PublishedBefore, &q.PublishedBefore}} {
		if bound.value == "" {
			continue
		}
		at, err := time.Parse(time.RFC3339, bound.value)
		if err != nil {
			return q, badReleaseParam(bound.name + " must be an RFC 3339 time")
		}
		*bound.into = at
	}

	return q, nil
}

func releaseListParamsFrom(v url.Values) (releaseListParams, error) {
	p := releaseListParams{
		Status: v.Get("status"), Forge: v.Get("forge"), Repository: v.Get("repository"),
		PublishedAfter: v.Get("publishedAfter"), PublishedBefore: v.Get("publishedBefore"),
		Search: v.Get("q"), Sort: v.Get("sort"),
	}
	if raw := v.Get("latest"); raw != "" {
		latest, err := strconv.ParseBool(raw)
		if err != nil {
			return p, badReleaseParam("latest must be true or false")
		}
		p.Latest = latest
	}
	for name, into := range map[string]*int{"page": &p.Page, "perPage": &p.PerPage} {
		if raw := v.Get(name); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil || n < 1 {
				return p, badReleaseParam(name + " must be a positive number")
			}
			*into = n
		}
	}

	return p, nil
}

// releaseForge says whether one forge's releases can be read right now, and
// when the list of them was last known to be right.
type releaseForge struct {
	Forge      dashboard.Forge `json:"forge"`
	Readable   bool            `json:"readable"`
	LastReadAt *time.Time      `json:"lastReadAt,omitempty"`
}

func (f *releaseForge) note(read forgeRead) {
	f.Readable = f.Readable && !read.Failed
	if !read.ReadAt.IsZero() && (f.LastReadAt == nil || read.ReadAt.After(*f.LastReadAt)) {
		f.LastReadAt = &read.ReadAt
	}
}

// releasesReply matches components.schemas.Releases.
type releasesReply struct {
	dashboard.ReleasePage

	Forges []releaseForge `json:"forges"`
	// Filling says some repository has not been read yet.
	Filling bool `json:"filling"`
}

// handleReleasesList implements GET /api/v1/releases. It reads this app's own
// store and the snapshot in memory, never a forge.
func handleReleasesList(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		params, err := releaseListParamsFrom(r.URL.Query())
		var query dashboard.ReleaseQuery
		if err == nil {
			query, err = params.query()
		}
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))

			return
		}
		reply, err := resolveReleasesFor(r.Context(), deps, query)
		if err != nil {
			serverError(w, r, err, err.Error())

			return
		}
		writeJSON(w, http.StatusOK, reply)
	}
}

// resolveReleasesFor is shared by the HTTP handler and the MCP tool so both
// answer the same.
func resolveReleasesFor(ctx context.Context, deps Deps, query dashboard.ReleaseQuery) (releasesReply, error) {
	releases, err := deps.SettingsStore.Releases(ctx)
	if err == nil {
		var reads []dashboard.ReleaseRead
		var ignored map[string]settings.IgnoreScope
		if reads, err = deps.SettingsStore.ReleaseReads(ctx); err == nil {
			if ignored, err = deps.SettingsStore.IgnoredRepos(ctx); err == nil {
				snapshot := deps.Service.Get()
				shown := shownRepos(snapshot, ignored)
				releases = slices.DeleteFunc(releases, func(r dashboard.PublishedRelease) bool { return !shown(r.Forge, r.Repo) })

				return releasesReply{
					ReleasePage: dashboard.QueryReleases(releases, query),
					Forges:      releaseForges(snapshot, reads, shown),
					Filling:     releasesFilling(snapshot, reads, shown),
				}, nil
			}
		}
	}
	slog.Error("could not list releases", "error", err)

	return releasesReply{}, errCouldNotLoadReleases
}

func forgeFailing(h dashboard.ForgeHealth) bool {
	return !h.Starting && (!h.Reachable || h.Error != "")
}

// shownRepos says which stored repositories the list shows: not one ignored
// for pull requests, and not one its forge no longer lists. A forge that isn't
// answering lists nothing to go by, so its repositories all stay.
func shownRepos(snapshot dashboard.Snapshot, ignored map[string]settings.IgnoreScope) func(dashboard.Forge, string) bool {
	tracked := map[string]bool{}
	listed := map[dashboard.Forge]bool{}
	for _, repo := range snapshot.Repos {
		tracked[settings.WebhookDeliveryKey(string(repo.Forge), repo.FullName)] = true
		listed[repo.Forge] = true
	}
	for _, h := range snapshot.Forges {
		if h.Starting || forgeFailing(h) {
			listed[h.Forge] = false
		}
	}

	return func(forge dashboard.Forge, repo string) bool {
		key := settings.WebhookDeliveryKey(string(forge), repo)

		return !ignored[key].PRs && (!listed[forge] || tracked[key])
	}
}

// forgeRead is where the reading of one repository's list stands, whatever
// the list is.
type forgeRead struct {
	Forge  dashboard.Forge
	Repo   string
	ReadAt time.Time
	Failed bool
}

func releaseForges(snapshot dashboard.Snapshot, reads []dashboard.ReleaseRead, shown func(dashboard.Forge, string) bool) []releaseForge {
	generic := make([]forgeRead, 0, len(reads))
	for _, r := range reads {
		generic = append(generic, forgeRead{Forge: r.Forge, Repo: r.Repo, ReadAt: r.ReadAt, Failed: r.Failed})
	}

	return readForges(snapshot, generic, shown)
}

// readForges says, for each forge with a shown repository, whether its list can
// be read and when it was last known to be right.
func readForges(snapshot dashboard.Snapshot, reads []forgeRead, shown func(dashboard.Forge, string) bool) []releaseForge {
	byForge := map[dashboard.Forge]*releaseForge{}
	entry := func(forge dashboard.Forge) *releaseForge {
		if byForge[forge] == nil {
			byForge[forge] = &releaseForge{Forge: forge, Readable: true}
		}

		return byForge[forge]
	}
	for _, h := range snapshot.Forges {
		if forgeFailing(h) {
			entry(h.Forge).Readable = false
		} else {
			entry(h.Forge)
		}
	}
	for _, read := range reads {
		if shown(read.Forge, read.Repo) {
			entry(read.Forge).note(read)
		}
	}

	forges := []releaseForge{}
	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		if f := byForge[forge]; f != nil {
			forges = append(forges, *f)
		}
	}

	return forges
}

// releasesFilling says whether a repository may still have releases the list
// lacks: a forge hasn't said what it holds yet, or a repository it lists was
// never read. A failed one doesn't count: its forge says it can't be read.
func releasesFilling(snapshot dashboard.Snapshot, reads []dashboard.ReleaseRead, shown func(dashboard.Forge, string) bool) bool {
	settled := map[string]bool{}
	for _, read := range reads {
		settled[settings.WebhookDeliveryKey(string(read.Forge), read.Repo)] = read.Failed || !read.ReadAt.IsZero()
	}

	return slices.ContainsFunc(snapshot.Forges, func(h dashboard.ForgeHealth) bool { return h.Starting }) ||
		slices.ContainsFunc(snapshot.Repos, func(r dashboard.Repo) bool {
			return shown(r.Forge, r.FullName) && !settled[settings.WebhookDeliveryKey(string(r.Forge), r.FullName)]
		})
}

// applyReleaseDelivery puts what a release delivery says into the stored list.
func applyReleaseDelivery(ctx context.Context, store *settings.Store, service *dashboard.Service, c *dashboard.RepoChange) {
	if c == nil || c.Release == nil || c.Release.ID == 0 {
		return
	}
	r := c.Release
	published, err := time.Parse(time.RFC3339, r.PublishedAt)
	if err != nil {
		published = time.Time{}
	}
	err = store.ApplyReleaseDelivery(ctx, dashboard.PublishedRelease{
		Forge: c.Forge, Repo: c.Repo, ID: r.ID, Tag: r.Tag, Name: r.Name, URL: r.URL,
		PublishedAt: published.UTC(), Prerelease: r.Prerelease, Summary: dashboard.ReleaseSummary(r.Notes),
		Refs: dashboard.ReleaseReferences(c.Forge, c.Repo, r.URL, r.Notes),
	}, r.Removed, time.Now())
	if err != nil {
		slog.Warn("storing a release delivery failed", "forge", c.Forge, "repo", c.Repo, "error", err)
	}
	// Not tied to the request: the change is saved with the snapshot.
	service.ReleasesChanged(context.WithoutCancel(ctx))
}
