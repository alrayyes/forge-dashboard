package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func closedIssuesServer(t *testing.T, ledger *dashboard.ClosedIssues) (string, *http.Cookie) {
	t.Helper()

	return newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeMilestoneSource{forge: dashboard.ForgeGitHub},
		func(d *api.Deps) { d.ClosedIssues = ledger })
}

func ledgerWithOneClose(forge dashboard.Forge, reason dashboard.CloseReason) *dashboard.ClosedIssues {
	now := time.Now().UTC()
	var l dashboard.ClosedIssues
	l.Record(dashboard.ClosedIssue{
		Forge: forge, Repo: "alrayyes/a", Number: 4, Title: "t", URL: "https://example.test/4",
		Author: "ryan", Labels: []dashboard.Label{{Name: "bug", Color: "d73a4a"}},
		CreatedAt: now.Add(-3 * time.Hour), ClosedAt: now.Add(-time.Hour), CloseReason: reason,
	})

	return &l
}

func TestContract_ClosedIssuesMatchTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseNotPlanned))

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}

func TestContract_ClosedIssuesWithNothingKeptMatchTheSpec(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}

func TestClosedIssues_NothingKeptAnswersAnEmptyList(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	assert.Contains(t, string(got.body), `"items":[]`)
}

func TestClosedIssues_AForgeThatCannotSayWhyAnswersUnknown(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeForgejo, dashboard.CloseUnknown))

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	assert.Contains(t, string(got.body), `"closeReason":"unknown"`)
}

func TestClosedIssues_TheAnswerNamesTheWindow(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, nil)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	assert.Contains(t, string(got.body), `"windowDays":90`)
}

func TestClosedIssues_WhileAForgeIsFirstReadTheAnswerSaysFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Filling(dashboard.ForgeGitHub)
	srvURL, cookie := closedIssuesServer(t, &l)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	assert.Contains(t, string(got.body), `"filling":true`)
}

func TestContract_AClosedIssueWithNoLabelsMatchesTheSpec(t *testing.T) {
	t.Parallel()

	now := time.Now().UTC()
	var l dashboard.ClosedIssues
	l.Record(dashboard.ClosedIssue{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Title: "t", URL: "https://example.test/5",
		Author: "ryan", CreatedAt: now.Add(-3 * time.Hour), ClosedAt: now.Add(-time.Hour), CloseReason: dashboard.CloseCompleted,
	})
	srvURL, cookie := closedIssuesServer(t, &l)

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}
