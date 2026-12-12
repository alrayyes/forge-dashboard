package api_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func automationEvents(sink *eventSink) []serverevent.Event {
	var out []serverevent.Event
	for _, e := range sink.events() {
		if e.Type == serverevent.TypeAutomation {
			e.At = time.Time{}
			out = append(out, e)
		}
	}

	return out
}

func TestAutomationDecisionEvent(t *testing.T) {
	t.Parallel()

	t.Run("names the automation, what it decided and why", func(t *testing.T) {
		t.Parallel()
		e := api.AutomationDecisionEvent(dashboard.AutomationDecision{
			By: dashboard.AutomationMergeStack, Outcome: dashboard.DecisionWaiting, Reason: "rate_limited", Job: "abc",
			Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3,
		})

		assert.Equal(t, serverevent.TypeAutomation, e.Type)
		assert.Equal(t, "merge_stack", e.Subject)
		assert.Equal(t, "waiting", e.Code)
		assert.Equal(t, serverevent.SeverityInfo, e.Severity)
		assert.Equal(t, map[string]string{"forge": "github", "repo": "o/r", "number": "3", "reason": "rate_limited", "job": "abc"}, e.Attrs)
	})

	t.Run("warns on a failure", func(t *testing.T) {
		t.Parallel()
		for _, outcome := range []dashboard.DecisionOutcome{
			dashboard.DecisionFailed, dashboard.DecisionRefused, dashboard.DecisionNotArmed, dashboard.DecisionNotCleared,
			dashboard.DecisionNotQueued, dashboard.DecisionNotRescheduled, dashboard.DecisionNotRecorded,
			dashboard.DecisionNotAdvanced, dashboard.DecisionNotEnded,
		} {
			e := api.AutomationDecisionEvent(dashboard.AutomationDecision{By: dashboard.AutomationQueuedAction, Outcome: outcome})

			assert.Equal(t, serverevent.SeverityWarn, e.Severity, outcome)
		}
	})
}

// appHeldServer is a server with one Forgejo pull request whose checks run,
// its events going to the sink, and breakWrites to stop a table being written.
func appHeldServer(t *testing.T, wrap ...func(*fakeConfiguredSource) dashboard.Source) (string, *http.Cookie, *eventSink, func(event, table string)) {
	t.Helper()
	src := &fakeConfiguredSource{}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1}
	src.prs = []dashboard.PullRequest{forgejoPR(nil)}
	var source dashboard.Source = src
	for _, w := range wrap {
		source = w(src)
	}
	sink := &eventSink{}
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoToken == "" {
			return nil
		}

		return []dashboard.Source{source}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://f.example","forgejoToken":"fj_secret"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Eventually(t, func() bool {
		got, _ := fetchDashboardWith(t, srv.URL, cookie, "?includeDrafts=true")["pullRequests"].([]any)

		return len(got) == 1
	}, pollBudget, 10*time.Millisecond)

	return srv.URL, cookie, sink, func(event, table string) {
		_, err := db.ExecContext(t.Context(), "CREATE TRIGGER broken_"+event+" BEFORE "+event+" ON "+table+
			" BEGIN SELECT RAISE(ABORT, 'disk full at /secret/path'); END")
		require.NoError(t, err)
	}
}

// schedulingSource can cancel a merge scheduled on its forge.
type schedulingSource struct{ *fakeConfiguredSource }

func (schedulingSource) DisableAutoMerge(context.Context, string, string, int) error { return nil }

func appHeldAutoMergeEvent(severity serverevent.Severity, code string) serverevent.Event {
	return serverevent.Event{
		Type: serverevent.TypeAutomation, Severity: severity, Subject: "auto_merge", Code: code,
		Attrs: map[string]string{"forge": "forgejo", "repo": "alrayyes/a", "number": "1", "reason": "requested"},
	}
}

