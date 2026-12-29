package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeScheduledRerunSource is a forge that can rerun a run by its id.
type fakeScheduledRerunSource struct {
	fakeConfiguredSource
	err     error
	blocked string
	reruns  []string
}

func (f *fakeScheduledRerunSource) RerunChecksBlockedReason() string { return f.blocked }

func (f *fakeScheduledRerunSource) RerunScheduledRun(_ context.Context, owner, name string, runID int64) error {
	f.reruns = append(f.reruns, fmt.Sprintf("%s/%s#%d", owner, name, runID))

	return f.err
}

func newScheduledRerunSource() *fakeScheduledRerunSource {
	return &fakeScheduledRerunSource{
		health:   dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		repos:    []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal"}},
		branches: []dashboard.MainBranch{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal", Branch: "main", Status: dashboard.MainBranchPassed, FailingJobs: []string{}}},
	}
}

// newScheduledRerunServer follows demo-lab/portal, whose nightly.yml run 41
// failed age ago.
func newScheduledRerunServer(t *testing.T, source *fakeScheduledRerunSource, age time.Duration, wrapped ...dashboard.Source) (*scheduledServer, string) {
	t.Helper()
	var served dashboard.Source = source
	if len(wrapped) > 0 {
		served = wrapped[0]
	}
	var store *settings.Store
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, served, func(d *api.Deps) { store = d.SettingsStore })
	s := &scheduledServer{t: t, url: srvURL, cookie: cookie, store: store}
	s.token, s.secret = webhookCredentials(t, srvURL, cookie)
	s.ranAt("41", "failure", time.Now().Add(-age))

	return s, srvURL
}

// ranAt delivers the end of a scheduled run of nightly.yml.
func (s *scheduledServer) ranAt(id, conclusion string, at time.Time) {
	s.t.Helper()
	body := `{"action":"completed","workflow_run":{"id":` + id + `,"event":"schedule","path":".github/workflows/nightly.yml",` +
		`"head_sha":"5555555555555555555555555555555555555555","status":"completed","conclusion":"` + conclusion + `",` +
		`"html_url":"https://github.com/demo-lab/portal/actions/runs/` + id + `","updated_at":"` + at.UTC().Format(time.RFC3339) + `"},` + accessRepoBody + `}`
	req, err := http.NewRequest(http.MethodPost, s.url+"/api/webhooks/github/"+s.token, strings.NewReader(body))
	require.NoError(s.t, err)
	req.Header.Set("X-GitHub-Event", "workflow_run")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), s.secret))
	resp, err := testClient(s.t).Do(req)
	require.NoError(s.t, err)
	_ = resp.Body.Close()
	require.Equal(s.t, http.StatusNoContent, resp.StatusCode)
}

const scheduledRerunBody = `{"forge":"github","fullName":"demo-lab/portal","workflow":"nightly.yml"}`

func postScheduledRerun(t *testing.T, srvURL string, cookie *http.Cookie, body string) (int, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/v1/scheduled-workflows/rerun-checks", strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	if cookie != nil {
		req.AddCookie(cookie)
	}
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, string(raw)
}

func turnOffNightly(t *testing.T, s *scheduledServer) {
	t.Helper()
	require.NoError(t, s.store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
		[]dashboard.WorkflowSchedule{{
			File: "nightly.yml", Name: "nightly", URL: "https://x/nightly.yml",
			State: dashboard.WorkflowDisabledManually, Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}},
		}}, time.Now()))
}

func TestScheduledRerun_RerunsTheKeptRunByItsID(t *testing.T) {
	t.Parallel()
	source := newScheduledRerunSource()
	s, srvURL := newScheduledRerunServer(t, source, time.Hour)

	status, raw := postScheduledRerun(t, srvURL, s.cookie, scheduledRerunBody)

	require.Equal(t, http.StatusNoContent, status, raw)
	assert.Equal(t, []string{"demo-lab/portal#41"}, source.reruns)
}

