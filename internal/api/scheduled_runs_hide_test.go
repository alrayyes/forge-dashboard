package api_test

import (
	"bufio"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// scheduledServer follows one GitHub repository whose scheduled runs a test
// reports by webhook.
type scheduledServer struct {
	needsYouServer
	token, secret string
}

func newScheduledServer(t *testing.T) *scheduledServer {
	t.Helper()
	source := &fakeConfiguredSource{
		health:   dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		repos:    []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal"}},
		branches: []dashboard.MainBranch{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal", Branch: "main", Status: dashboard.MainBranchPassed, FailingJobs: []string{}}},
	}
	var store *settings.Store
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, func(d *api.Deps) { store = d.SettingsStore })
	s := &scheduledServer{t: t, url: srvURL, cookie: cookie, store: store}
	s.token, s.secret = webhookCredentials(t, srvURL, cookie)

	return s
}

// finished delivers the end of nightly.yml's scheduled run id, a two digit
// number that is also the minute it finished at.
func (s *scheduledServer) finished(id, conclusion string) {
	s.t.Helper()
	body := `{"action":"completed","workflow_run":{"id":` + id + `,"event":"schedule","path":".github/workflows/nightly.yml",` +
		`"head_sha":"5555555555555555555555555555555555555555","status":"completed","conclusion":"` + conclusion + `",` +
		`"html_url":"https://github.com/demo-lab/portal/actions/runs/` + id + `","updated_at":"2026-12-26T02:` + id + `:00Z"},` + accessRepoBody + `}`
	req, err := http.NewRequest(http.MethodPost, s.url+"/api/webhooks/github/"+s.token, strings.NewReader(body))
	require.NoError(s.t, err)
	req.Header.Set("X-GitHub-Event", "workflow_run")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), s.secret))
	resp, err := testClient(s.t).Do(req)
	require.NoError(s.t, err)
	_ = resp.Body.Close()
	require.Equal(s.t, http.StatusNoContent, resp.StatusCode)
}

// failures reads the one row's scheduled failures from GET /api/v1/main-branches.
func (s *scheduledServer) failures() []listedNeedsYou {
	s.t.Helper()
	req, got := record(s.t, http.MethodGet, s.url+"/api/v1/main-branches", s.cookie)
	require.Equal(s.t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(s.t, req, got)
	var body struct {
		Branches []struct {
			ScheduledFailures []listedNeedsYou `json:"scheduledFailures"`
		} `json:"branches"`
	}
	require.NoError(s.t, json.Unmarshal(got.body, &body))
	require.Len(s.t, body.Branches, 1)

	return body.Branches[0].ScheduledFailures
}

// dashboardFailures is failures as GET /api/v1/dashboard lists them.
func (s *scheduledServer) dashboardFailures() []listedNeedsYou {
	s.t.Helper()
	status, _, raw := accessCall(s.t, http.MethodGet, s.url+"/api/v1/dashboard", s.cookie, "")
	require.Equal(s.t, http.StatusOK, status)
	var body struct {
		MainBranches struct {
			Branches []struct {
				ScheduledFailures []listedNeedsYou `json:"scheduledFailures"`
			} `json:"branches"`
		} `json:"mainBranches"`
	}
	require.NoError(s.t, json.Unmarshal([]byte(raw), &body))
	require.Len(s.t, body.MainBranches.Branches, 1)

	return body.MainBranches.Branches[0].ScheduledFailures
}

func scheduledHide(id string, days int) string {
	return strings.Replace(needsYouBody("scheduledFailure", "github", id, days), "o/r", "demo-lab/portal", 1)
}

// A nightly that keeps failing has a new run every night, so a hide is of the
// streak of failures, not of one run.
func TestNeedsYouHide_AFailedScheduledRunStaysHiddenUntilItPasses(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.failures()
	s.finished("41", "failure")

	got := s.failures()
	require.Len(t, got, 1)
	assert.Equal(t, "nightly.yml@2026-12-26T02:41:00Z", got[0].HideID)
	assert.False(t, got[0].Hidden)

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", scheduledHide(got[0].HideID, 7)))
	for _, list := range [][]listedNeedsYou{s.failures(), s.dashboardFailures()} {
		require.Len(t, list, 1)
		assert.True(t, list[0].Hidden)
		require.NotNil(t, list[0].HiddenUntil)
		assert.WithinDuration(t, time.Now().AddDate(0, 0, 7), *list[0].HiddenUntil, time.Minute)
	}

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/unhide", scheduledHide(got[0].HideID, 0)))
	assert.False(t, s.failures()[0].Hidden)

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", scheduledHide(got[0].HideID, 7)))
	for _, run := range [][2]string{{"42", "failure"}, {"43", "cancelled"}, {"44", "skipped"}, {"45", "failure"}} {
		s.finished(run[0], run[1])
		next := s.failures()
		require.Len(t, next, 1)
		assert.True(t, next[0].Hidden, "after a %s run", run[1])
		assert.Equal(t, got[0].HideID, next[0].HideID)
	}

	s.finished("46", "success")
	assert.Empty(t, s.failures())
	hides, err := s.store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)
	assert.Empty(t, hides, "the hide is forgotten once the failure clears")

	s.finished("47", "failure")
	again := s.failures()
	require.Len(t, again, 1)
	assert.Equal(t, "nightly.yml@2026-12-26T02:47:00Z", again[0].HideID)
	assert.False(t, again[0].Hidden)
}

func TestDashboardStream_AScheduledFailureAloneSaysNeedsYou(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.failures()

	req, err := http.NewRequest(http.MethodGet, s.url+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(s.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)
	// until reads events up to the named one and returns it.
	until := func(name string) namedEvent {
		t.Helper()
		for {
			select {
			case ev, ok := <-events:
				require.True(t, ok, "stream closed")
				if ev.name == name {
					return ev
				}
			case <-time.After(pollBudget):
				t.Fatalf("no %q event", name)
			}
		}
	}
	until("")

	s.finished("41", "failure")
	until("needsYou")
	assert.Contains(t, until("subject").data, `"hideId":"nightly.yml@2026-12-26T02:41:00Z"`)

	s.finished("42", "success")
	until("needsYou")
	assert.NotContains(t, until("subject").data, "scheduledFailures")
}