func TestAutomationEvents_AppHeldAutoMerge(t *testing.T) {
	t.Parallel()
	post := func(t *testing.T, url string, cookie *http.Cookie, path string) {
		t.Helper()
		resp := doJSON(t, http.MethodPost, url+path, `{"forge":"forgejo","fullName":"alrayyes/a","number":1}`, cookie)
		_ = resp.Body.Close()
	}
	const arm, cancel = "/api/v1/pull-requests/auto-merge", "/api/v1/pull-requests/auto-merge/cancel"

	t.Run("arming is recorded once, and so is clearing", func(t *testing.T) {
		t.Parallel()
		url, cookie, sink, _ := appHeldServer(t)

		post(t, url, cookie, arm)
		post(t, url, cookie, arm)
		post(t, url, cookie, cancel)

		assert.Equal(t, []serverevent.Event{
			appHeldAutoMergeEvent(serverevent.SeverityInfo, "armed"),
			appHeldAutoMergeEvent(serverevent.SeverityInfo, "cleared"),
		}, automationEvents(sink))
	})

	t.Run("cancelling what was never armed records nothing", func(t *testing.T) {
		t.Parallel()
		url, cookie, sink, _ := appHeldServer(t)

		post(t, url, cookie, cancel)

		assert.Empty(t, automationEvents(sink))
	})

	// The forge answers the same whether it had a merge scheduled or not, so
	// there is nothing to say was cleared.
	t.Run("cancelling with only the forge's own schedule to cancel records nothing", func(t *testing.T) {
		t.Parallel()
		url, cookie, sink, _ := appHeldServer(t, func(src *fakeConfiguredSource) dashboard.Source {
			return schedulingSource{src}
		})

		post(t, url, cookie, cancel)

		assert.Empty(t, automationEvents(sink))
	})

	t.Run("an intent that can't be stored is recorded without the error", func(t *testing.T) {
		t.Parallel()
		url, cookie, sink, breakWrites := appHeldServer(t)
		breakWrites("INSERT", "auto_merge_intents")

		post(t, url, cookie, arm)

		assert.Equal(t, []serverevent.Event{appHeldAutoMergeEvent(serverevent.SeverityWarn, "not_armed")}, automationEvents(sink))
	})

	t.Run("an intent that can't be removed is recorded", func(t *testing.T) {
		t.Parallel()
		url, cookie, sink, breakWrites := appHeldServer(t)
		post(t, url, cookie, arm)
		breakWrites("DELETE", "auto_merge_intents")

		post(t, url, cookie, cancel)

		assert.Contains(t, automationEvents(sink), appHeldAutoMergeEvent(serverevent.SeverityWarn, "not_cleared"))
	})
}

func TestAutomationEvents_AnActionThatCantBeQueued(t *testing.T) {
	t.Parallel()
	src := &fakeConfiguredSource{health: dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1,
		RateLimitREST: &dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: time.Now().Add(time.Hour)},
	}, prs: []dashboard.PullRequest{{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Author: "alice", Behind: true,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
		Labels: []dashboard.Label{}, RequestedReviewerLogins: []string{},
	}}}
	sink := &eventSink{}
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.GitHubToken == "" {
			return nil
		}

		return []dashboard.Source{src}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubToken":"sekrit"}`, cookie)
	_ = resp.Body.Close()
	require.Eventually(t, func() bool {
		got, _ := fetchDashboard(t, srv.URL, cookie)["pullRequests"].([]any)

		return len(got) == 1
	}, pollBudget, 10*time.Millisecond)
	_, err := db.ExecContext(t.Context(), "CREATE TRIGGER broken BEFORE INSERT ON queued_actions BEGIN SELECT RAISE(ABORT, 'no'); END")
	require.NoError(t, err)

	status, _ := queueUpdate(t, srv, cookie, 5)

	require.Equal(t, http.StatusInternalServerError, status)
	assert.Equal(t, []serverevent.Event{{
		Type: serverevent.TypeAutomation, Severity: serverevent.SeverityWarn, Subject: "queued_action", Code: "not_queued",
		Attrs: map[string]string{"forge": "github", "repo": "alrayyes/a", "number": "5", "action": "update_branch", "reason": "store_failed"},
	}}, automationEvents(sink))
}
