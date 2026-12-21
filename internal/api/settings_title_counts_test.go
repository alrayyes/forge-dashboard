package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ignoredTitleCounts (#1677) says, per saved pattern, how many of the
// viewer's open issues it matches on its own.

const countsToken = "counts-token" // #nosec G101 -- a fake test fixture, not a real credential

func countIssue(n int, repo, title string) dashboard.Issue {
	return dashboard.Issue{Forge: dashboard.ForgeGitHub, Repo: repo, Number: n, Title: title}
}

// countsServer is a server whose users get the issues their GitHub token maps
// to in byToken, and registers the first user.
func countsServer(t *testing.T, byToken map[string][]dashboard.Issue) *httptest.Server {
	t.Helper()

	return newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		issues, ok := byToken[strings.TrimSuffix(strings.TrimPrefix(c.ForgejoURL, "https://"), ".test")]
		if !ok {
			return nil
		}

		return []dashboard.Source{&fakeConfiguredSource{
			health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
			issues: issues,
		}}
	})
}

// signInWithBoard registers a user, saves their token and waits for the board
// to hold want issues, so the viewer has a snapshot.
func signInWithBoard(t *testing.T, srv *httptest.Server, want int) *http.Cookie {
	t.Helper()

	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool {
		issues, _ := fetchDashboard(t, srv.URL, cookie)["issues"].([]any)

		return len(issues) == want
	}, pollBudget, 10*time.Millisecond)

	return cookie
}

func TestSettingsGet_IgnoredTitleCounts_CountsEachPatternsOpenIssuesInOrder(t *testing.T) {
	t.Parallel()
	issues := []dashboard.Issue{
		countIssue(1, "a/x", "Weekly report 1"), countIssue(2, "a/x", "Weekly report 2"), countIssue(3, "a/x", "Weekly report 3"),
		countIssue(4, "a/x", "stale branch"),
		countIssue(5, "a/x", "A real bug"),
	}
	srv := countsServer(t, map[string][]dashboard.Issue{countsToken: issues})
	cookie := signInWithBoard(t, srv, 5)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["^weekly report","STALE","nothing matches"]}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool { return getSettings(t, srv.URL, cookie).IgnoredTitleCounts[0] != nil }, pollBudget, 10*time.Millisecond)

	got := getSettings(t, srv.URL, cookie)

	assert.Equal(t, []*int{new(3), new(1), new(0)}, got.IgnoredTitleCounts, "order and length follow ignoredTitles; 0 is a real count here")
}

