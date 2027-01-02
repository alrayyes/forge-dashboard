package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeScheduleHistorySource struct {
	forge   dashboard.Forge
	history dashboard.ScheduleHistory
	err     error
	hooked  bool
	reads   int
	asked   []string
}

func (f *fakeScheduleHistorySource) Forge() dashboard.Forge { return f.forge }

// Fetch lists alrayyes/a, so it is the one repository on the board.
func (f *fakeScheduleHistorySource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: f.forge, Reachable: true, RepoCount: 1},
		Repos:        []dashboard.Repo{{Forge: f.forge, FullName: "alrayyes/a", HasWebhook: f.hooked}},
		MainBranches: []dashboard.MainBranch{{Forge: f.forge, FullName: "alrayyes/a", Branch: "main"}},
	}
}

func (f *fakeScheduleHistorySource) WorkflowRunHistory(_ context.Context, owner, name, file string) (dashboard.ScheduleHistory, error) {
	f.reads++
	f.asked = []string{owner, name, file}

	return f.history, f.err
}

func sampleScheduleHistory() dashboard.ScheduleHistory {
	at := time.Date(2026, 12, 20, 3, 0, 0, 0, time.UTC)

	return dashboard.ScheduleHistory{
		URL:             "https://github.com/alrayyes/a/actions/workflows/nightly.yml",
		OlderRunsUnread: true,
		Runs: []dashboard.HistoryRun{
			{
				ID: 10, Status: dashboard.ScheduleRunQueued, URL: "https://github.com/alrayyes/a/actions/runs/10", Commit: "d98f3c2", CreatedAt: at, Branch: "topic",
				Trigger: dashboard.TriggerHand, Actor: "demo-a",
			},
			{
				ID: 9, Status: dashboard.ScheduleRunSuccess, URL: "https://github.com/alrayyes/a/actions/runs/9", Commit: "d98f3c2", CreatedAt: at, StartedAt: at, FinishedAt: at.Add(time.Minute),
				Trigger: dashboard.TriggerSchedule,
			},
		},
	}
}

func scheduleHistoryURL(srvURL, forge, fullName, workflow string) string {
	q := url.Values{"forge": {forge}, "fullName": {fullName}, "workflow": {workflow}}

	return srvURL + "/api/v1/scheduled-workflows/runs?" + q.Encode()
}

func TestContract_ScheduledRunHistory(t *testing.T) {
	t.Parallel()

	source := &fakeScheduleHistorySource{forge: dashboard.ForgeGitHub, history: sampleScheduleHistory()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	req, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "github", "alrayyes/a", "nightly.yml"), cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	assert.Equal(t, []string{"alrayyes", "a", "nightly.yml"}, source.asked)
	var body map[string]any
	require.NoError(t, json.Unmarshal(got.body, &body))
	assert.Equal(t, "nightly.yml", body["workflow"])
	assert.Equal(t, "main", body["defaultBranch"])
	assert.Equal(t, true, body["olderRunsUnread"])
	items, ok := body["items"].([]any)
	require.True(t, ok)
	require.Len(t, items, 2)
	assert.Equal(t, map[string]any{
		"id": 10.0, "trigger": "workflow_dispatch", "status": "queued", "url": "https://github.com/alrayyes/a/actions/runs/10",
		"commit": "d98f3c2", "createdAt": "2026-12-20T03:00:00Z", "startedAt": nil, "finishedAt": nil, "actor": "demo-a", "branch": "topic",
	}, items[0])
	assert.NotContains(t, items[1], "actor")
	assert.NotContains(t, items[1], "branch")
}

func TestMCP_GetScheduledRunHistory_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	source := &fakeScheduleHistorySource{forge: dashboard.ForgeGitHub, history: sampleScheduleHistory()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_scheduled_run_history", Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/a", "workflow": "nightly.yml"}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	_, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "github", "alrayyes/a", "nightly.yml"), cookie)
	var httpContent map[string]any
	require.NoError(t, json.Unmarshal(got.body, &httpContent))
	assert.Equal(t, httpContent, plainStructured(t, result))
}

