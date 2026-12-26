package dashboard_test

import (
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

const queryToday = "2026-03-10"

func queryMilestone(number int, change func(*dashboard.RepoMilestone)) dashboard.RepoMilestone {
	m := dashboard.RepoMilestone{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number, Title: "v1",
		State: dashboard.MilestoneOpen, UpdatedAt: time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC),
	}
	if change != nil {
		change(&m)
	}

	return m
}

func dueOn(day string) func(*dashboard.RepoMilestone) {
	return func(m *dashboard.RepoMilestone) { m.DueOn = day }
}

func milestoneNumbersOf(list []dashboard.RepoMilestone) []int {
	out := []int{}
	for _, m := range list {
		out = append(out, m.Number)
	}

	return out
}

func TestSelectMilestones_DueChoicesAreAgainstTheReadersToday(t *testing.T) {
	t.Parallel()

	all := []dashboard.RepoMilestone{
		queryMilestone(1, dueOn("2026-03-09")),
		queryMilestone(2, dueOn("2026-03-10")),
		queryMilestone(3, dueOn("2026-03-24")),
		queryMilestone(4, dueOn("2026-03-25")),
		queryMilestone(5, nil),
		queryMilestone(6, func(m *dashboard.RepoMilestone) {
			m.DueOn, m.State = "2026-03-09", dashboard.MilestoneClosed
		}),
		queryMilestone(7, func(m *dashboard.RepoMilestone) { m.State = dashboard.MilestoneClosed }),
	}

	for due, want := range map[string][]int{
		"":                            {1, 2, 3, 4, 5, 6, 7},
		dashboard.MilestoneDueOverdue: {1},
		dashboard.MilestoneDueSoon:    {2, 3},
		dashboard.MilestoneDueNone:    {5, 7},
	} {
		got := dashboard.SelectMilestones(all, dashboard.MilestoneQuery{Due: due, Today: queryToday})

		assert.Equal(t, want, milestoneNumbersOf(got), "due %q", due)
	}
}

func TestSelectMilestones_SearchFindsTitleRepositoryAndDescription(t *testing.T) {
	t.Parallel()

	all := []dashboard.RepoMilestone{
		queryMilestone(1, func(m *dashboard.RepoMilestone) { m.Title = "Widget release" }),
		queryMilestone(2, func(m *dashboard.RepoMilestone) { m.Repo = "acme/widget" }),
		queryMilestone(3, func(m *dashboard.RepoMilestone) { m.Description = "All the WIDGETS." }),
		queryMilestone(4, nil),
		queryMilestone(5, func(m *dashboard.RepoMilestone) { m.Title = "İstanbul" }),
	}

	for search, want := range map[string][]int{
		"  wIdGeT ": {1, 2, 3},
		"   ":       {1, 2, 3, 4, 5},
		// A dotted capital I lower-cases to two code points in the browser.
		"i̇st": {5},
		"ist":  {},
	} {
		got := dashboard.SelectMilestones(all, dashboard.MilestoneQuery{Search: search})

		assert.Equal(t, want, milestoneNumbersOf(got), "search %q", search)
	}
}

func TestSelectMilestones_Sorts(t *testing.T) {
	t.Parallel()

	item := func(number int, repo, due string, open, closed, day int) dashboard.RepoMilestone {
		return queryMilestone(number, func(m *dashboard.RepoMilestone) {
			m.Repo, m.DueOn, m.OpenCount, m.ClosedCount = repo, due, open, closed
			m.UpdatedAt = time.Date(2026, 3, day, 0, 0, 0, 0, time.UTC)
		})
	}
	all := []dashboard.RepoMilestone{
		item(1, "o/b", "", 0, 0, 5),
		item(2, "o/a", "2026-05-01", 1, 3, 1),
		item(3, "o/a", "2026-04-01", 1, 1, 9),
		item(4, "o/a", "", 0, 2, 5),
	}

	for by, want := range map[string][]int{
		"":                              {1, 2, 3, 4},
		dashboard.MilestoneSortDue:      {3, 2, 4, 1},
		dashboard.MilestoneSortProgress: {4, 2, 3, 1},
		dashboard.MilestoneSortUpdated:  {3, 4, 1, 2},
		dashboard.MilestoneSortRepo:     {2, 3, 4, 1},
	} {
		got := dashboard.SelectMilestones(all, dashboard.MilestoneQuery{Sort: by})

		assert.Equal(t, want, milestoneNumbersOf(got), "sort %q", by)
	}
	assert.Equal(t, []int{1, 2, 3, 4}, milestoneNumbersOf(all), "the list given is left as it was")
}