func TestScheduledRerun_OnlyARunTheServerHolds(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		body   string
		status int
	}{
		"a workflow with no failure":   {`{"forge":"github","fullName":"demo-lab/portal","workflow":"other.yml"}`, http.StatusNotFound},
		"a repository not followed":    {`{"forge":"github","fullName":"demo-lab/other","workflow":"nightly.yml"}`, http.StatusNotFound},
		"no workflow named":            {`{"forge":"github","fullName":"demo-lab/portal"}`, http.StatusBadRequest},
		"a fullName that isn't a repo": {`{"forge":"github","fullName":"..","workflow":"nightly.yml"}`, http.StatusBadRequest},
		"not JSON":                     {`{`, http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newScheduledRerunSource()
			s, srvURL := newScheduledRerunServer(t, source, time.Hour)

			status, raw := postScheduledRerun(t, srvURL, s.cookie, tc.body)

			assert.Equal(t, tc.status, status, raw)
			assert.Empty(t, source.reruns)
		})
	}
}

func TestScheduledRerun_NeedsASession(t *testing.T) {
	t.Parallel()
	source := newScheduledRerunSource()
	_, srvURL := newScheduledRerunServer(t, source, time.Hour)

	status, raw := postScheduledRerun(t, srvURL, nil, scheduledRerunBody)

	assert.Equal(t, http.StatusUnauthorized, status, raw)
	assert.Empty(t, source.reruns)
}

func TestScheduledRerun_AForgeRefusalSaysWhy(t *testing.T) {
	t.Parallel()
	source := newScheduledRerunSource()
	source.err = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: io.EOF}
	s, srvURL := newScheduledRerunServer(t, source, time.Hour)

	status, raw := postScheduledRerun(t, srvURL, s.cookie, scheduledRerunBody)

	assert.Equal(t, http.StatusForbidden, status, raw)
	assert.Contains(t, raw, `"code":"permission"`)
}

// GitHub says 403 for these too, so the endpoint is driven by what the real
// client makes of the reply.
func TestScheduledRerun_AGitHub403ThatIsNotAboutPermission(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		message, code string
		status        int
	}{
		{"This workflow run is already running", "forge_refused", http.StatusConflict},
		{"Unable to retry this workflow run because it was created over a month ago", "forge_refused", http.StatusConflict},
		{"Resource not accessible by integration", "permission", http.StatusForbidden},
	} {
		t.Run(tc.message, func(t *testing.T) {
			t.Parallel()
			forge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(http.StatusForbidden)
				_ = json.NewEncoder(w).Encode(map[string]any{"message": tc.message})
			}))
			t.Cleanup(forge.Close)
			source := newScheduledRerunSource()
			source.err = github.NewClient("test-token", forge.URL).RerunScheduledRun(t.Context(), "demo-lab", "portal", 41)
			s, srvURL := newScheduledRerunServer(t, source, time.Hour)

			status, raw := postScheduledRerun(t, srvURL, s.cookie, scheduledRerunBody)

			assert.Equal(t, tc.status, status, raw)
			assert.Contains(t, raw, `"code":"`+tc.code+`"`)
			if tc.status == http.StatusConflict {
				assert.Contains(t, raw, tc.message)
			}
		})
	}
}

type listedRerun struct {
	RunID     int64  `json:"runId"`
	Available bool   `json:"available"`
	Code      string `json:"code"`
	Reason    string `json:"reason"`
}

