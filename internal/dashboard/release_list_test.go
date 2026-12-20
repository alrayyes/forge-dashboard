package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func publishedOn(day int) time.Time { return time.Date(2026, 5, day, 12, 0, 0, 0, time.UTC) }

func listedRelease(forge dashboard.Forge, repo, tag string, id int64, day int, prerelease bool) dashboard.PublishedRelease {
	return dashboard.PublishedRelease{Forge: forge, Repo: repo, ID: id, Tag: tag, PublishedAt: publishedOn(day), Prerelease: prerelease}
}

func sampleReleases() []dashboard.PublishedRelease {
	return []dashboard.PublishedRelease{
		listedRelease(dashboard.ForgeGitHub, "o/zed", "z1", 1, 1, false),
		listedRelease(dashboard.ForgeGitHub, "o/zed", "z2", 2, 4, false),
		listedRelease(dashboard.ForgeGitHub, "o/zed", "z3-beta", 3, 6, true),
		listedRelease(dashboard.ForgeForgejo, "o/abc", "a1", 1, 2, false),
		listedRelease(dashboard.ForgeForgejo, "o/abc", "a2", 2, 5, false),
	}
}

func tags(page dashboard.ReleasePage) []string {
	out := []string{}
	for _, r := range page.Releases {
		out = append(out, r.Tag)
	}

	return out
}

func TestQueryReleases_NewestFirstByDefault(t *testing.T) {
	t.Parallel()

	got := dashboard.QueryReleases(sampleReleases(), dashboard.ReleaseQuery{})

	assert.Equal(t, []string{"z3-beta", "a2", "z2", "a1", "z1"}, tags(got))
	assert.Equal(t, 5, got.Total)
	assert.Equal(t, 5, got.All)
	assert.Equal(t, 1, got.Page)
	assert.Equal(t, dashboard.DefaultReleasesPerPage, got.PerPage)
}

func TestQueryReleases_SortsByRepositoryOverTheWholeSetBeforePaging(t *testing.T) {
	t.Parallel()

	got := dashboard.QueryReleases(sampleReleases(), dashboard.ReleaseQuery{Sort: dashboard.ReleaseSortRepository, Page: 2, PerPage: 2})

	assert.Equal(t, []string{"z3-beta", "z2"}, tags(got))
	assert.Equal(t, 5, got.Total)
}

func TestQueryReleases_APagePastTheLastIsEmpty(t *testing.T) {
	t.Parallel()

	got := dashboard.QueryReleases(sampleReleases(), dashboard.ReleaseQuery{Page: 9, PerPage: 2})

	assert.Empty(t, tags(got))
	assert.Equal(t, 5, got.Total)
}

func TestQueryReleases_Filters(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		query dashboard.ReleaseQuery
		want  []string
	}{
		"published only":    {dashboard.ReleaseQuery{Status: dashboard.ReleaseStatusPublished}, []string{"a2", "z2", "a1", "z1"}},
		"pre-releases only": {dashboard.ReleaseQuery{Status: dashboard.ReleaseStatusPrerelease}, []string{"z3-beta"}},
		"forge":             {dashboard.ReleaseQuery{Forge: dashboard.ForgeForgejo}, []string{"a2", "a1"}},
		"repository":        {dashboard.ReleaseQuery{Repo: "o/zed"}, []string{"z3-beta", "z2", "z1"}},
		"latest only":       {dashboard.ReleaseQuery{LatestOnly: true}, []string{"a2", "z2"}},
		"published after":   {dashboard.ReleaseQuery{PublishedAfter: publishedOn(4)}, []string{"z3-beta", "a2", "z2"}},
		"published before":  {dashboard.ReleaseQuery{PublishedBefore: publishedOn(4)}, []string{"a1", "z1"}},
		"search tag":        {dashboard.ReleaseQuery{Search: "BETA"}, []string{"z3-beta"}},
		"search repository": {dashboard.ReleaseQuery{Search: "abc"}, []string{"a2", "a1"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.QueryReleases(sampleReleases(), tc.query)

			assert.Equal(t, tc.want, tags(got))
			assert.Equal(t, len(tc.want), got.Total)
			assert.Equal(t, 5, got.All)
		})
	}
}

func TestQueryReleases_MarksTheNewestFullReleaseOfEachRepositoryAsLatest(t *testing.T) {
	t.Parallel()

	got := dashboard.QueryReleases(sampleReleases(), dashboard.ReleaseQuery{})

	latest := []string{}
	for _, r := range got.Releases {
		if r.Latest {
			latest = append(latest, r.Tag)
		}
	}
	assert.Equal(t, []string{"a2", "z2"}, latest)
}

func TestQueryReleases_EachCountLeavesItsOwnFilterOut(t *testing.T) {
	t.Parallel()

	got := dashboard.QueryReleases(sampleReleases(), dashboard.ReleaseQuery{Forge: dashboard.ForgeGitHub, Status: dashboard.ReleaseStatusPublished})

	assert.Equal(t, dashboard.ReleaseCounts{
		Published: 2, Prerelease: 1,
		GitHub: 2, Forgejo: 2,
		Latest: 1,
		Repositories: []dashboard.RepoReleaseCount{
			{Forge: dashboard.ForgeForgejo, Repo: "o/abc", Count: 0},
			{Forge: dashboard.ForgeGitHub, Repo: "o/zed", Count: 2},
		},
	}, got.Counts)
}

func TestQueryReleases_RepositoryCountsFollowTheOtherFilters(t *testing.T) {
	t.Parallel()

	got := dashboard.QueryReleases(sampleReleases(), dashboard.ReleaseQuery{Repo: "o/zed", LatestOnly: true})

	assert.Equal(t, []dashboard.RepoReleaseCount{
		{Forge: dashboard.ForgeForgejo, Repo: "o/abc", Count: 1},
		{Forge: dashboard.ForgeGitHub, Repo: "o/zed", Count: 1},
	}, got.Counts.Repositories)
}

func TestReleaseSummary(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ notes, want string }{
		"empty":                       {"", ""},
		"plain":                       {"Fix a crash.\nMore.", "Fix a crash."},
		"skips blank lines":           {"\r\n\r\nSecond\r\n", "Second"},
		"skips headings and comments": {"<!-- made by a bot -->\n## [1.2.0](https://x.test/c) (2026-01-01)\n\n### Features\n\n* **web:** add a [picker](https://x.test/1)", "web: add a picker"},
		"only headings":               {"## What's changed", ""},
		"keeps underscores in a name": {"- rename `max_count`", "rename max_count"},
		"cuts a very long line":       {longLine(), longLine()[:dashboard.MaxReleaseSummary]},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, dashboard.ReleaseSummary(tc.notes))
		})
	}
}

func longLine() string {
	line := ""
	for len(line) < 2*dashboard.MaxReleaseSummary {
		line += "word "
	}

	return line
}