// The order is the one the page's localeCompare gives these names.
func TestSelectMilestones_OrdersRepositoriesAsTheBrowserDoes(t *testing.T) {
	t.Parallel()

	ordered := []string{
		"a_b/r", "a-b/r", "a.b/r", "a1/r", "a10/r", "a2/r", "ab/r", "aB/r", "Ab/r",
		"o-x/a", "o/a", "o/A", "o/a-", "o/aa",
	}
	all := []dashboard.RepoMilestone{}
	for _, repo := range slices.Backward(ordered) {
		all = append(all, queryMilestone(1, func(m *dashboard.RepoMilestone) { m.Repo = repo }))
	}

	got := []string{}
	for _, m := range dashboard.SelectMilestones(all, dashboard.MilestoneQuery{Sort: dashboard.MilestoneSortRepo}) {
		got = append(got, m.Repo)
	}

	assert.Equal(t, ordered, got)
}

func TestQueryMilestones_PagesAndKeepsAPageWithinTheList(t *testing.T) {
	t.Parallel()

	all := []dashboard.RepoMilestone{}
	for n := range 30 {
		all = append(all, queryMilestone(n+1, nil))
	}

	for name, c := range map[string]struct {
		page, perPage, wantPage, wantPerPage, first, rows int
	}{
		"defaults":       {0, 0, 1, 25, 1, 25},
		"second":         {2, 0, 2, 25, 26, 5},
		"past the last":  {9, 10, 3, 10, 21, 10},
		"a huge number":  {int(^uint(0) >> 1), 100, 1, 100, 1, 30},
		"over the limit": {1, 500, 1, 100, 1, 30},
	} {
		got := dashboard.QueryMilestones(all, dashboard.MilestoneQuery{Page: c.page, PerPage: c.perPage})

		assert.Equal(t, c.wantPage, got.Page, name)
		assert.Equal(t, c.wantPerPage, got.PerPage, name)
		assert.Len(t, got.Milestones, c.rows, name)
		assert.Equal(t, c.first, got.Milestones[0].Number, name)
		assert.Equal(t, 30, got.Total, name)
		assert.Equal(t, 30, got.All, name)
	}

	none := dashboard.QueryMilestones(nil, dashboard.MilestoneQuery{Page: 4})
	assert.Equal(t, 1, none.Page)
	assert.NotNil(t, none.Milestones)
}

func TestQueryMilestones_CountsEachChoiceUnderTheOtherFilters(t *testing.T) {
	t.Parallel()

	all := []dashboard.RepoMilestone{
		queryMilestone(1, dueOn("2026-03-01")),
		queryMilestone(2, dueOn("2026-03-11")),
		queryMilestone(3, func(m *dashboard.RepoMilestone) { m.State = dashboard.MilestoneClosed }),
		queryMilestone(4, func(m *dashboard.RepoMilestone) { m.Forge = dashboard.ForgeForgejo }),
		queryMilestone(5, func(m *dashboard.RepoMilestone) { m.Title = "other" }),
	}

	got := dashboard.QueryMilestones(all, dashboard.MilestoneQuery{
		State: dashboard.MilestoneOpen, Forge: dashboard.ForgeGitHub, Search: "v1", Today: queryToday,
	})

	assert.Equal(t, 2, got.Total)
	assert.Equal(t, 5, got.All)
	assert.Equal(t, dashboard.MilestoneCounts{
		State: dashboard.MilestoneStateCounts{Open: 2, Closed: 1, All: 3},
		Due:   dashboard.MilestoneDueCounts{Any: 2, Overdue: 1, Soon: 1, None: 0},
		// A forge on the list keeps its key when the filters leave it nothing.
		Forge: map[string]int{"all": 3, "github": 2, "forgejo": 1},
	}, got.Counts)

	closed := dashboard.QueryMilestones(all, dashboard.MilestoneQuery{State: dashboard.MilestoneClosed})
	assert.Equal(t, map[string]int{"all": 1, "github": 1, "forgejo": 0}, closed.Counts.Forge)
}