// rowRerun is what the failed run on GET /api/v1/main-branches says of a rerun.
func rowRerun(t *testing.T, s *scheduledServer, path string) listedRerun {
	t.Helper()
	req, got := record(t, http.MethodGet, s.url+path, s.cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var body struct {
		Branches []struct {
			ScheduledFailures []struct {
				Rerun *listedRerun `json:"rerun"`
			} `json:"scheduledFailures"`
		} `json:"branches"`
		MainBranches struct {
			Branches []struct {
				ScheduledFailures []struct {
					Rerun *listedRerun `json:"rerun"`
				} `json:"scheduledFailures"`
			} `json:"branches"`
		} `json:"mainBranches"`
	}
	require.NoError(t, json.Unmarshal(got.body, &body))
	rows := body.Branches
	rows = append(rows, body.MainBranches.Branches...)
	require.Len(t, rows, 1, string(got.body))
	require.Len(t, rows[0].ScheduledFailures, 1, string(got.body))
	require.NotNil(t, rows[0].ScheduledFailures[0].Rerun, string(got.body))

	return *rows[0].ScheduledFailures[0].Rerun
}

func TestScheduledRerun_TheRowsSayWhetherItCanRun(t *testing.T) {
	t.Parallel()

	for _, path := range []string{"/api/v1/main-branches", "/api/v1/dashboard"} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()
			s, _ := newScheduledRerunServer(t, newScheduledRerunSource(), time.Hour)

			assert.Equal(t, listedRerun{RunID: 41, Available: true}, rowRerun(t, s, path))

			turnOffNightly(t, s)
			got := rowRerun(t, s, path)
			assert.False(t, got.Available)
			assert.Equal(t, "workflow_disabled", got.Code)
			assert.NotEmpty(t, got.Reason)
		})
	}
}

func TestScheduledRerun_RefusesWhatTheRowSaysCannotRun(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		age     time.Duration
		arrange func(*testing.T, *scheduledServer)
		blocked string
		health  func(*dashboard.ForgeHealth)
		code    string
		refusal string
	}{
		"over 30 days old": {age: 31 * 24 * time.Hour, code: "run_too_old", refusal: "rerun_unsupported"},
		"turned off":       {arrange: turnOffNightly, code: "workflow_disabled", refusal: "rerun_unsupported"},
		"no rerun route":   {blocked: "Too old a forge.", code: "rerun_unsupported", refusal: "rerun_unsupported"},
		"unreadable":       {health: func(h *dashboard.ForgeHealth) { h.Reachable = false }, code: "forge_unreachable", refusal: "forge_unreachable"},
		"rate limited": {health: func(h *dashboard.ForgeHealth) {
			h.RateLimitREST = &dashboard.RateLimit{Limit: 5000, ResetsAt: time.Now().Add(time.Hour)}
		}, code: "rate_limited", refusal: "rate_limited"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newScheduledRerunSource()
			source.blocked = tc.blocked
			if tc.health != nil {
				tc.health(&source.health)
			}
			s, srvURL := newScheduledRerunServer(t, source, max(tc.age, time.Hour))
			if tc.arrange != nil {
				tc.arrange(t, s)
			}
			assert.Equal(t, tc.code, rowRerun(t, s, "/api/v1/main-branches").Code)

			status, raw := postScheduledRerun(t, srvURL, s.cookie, scheduledRerunBody)

			assert.Equal(t, http.StatusConflict, status, raw)
			assert.Contains(t, raw, `"code":"`+tc.refusal+`"`)
			assert.Empty(t, source.reruns)
		})
	}
}

func TestScheduledRerun_APassingRerunEndsTheStreak(t *testing.T) {
	t.Parallel()
	s, _ := newScheduledRerunServer(t, newScheduledRerunSource(), 2*time.Hour)
	require.Len(t, s.failures(), 1)

	// The same run id, finished later: a rerun.
	s.ranAt("41", "success", time.Now().Add(-time.Minute))

	assert.Empty(t, s.failures())
}

func TestScheduledRerun_TheScheduledListCarriesIt(t *testing.T) {
	t.Parallel()
	s, _ := newScheduledRerunServer(t, newScheduledRerunSource(), time.Hour)
	require.NoError(t, s.store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
		[]dashboard.WorkflowSchedule{
			{File: "nightly.yml", Name: "nightly", State: dashboard.WorkflowActive, Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}}},
			{File: "weekly.yml", Name: "weekly", State: dashboard.WorkflowActive, Schedules: []dashboard.CronLine{{Cron: "0 3 * * 1"}}},
		}, time.Now()))

	req, got := record(t, http.MethodGet, s.url+"/api/v1/scheduled-workflows", s.cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var body struct {
		Workflows []struct {
			Workflow string       `json:"workflow"`
			Rerun    *listedRerun `json:"rerun"`
		} `json:"workflows"`
	}
	require.NoError(t, json.Unmarshal(got.body, &body))

	require.Len(t, body.Workflows, 2)
	assert.Equal(t, &listedRerun{RunID: 41, Available: true}, body.Workflows[0].Rerun)
	assert.Nil(t, body.Workflows[1].Rerun)
}