func TestSettingsGet_IgnoredTitleCounts_AnIssueTwoPatternsMatchCountsForBoth(t *testing.T) {
	t.Parallel()
	issues := []dashboard.Issue{countIssue(1, "a/x", "Weekly stale report"), countIssue(2, "a/x", "Other")}
	srv := countsServer(t, map[string][]dashboard.Issue{countsToken: issues})
	cookie := signInWithBoard(t, srv, 2)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["weekly","stale"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	var got []*int
	require.Eventually(t, func() bool {
		got = getSettings(t, srv.URL, cookie).IgnoredTitleCounts

		return got[0] != nil
	}, pollBudget, 10*time.Millisecond)

	assert.Equal(t, []*int{new(1), new(1)}, got)
	assert.InDelta(t, 1, fetchDashboard(t, srv.URL, cookie)["settingsHiddenIssueCount"], 0, "one issue hidden, counted by both patterns")
}

func TestSettingsGet_IgnoredTitleCounts_LeavesOutIssuesOfIgnoredRepos(t *testing.T) {
	t.Parallel()
	issues := []dashboard.Issue{countIssue(1, "a/x", "Weekly one"), countIssue(2, "a/muted", "Weekly two")}
	srv := countsServer(t, map[string][]dashboard.Issue{countsToken: issues})
	cookie := signInWithBoard(t, srv, 2)
	resp := postRepoIgnoreAction(t, srv.URL, cookie, "a/muted", false, true)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["weekly"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	var got []*int
	require.Eventually(t, func() bool {
		got = getSettings(t, srv.URL, cookie).IgnoredTitleCounts

		return got[0] != nil
	}, pollBudget, 10*time.Millisecond)

	assert.Equal(t, []*int{new(1)}, got, "the same issues settingsHiddenIssueCount works from")
}

// gatedSource blocks its first fetch until release is closed, so the viewer's
// first refresh stays unfinished.
type gatedSource struct {
	release chan struct{}
	issues  []dashboard.Issue
}

func (s *gatedSource) Fetch(ctx context.Context) dashboard.Result {
	select {
	case <-s.release:
	case <-ctx.Done():
	}

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Issues: s.issues,
	}
}

func (s *gatedSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func TestSettingsGet_IgnoredTitleCounts_AreNullUntilTheFirstRefreshFinishes(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	src := &gatedSource{release: release, issues: []dashboard.Issue{countIssue(1, "a/x", "Weekly one")}}
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+countsToken+".test" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, put := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["weekly","stale"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	assert.Equal(t, []any{nil, nil}, put["ignoredTitleCounts"], "the save answers before any refresh: unknown, not 0")
	assert.Equal(t, []*int{nil, nil}, getSettings(t, srv.URL, cookie).IgnoredTitleCounts)

	close(release)
	require.Eventually(t, func() bool { return getSettings(t, srv.URL, cookie).IgnoredTitleCounts[0] != nil }, pollBudget, 10*time.Millisecond)
	assert.Equal(t, []*int{new(1), new(0)}, getSettings(t, srv.URL, cookie).IgnoredTitleCounts)
}

func TestSettingsGet_IgnoredTitleCounts_AreNullWithNoSnapshotAndEmptyWithNoPatterns(t *testing.T) {
	t.Parallel()
	srv, service, _ := newTestServerWithSourcesAndService(t, func(settingspkg.Credentials) []dashboard.Source { return nil })
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, _ := putSettings(t, srv.URL, `{"ignoredTitles":["weekly"]}`, cookie)
	require.Equal(t, http.StatusOK, status)
	service.Stop() // a restart: the viewer has no snapshot until they refresh again
	assert.Equal(t, []*int{nil}, getSettings(t, srv.URL, cookie).IgnoredTitleCounts, "no snapshot")

	status, put := putSettings(t, srv.URL, `{"ignoredTitles":[]}`, cookie)
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, []any{}, put["ignoredTitleCounts"], "[] on the wire, never null")
}

func TestSettingsPut_IgnoredTitleCounts_FollowTheListJustSaved(t *testing.T) {
	t.Parallel()
	issues := []dashboard.Issue{
		countIssue(1, "a/x", "Weekly one"), countIssue(2, "a/x", "Weekly two"), countIssue(3, "a/x", "Stale one"),
	}
	srv := countsServer(t, map[string][]dashboard.Issue{countsToken: issues})
	cookie := signInWithBoard(t, srv, 3)

	_, first := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["weekly"]}`, cookie)
	assert.Equal(t, []any{float64(2)}, first["ignoredTitleCounts"])
	// The save restarted the refresh; wait for the new snapshot before the next.
	require.Eventually(t, func() bool { return getSettings(t, srv.URL, cookie).IgnoredTitleCounts[0] != nil }, pollBudget, 10*time.Millisecond)

	_, second := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["stale","weekly one","zzz"]}`, cookie)
	assert.Equal(t, []any{float64(1), float64(1), float64(0)}, second["ignoredTitleCounts"], "counted against the new patterns, not the old")
}

// A first refresh that fails leaves a snapshot with a stamp and nothing in it.
// That is not "no issues match": the answer is still unknown.
func TestSettingsGet_IgnoredTitleCounts_AreNullWhenTheOnlyForgeIsUnreachable(t *testing.T) {
	t.Parallel()
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+countsToken+".test" {
			return nil
		}

		return []dashboard.Source{&fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: false, Error: "down"}}}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["weekly"]}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool {
		forges, _ := fetchDashboard(t, srv.URL, cookie)["forges"].([]any)

		return len(forges) == 1
	}, pollBudget, 10*time.Millisecond, "the first refresh has finished and failed")

	assert.Equal(t, []*int{nil}, getSettings(t, srv.URL, cookie).IgnoredTitleCounts)
}

func TestSettingsGet_IgnoredTitleCounts_AReachableForgeWithNoMatchesCountsZero(t *testing.T) {
	t.Parallel()
	srv := countsServer(t, map[string][]dashboard.Issue{countsToken: {countIssue(1, "a/x", "A real bug")}})
	cookie := signInWithBoard(t, srv, 1)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+countsToken+`.test","ignoredTitles":["weekly"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	require.Eventually(t, func() bool { return getSettings(t, srv.URL, cookie).IgnoredTitleCounts[0] != nil }, pollBudget, 10*time.Millisecond)

	assert.Equal(t, []*int{new(0)}, getSettings(t, srv.URL, cookie).IgnoredTitleCounts)
}