func TestScheduledRunHistory_Refusals(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		fullName, workflow string
		err                error
		signedOut          bool
		want               int
	}{
		"no workflow":      {fullName: "alrayyes/a", want: http.StatusBadRequest},
		"a path":           {fullName: "alrayyes/a", workflow: "../ci.yml", want: http.StatusBadRequest},
		"a query":          {fullName: "alrayyes/a", workflow: "a?b=1.yml", want: http.StatusBadRequest},
		"not a workflow":   {fullName: "alrayyes/a", workflow: "..", want: http.StatusBadRequest},
		"long workflow":    {fullName: "alrayyes/a", workflow: strings.Repeat("w", 252) + ".yml", want: http.StatusBadRequest},
		"bad name":         {fullName: "a", workflow: "nightly.yml", want: http.StatusBadRequest},
		"long name":        {fullName: "alrayyes/" + strings.Repeat("a", 247), workflow: "nightly.yml", want: http.StatusBadRequest},
		"not signed in":    {fullName: "alrayyes/a", workflow: "nightly.yml", signedOut: true, want: http.StatusUnauthorized},
		"forbidden":        {fullName: "alrayyes/a", workflow: "nightly.yml", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: assert.AnError}, want: http.StatusForbidden},
		"not found":        {fullName: "alrayyes/a", workflow: "nightly.yml", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: assert.AnError}, want: http.StatusNotFound},
		"rate limited":     {fullName: "alrayyes/a", workflow: "nightly.yml", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: assert.AnError}, want: http.StatusTooManyRequests},
		"the forge is out": {fullName: "alrayyes/a", workflow: "nightly.yml", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: assert.AnError}, want: http.StatusBadGateway},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &fakeScheduleHistorySource{forge: dashboard.ForgeGitHub, err: tc.err}
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
			if tc.signedOut {
				cookie = nil
			}

			req, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "github", tc.fullName, tc.workflow), cookie)

			assert.Equal(t, tc.want, got.status, string(got.body))
			validateAgainstSpec(t, req, got)
		})
	}
}

func TestScheduledRunHistory_ARepositoryNotOnTheBoardIs404AndNeverAsked(t *testing.T) {
	t.Parallel()

	source := &fakeScheduleHistorySource{forge: dashboard.ForgeGitHub}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	req, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "github", "alrayyes/other", "nightly.yml"), cookie)

	assert.Equal(t, http.StatusNotFound, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	assert.Zero(t, source.reads)
}

func TestScheduledRunHistory_AForgeThatCannotReadItIs400(t *testing.T) {
	t.Parallel()

	source := &fakeReleaseDetailerSource{forge: dashboard.ForgeForgejo}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

	req, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "forgejo", "alrayyes/a", "nightly.yml"), cookie)

	assert.Equal(t, http.StatusBadRequest, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}

// The kept history answers until a webhook reports a run of that workflow.
func TestScheduledRunHistory_IsReadAgainOnlyAfterARunOfTheWorkflowIsReported(t *testing.T) {
	t.Parallel()

	source := &fakeScheduleHistorySource{forge: dashboard.ForgeGitHub, history: sampleScheduleHistory(), hooked: true}
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	waitForRepos(t, svc)
	token, secret := webhookCredentials(t, srvURL, cookie)
	read := func() {
		_, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "github", "alrayyes/a", "nightly.yml"), cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
	}
	run := func(path string) {
		deliverEvent(t, srvURL, token, secret, "workflow_run", `{"action":"in_progress","workflow_run":{"id":11,"path":"`+path+`"},"repository":{"full_name":"alrayyes/a","name":"a","owner":{"login":"alrayyes"}}}`)
	}

	read()
	run(".github/workflows/ci.yml")
	read()
	assert.Equal(t, 1, source.reads)

	run(".github/workflows/nightly.yml")
	read()
	assert.Equal(t, 2, source.reads)
}

func TestScheduledRunHistory_AFailedReadIsNotKept(t *testing.T) {
	t.Parallel()

	source := &fakeScheduleHistorySource{forge: dashboard.ForgeGitHub, history: sampleScheduleHistory(), err: errors.New("boom")}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	read := func() int {
		req, got := record(t, http.MethodGet, scheduleHistoryURL(srvURL, "github", "alrayyes/a", "nightly.yml"), cookie)
		validateAgainstSpec(t, req, got)

		return got.status
	}

	assert.NotEqual(t, http.StatusOK, read())
	source.err = nil

	assert.Equal(t, http.StatusOK, read())
	assert.Equal(t, 2, source.reads)
}
