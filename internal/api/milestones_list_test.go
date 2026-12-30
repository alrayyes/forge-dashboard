package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// milestoneListSource is a forge with one repository holding one finished
// milestone, whose reads it counts.
type milestoneListSource struct {
	releaseListSource

	milestoneReads atomic.Int64
	// release, when set, holds every read until it is closed.
	release chan struct{}
}

func (s *milestoneListSource) ReadsMilestones() bool { return true }

func (s *milestoneListSource) ListMilestones(ctx context.Context, _, _ string) ([]dashboard.RepoMilestone, error) {
	if s.release != nil {
		select {
		case <-s.release:
		case <-ctx.Done():
			return nil, fmt.Errorf("held read: %w", ctx.Err())
		}
	}
	s.milestoneReads.Add(1)

	return []dashboard.RepoMilestone{{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, Title: "v1", Description: "The first.",
		State: dashboard.MilestoneOpen, DueOn: "2026-12-31", OpenCount: 0, ClosedCount: 3,
		URL: "https://x/milestone/1", UpdatedAt: time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC),
	}}, nil
}

type listedMilestone struct {
	Forge       string  `json:"forge"`
	Repo        string  `json:"repo"`
	Number      int     `json:"number"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	State       string  `json:"state"`
	DueOn       *string `json:"dueOn"`
	OpenCount   int     `json:"openCount"`
	ClosedCount int     `json:"closedCount"`
}

type listedMilestones struct {
	Milestones []listedMilestone `json:"milestones"`
	Filling    bool              `json:"filling"`
	Forges     []struct {
		Forge      string     `json:"forge"`
		Readable   bool       `json:"readable"`
		LastReadAt *time.Time `json:"lastReadAt"`
		Pushed     *bool      `json:"pushed"`
	} `json:"forges"`
}

func listMilestonesOver(t *testing.T, srvURL string, cookie *http.Cookie, query string) listedMilestones {
	t.Helper()

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones"+query, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var list listedMilestones
	require.NoError(t, json.Unmarshal(got.body, &list))

	return list
}

func readingMilestones(d *api.Deps) { d.Service.SetMilestones(d.SettingsStore, time.Hour) }

func milestoneListServer(t *testing.T) (string, *http.Cookie, *milestoneListSource) {
	t.Helper()

	source := &milestoneListSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones)
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listMilestonesOver(t, srvURL, cookie, "").Milestones) == 1
	}, pollBudget, 10*time.Millisecond)

	return srvURL, cookie, source
}

// forgejoMilestoneSource is a Forgejo with one repository whose one milestone
// is open until closed is set, and whose reads it counts.
type forgejoMilestoneSource struct {
	milestoneListSource

	closed atomic.Bool
}

func (s *forgejoMilestoneSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (s *forgejoMilestoneSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/r"}},
	}
}

func (s *forgejoMilestoneSource) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	list, err := s.milestoneListSource.ListMilestones(ctx, owner, name)
	for i := range list {
		list[i].Forge = dashboard.ForgeForgejo
		if s.closed.Load() {
			list[i].State = dashboard.MilestoneClosed
		}
	}

	return list, err
}

func forgejoMilestoneServer(t *testing.T) (string, *http.Cookie, *forgejoMilestoneSource) {
	t.Helper()

	source := &forgejoMilestoneSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source, func(d *api.Deps) {
		d.Service.SetMilestones(d.SettingsStore, time.Hour)
	})
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listMilestonesOver(t, srvURL, cookie, "").Milestones) == 1
	}, pollBudget, 10*time.Millisecond)

	return srvURL, cookie, source
}

// backdateMilestoneRead makes the last read of o/r the given age, as if no
// issue event or hourly read had come since.
func backdateMilestoneRead(t *testing.T, srvURL string, forge dashboard.Forge, age time.Duration) {
	t.Helper()

	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	require.NoError(t, store.StartMilestoneRead(t.Context(), forge, "o/r"))
	list, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.NoError(t, store.SaveMilestoneRead(t.Context(), forge, "o/r", list, time.Now().Add(-age)))
}

func TestMilestonesList_ForgejoClosedMilestoneShowsOnTheVisitAfterTheBound(t *testing.T) {
	t.Parallel()

	srvURL, cookie, source := forgejoMilestoneServer(t)
	source.closed.Store(true)

	fresh := listMilestonesOver(t, srvURL, cookie, "?state=open")
	assert.Equal(t, []int{1}, milestoneNumbers(fresh), "a list read just now is served as it is")
	assert.Equal(t, int64(1), source.milestoneReads.Load())

	backdateMilestoneRead(t, srvURL, dashboard.ForgeForgejo, 5*time.Minute)
	open := listMilestonesOver(t, srvURL, cookie, "?state=open")
	closed := listMilestonesOver(t, srvURL, cookie, "?state=closed")

	assert.Empty(t, open.Milestones)
	assert.Equal(t, []int{1}, milestoneNumbers(closed))
	assert.Equal(t, int64(2), source.milestoneReads.Load(), "one read, shared by the visits after it")
}

func TestMilestonesList_GitHubListIsNotReadOnAVisit(t *testing.T) {
	t.Parallel()

	srvURL, cookie, source := milestoneListServer(t)
	backdateMilestoneRead(t, srvURL, dashboard.ForgeGitHub, 5*time.Minute)

	listMilestonesOver(t, srvURL, cookie, "")

	assert.Equal(t, int64(1), source.milestoneReads.Load())
}

func milestoneEvent(t *testing.T, srvURL, action, state string) {
	t.Helper()

	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	token, secret, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)
	deliverEvent(t, srvURL, token, secret, "milestone",
		`{"action":"`+action+`","milestone":{"number":2,"title":"v2","description":"The second.","state":"`+state+
			`","due_on":"2027-01-31T00:00:00Z","html_url":"https://x/milestone/2","updated_at":"2026-12-01T10:00:00Z",`+
			`"open_issues":4,"closed_issues":9},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)
}

func milestoneNumbers(l listedMilestones) []int {
	out := []int{}
	for _, m := range l.Milestones {
		out = append(out, m.Number)
	}

	return out
}

func TestMilestonesList_ShowsAMilestoneWithNoOpenIssuesAndItsClosedCount(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)

	list := listMilestonesOver(t, srvURL, cookie, "")

	require.Len(t, list.Milestones, 1)
	got := list.Milestones[0]
	assert.Equal(t, 0, got.OpenCount)
	assert.Equal(t, 3, got.ClosedCount)
	require.NotNil(t, got.DueOn)
	assert.Equal(t, "2026-12-31", *got.DueOn)
	assert.Equal(t, "The first.", got.Description)
	require.Len(t, list.Forges, 1)
	assert.True(t, list.Forges[0].Readable)
	assert.NotNil(t, list.Forges[0].LastReadAt)
	assert.False(t, list.Filling)
}

func TestMilestonesList_FollowsDeliveriesWithoutAForgeRead(t *testing.T) {
	t.Parallel()

	srvURL, cookie, source := milestoneListServer(t)

	milestoneEvent(t, srvURL, "created", "open")
	created := listMilestonesOver(t, srvURL, cookie, "")
	milestoneEvent(t, srvURL, "edited", "open")
	edited := listMilestonesOver(t, srvURL, cookie, "?state=open")
	milestoneEvent(t, srvURL, "closed", "closed")
	closed := listMilestonesOver(t, srvURL, cookie, "?state=closed")
	milestoneEvent(t, srvURL, "deleted", "closed")
	deleted := listMilestonesOver(t, srvURL, cookie, "")

	assert.Equal(t, []int{1, 2}, milestoneNumbers(created))
	assert.Equal(t, []int{1, 2}, milestoneNumbers(edited))
	assert.Equal(t, []int{2}, milestoneNumbers(closed))
	assert.Equal(t, "closed", closed.Milestones[0].State)
	assert.Equal(t, []int{1}, milestoneNumbers(deleted))
	assert.Equal(t, int64(1), source.milestoneReads.Load())
}

func TestMilestonesList_NarrowsToARepository(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)

	assert.Len(t, listMilestonesOver(t, srvURL, cookie, "?forge=github&repository=o/r").Milestones, 1)
	assert.Empty(t, listMilestonesOver(t, srvURL, cookie, "?repository=o/other").Milestones)
}

func TestMilestonesList_IsFillingWhileATrackedRepositoryIsUnread(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &milestoneListSource{})
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))

	require.Eventually(t, func() bool {
		list := listMilestonesOver(t, srvURL, cookie, "")

		return len(list.Forges) == 1 && list.Filling
	}, pollBudget, 10*time.Millisecond)
}

func TestMilestonesList_LeavesOutARepositoryIgnoredForPullRequests(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)
	stored, _ := testSettingsStores.Load(srvURL)
	require.NoError(t, stored.(*settingspkg.Store).IgnoreRepo(t.Context(), "github", "o/r", true, false))

	assert.Empty(t, listMilestonesOver(t, srvURL, cookie, "").Milestones)
}

// A page reads the list on a timer only for a forge that says it can't push
// every change (#9141).
func TestMilestonesList_SaysWhichForgePushesEveryMilestoneChange(t *testing.T) {
	t.Parallel()

	github, githubCookie, _ := milestoneListServer(t)
	forgejo, forgejoCookie, _ := forgejoMilestoneServer(t)

	for _, tc := range []struct {
		srvURL string
		cookie *http.Cookie
		want   bool
	}{{github, githubCookie, true}, {forgejo, forgejoCookie, false}} {
		forges := listMilestonesOver(t, tc.srvURL, tc.cookie, "").Forges

		require.Len(t, forges, 1)
		require.NotNil(t, forges[0].Pushed, forges[0].Forge)
		assert.Equal(t, tc.want, *forges[0].Pushed, forges[0].Forge)
	}
}

func TestContract_MilestonesListMatchesTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)

	for name, query := range map[string]string{
		"all":       "",
		"filtered":  "?forge=github&repository=o/r&state=open",
		"bad state": "?state=done",
		"bad forge": "?forge=gitlab",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones"+query, cookie)

			validateAgainstSpec(t, req, got)
			if name == "all" || name == "filtered" {
				assert.Equal(t, http.StatusOK, got.status, string(got.body))
			} else {
				assert.Equal(t, http.StatusBadRequest, got.status, string(got.body))
			}
		})
	}
}

func TestMCP_ListMilestones_AnswersTheSameAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "list_milestones", Arguments: map[string]any{"state": "open"}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	got, err := json.Marshal(plainStructured(t, result))
	require.NoError(t, err)
	_, want := record(t, http.MethodGet, srvURL+"/api/v1/milestones?state=open", cookie)
	assert.JSONEq(t, string(want.body), string(got))
}

type pagedMilestones struct {
	listedMilestones

	Total   *int `json:"total"`
	All     int  `json:"all"`
	Page    int  `json:"page"`
	PerPage int  `json:"perPage"`
	Counts  struct {
		State map[string]int `json:"state"`
		Due   map[string]int `json:"due"`
		Forge map[string]int `json:"forge"`
	} `json:"counts"`
}

// twoMilestoneServer holds #1, due 2026-12-31 with all closed, and #2, due
// 2027-01-31 with 9 of 13 closed.
func twoMilestoneServer(t *testing.T) (string, *http.Cookie) {
	t.Helper()

	srvURL, cookie, _ := milestoneListServer(t)
	milestoneEvent(t, srvURL, "created", "open")

	return srvURL, cookie
}

func pageMilestonesOver(t *testing.T, srvURL string, cookie *http.Cookie, query string) pagedMilestones {
	t.Helper()

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones"+query, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var list pagedMilestones
	require.NoError(t, json.Unmarshal(got.body, &list))

	return list
}

func TestMilestonesList_WithoutAPageAnswersTheWholeListAndNoCounts(t *testing.T) {
	t.Parallel()

	srvURL, cookie := twoMilestoneServer(t)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones", cookie)

	var keys map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(got.body, &keys))
	assert.ElementsMatch(t, []string{"milestones", "forges", "filling"}, slices.Collect(maps.Keys(keys)))
}

func TestMilestonesList_AnswersAPageWithItsCounts(t *testing.T) {
	t.Parallel()

	srvURL, cookie := twoMilestoneServer(t)

	got := pageMilestonesOver(t, srvURL, cookie, "?page=2&perPage=1&state=open&today=2026-12-26")

	require.NotNil(t, got.Total)
	assert.Equal(t, 2, *got.Total)
	assert.Equal(t, 2, got.All)
	assert.Equal(t, 2, got.Page)
	assert.Equal(t, 1, got.PerPage)
	assert.Equal(t, []int{2}, milestoneNumbers(got.listedMilestones), "due date order by default")
	assert.Equal(t, map[string]int{"open": 2, "closed": 0, "all": 2}, got.Counts.State)
	assert.Equal(t, map[string]int{"any": 2, "overdue": 0, "soon": 1, "none": 0}, got.Counts.Due)
	assert.Equal(t, map[string]int{"all": 2, "github": 2}, got.Counts.Forge)

	none := pageMilestonesOver(t, srvURL, cookie, "?page=1&q=nothing&today=2026-12-26")
	require.NotNil(t, none.Total)
	assert.Zero(t, *none.Total)
	assert.Empty(t, none.Milestones)
}

func TestMilestonesList_FiltersSortsAndSearchesWithoutAPage(t *testing.T) {
	t.Parallel()

	srvURL, cookie := twoMilestoneServer(t)

	for query, want := range map[string][]int{
		"?sort=progress":             {1, 2},
		"?sort=updated":              {2, 1},
		"?due=soon&today=2026-12-26": {1},
		"?q=SECOND":                  {2},
		"?due=none":                  {},
	} {
		assert.Equal(t, want, milestoneNumbers(listMilestonesOver(t, srvURL, cookie, query)), query)
	}
}

func TestMilestonesList_RefusesABadParameter(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)

	for _, query := range []string{
		"?page=1", "?perPage=10", "?due=soon", "?due=overdue", "?due=later",
		"?today=26-12-2026", "?sort=title",
		"?page=0&today=2026-12-26", "?page=x&today=2026-12-26",
		"?perPage=101&today=2026-12-26", "?perPage=0&today=2026-12-26",
	} {
		req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones"+query, cookie)

		assert.Equal(t, http.StatusBadRequest, got.status, query)
		validateAgainstSpec(t, req, got)
	}
}

func TestMCP_ListMilestones_PagesAsTheHTTPEndpointDoes(t *testing.T) {
	t.Parallel()

	srvURL, cookie := twoMilestoneServer(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "list_milestones", Arguments: map[string]any{
		"page": 1, "perPage": 1, "today": "2026-12-26", "sort": "updated", "q": "v",
	}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	got, err := json.Marshal(plainStructured(t, result))
	require.NoError(t, err)
	_, want := record(t, http.MethodGet, srvURL+"/api/v1/milestones?page=1&perPage=1&today=2026-12-26&sort=updated&q=v", cookie)
	assert.JSONEq(t, string(want.body), string(got))
}
