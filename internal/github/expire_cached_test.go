package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExpireCached_TheNextFetchReadsTheAdvisoriesAgain(t *testing.T) {
	t.Parallel()
	var hits, open atomic.Int32
	open.Store(1)
	client := advisoryFetchServer(t, &hits, func(w http.ResponseWriter, _ *http.Request) {
		alerts := []map[string]any{}
		if open.Load() == 1 {
			alerts = append(alerts, alert("low"))
		}
		writeJSON(t, w, alerts)
	})
	require.Equal(t, 1, advisoriesOf(t, client).Count)
	open.Store(0)

	client.ExpireCached()

	assert.Zero(t, advisoriesOf(t, client).Count)
}

func TestExpireCached_TheNextReadAsksForTheBranchRulesAgain(t *testing.T) {
	t.Parallel()
	var reads ruleReads
	var status atomic.Int32
	client := requiredChecksServer(t, ruleSource(t, &reads, &status))
	_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	client.ExpireCached()
	_, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	assert.EqualValues(t, 2, reads.protection.Load())
	assert.EqualValues(t, 2, reads.rulesets.Load())
}

// dropWhen makes a request fail without an answer while fail is set, as a
// timeout does.
func dropWhen(fail *atomic.Bool) func(*http.Request) {
	return func(*http.Request) {
		if fail.Load() {
			panic(http.ErrAbortHandler)
		}
	}
}

// interpose answers requests whose path ends in suffix with handle while on is
// set. Call it before the server's first request.
func interpose(srv *httptest.Server, suffix string, on *atomic.Bool, handle http.HandlerFunc) {
	next := srv.Config.Handler
	srv.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if on.Load() && strings.HasSuffix(r.URL.Path, suffix) {
			handle(w, r)

			return
		}
		next.ServeHTTP(w, r)
	})
}

func onlyPullRequest(t *testing.T, client *github.Client) dashboard.PullRequest {
	t.Helper()
	result := client.Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)

	return result.PullRequests[0]
}

func TestExpireCached_AFailedRereadKeepsTheUpToDateRule(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	var fail atomic.Bool
	srv := upToDateServerWith(t, "BEHIND", map[string]any{"strict": true}, &reads, dropWhen(&fail))
	client := github.NewClient("test-token", "", srv.URL)
	onlyPullRequest(t, client)
	fail.Store(true)

	client.ExpireCached()
	got := onlyPullRequest(t, client)

	require.NotNil(t, got.BaseRequiresUpToDate)
	assert.True(t, *got.BaseRequiresUpToDate)
}

func TestExpireCached_ARefusedClassicReadTakesTheRulesetsNewAnswer(t *testing.T) {
	t.Parallel()
	var reads, rulesReads atomic.Int32
	var relaxed atomic.Bool
	srv := upToDateServerRules(t, "BEHIND", nil, &reads, nil, strictRulesetHandler(t, true, &rulesReads))
	interpose(srv, "/rules/branches/main", &relaxed, strictRulesetHandler(t, false, &rulesReads))
	client := github.NewClient("test-token", "", srv.URL)
	onlyPullRequest(t, client)
	relaxed.Store(true)

	client.ExpireCached()
	got := onlyPullRequest(t, client)

	require.NotNil(t, got.BaseRequiresUpToDate)
	assert.False(t, *got.BaseRequiresUpToDate)
}

func TestExpireCached_AFailedRereadKeepsTheRequiredChecks(t *testing.T) {
	t.Parallel()
	var lookups atomic.Int32
	var fail atomic.Bool
	srv := unreportedChecksServer(t, "BLOCKED", []string{"check", "ci"}, []string{"check"}, &lookups)
	interpose(srv, "/protection/required_status_checks", &fail, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	})
	client := github.NewClient("test-token", "", srv.URL)
	require.Equal(t, []string{"ci"}, onlyPullRequest(t, client).PendingChecks)
	fail.Store(true)

	client.ExpireCached()
	got := onlyPullRequest(t, client)

	assert.Equal(t, []string{"ci"}, got.PendingChecks)
}

func TestExpireCached_UnchangedRulesLookNothingUpForACompleteCommit(t *testing.T) {
	t.Parallel()
	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED", []string{"check"}, []string{"check"}, &lookups)
	client := github.NewClient("test-token", "", srv.URL)
	onlyPullRequest(t, client)

	client.ExpireCached()
	onlyPullRequest(t, client)

	assert.EqualValues(t, 1, lookups.Load())
}

func TestExpireCached_AnAddedRequiredCheckMakesACompleteCommitPending(t *testing.T) {
	t.Parallel()
	var lookups atomic.Int32
	var added atomic.Bool
	srv := unreportedChecksServer(t, "BLOCKED", []string{"check"}, []string{"check"}, &lookups)
	interpose(srv, "/protection/required_status_checks", &added, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"contexts": []string{"check", "ci"}})
	})
	client := github.NewClient("test-token", "", srv.URL)
	onlyPullRequest(t, client)
	added.Store(true)

	client.ExpireCached()
	got := onlyPullRequest(t, client)

	assert.Equal(t, dashboard.CIPending, got.CI)
	assert.Equal(t, []string{"ci"}, got.PendingChecks)
}

func TestExpireCached_LeavesAnotherCredentialsAdvisoriesAlone(t *testing.T) {
	t.Parallel()
	var mine, theirs atomic.Int32
	noAlerts := func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) }
	shared := github.NewAdvisoryCache()
	first := advisoryFetchServer(t, &mine, noAlerts)
	second := advisoryFetchServer(t, &theirs, noAlerts)
	for credential, client := range map[string]*github.Client{"app-1": first, "app-2": second} {
		client.SetStats(nil, credential)
		client.ShareAdvisoryCache(shared)
		advisoriesOf(t, client)
	}

	first.ExpireCached()
	advisoriesOf(t, first)
	advisoriesOf(t, second)

	assert.EqualValues(t, 2, mine.Load())
	assert.EqualValues(t, 1, theirs.Load())
}

type expiringInstallation struct {
	fakeInstallation
	expired *atomic.Int32
}

func (e expiringInstallation) ExpireCached() { e.expired.Add(1) }

func TestMulti_ExpireCached_ReachesEveryInstallation(t *testing.T) {
	t.Parallel()
	var first, second atomic.Int32
	multi := github.NewMulti([]github.Member{
		{ID: 1, Source: expiringInstallation{fakeInstallation{answered("alice/a", 4000)}, &first}},
		{ID: 2, Source: expiringInstallation{fakeInstallation{answered("acme/b", 100)}, &second}},
	})

	multi.ExpireCached()

	assert.EqualValues(t, 1, first.Load())
	assert.EqualValues(t, 1, second.Load())
}