// The run read for the list can be newer than the failure still held.
func TestScheduledRerun_TheScheduledListOffersNoneAfterAPass(t *testing.T) {
	t.Parallel()
	s, _ := newScheduledRerunServer(t, newScheduledRerunSource(), time.Hour)
	require.NoError(t, s.store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
		[]dashboard.WorkflowSchedule{
			{File: "nightly.yml", Name: "nightly", State: dashboard.WorkflowActive, Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}}},
		}, time.Now()))
	require.NoError(t, s.store.SaveScheduledLastRun(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml",
		&dashboard.ScheduleRun{ID: 42, Status: dashboard.ScheduleRunSuccess, FinishedAt: time.Now()}, time.Now()))

	_, got := record(t, http.MethodGet, s.url+"/api/v1/scheduled-workflows", s.cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.Contains(t, string(got.body), `"rerun":null`)
}

// Only a pass newer than the held failure takes the offer away: the last run
// read can be older than the failure a webhook told of.
func TestScheduledRerun_TheScheduledListGoesByTheNewerRun(t *testing.T) {
	t.Parallel()
	failedAt := time.Now().Add(-time.Hour)
	for name, tc := range map[string]struct {
		passed  dashboard.ScheduleRun
		offered bool
	}{
		"an older run passed":        {passed: dashboard.ScheduleRun{ID: 40, FinishedAt: failedAt.Add(-24 * time.Hour)}, offered: true},
		"a newer run passed":         {passed: dashboard.ScheduleRun{ID: 42, FinishedAt: failedAt.Add(time.Minute)}},
		"the same run passed later":  {passed: dashboard.ScheduleRun{ID: 41, FinishedAt: failedAt.Add(time.Minute)}},
		"the same run passed before": {passed: dashboard.ScheduleRun{ID: 41, FinishedAt: failedAt.Add(-time.Minute)}, offered: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _ := newScheduledRerunServer(t, newScheduledRerunSource(), time.Since(failedAt))
			require.NoError(t, s.store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
				[]dashboard.WorkflowSchedule{
					{File: "nightly.yml", Name: "nightly", State: dashboard.WorkflowActive, Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}}},
				}, time.Now()))
			tc.passed.Status = dashboard.ScheduleRunSuccess
			require.NoError(t, s.store.SaveScheduledLastRun(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml",
				&tc.passed, time.Now()))

			_, got := record(t, http.MethodGet, s.url+"/api/v1/scheduled-workflows", s.cookie)

			require.Equal(t, http.StatusOK, got.status, string(got.body))
			var body struct {
				Workflows []struct {
					Rerun *listedRerun `json:"rerun"`
				} `json:"workflows"`
			}
			require.NoError(t, json.Unmarshal(got.body, &body))
			require.Len(t, body.Workflows, 1)
			want := (*listedRerun)(nil)
			if tc.offered {
				want = &listedRerun{RunID: 41, Available: true}
			}
			assert.Equal(t, want, body.Workflows[0].Rerun)
		})
	}
}

func TestMCP_RerunScheduledRunChecks(t *testing.T) {
	t.Parallel()
	source := newScheduledRerunSource()
	s, _ := newScheduledRerunServer(t, source, time.Hour)
	session := connectMCP(t, s.url, createAPIToken(t, s.url, s.cookie))

	res, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "rerun_scheduled_run_checks",
		Arguments: map[string]any{"forge": "github", "fullName": "demo-lab/portal", "workflow": "nightly.yml"},
	})

	require.NoError(t, err)
	require.False(t, res.IsError, "%v", res.Content)
	assert.Equal(t, []string{"demo-lab/portal#41"}, source.reruns)
	assertDestructive(t, session, map[string]bool{"rerun_scheduled_run_checks": false})
}
