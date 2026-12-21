package api_test

import (
	"errors"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// cancelRunWithEvents asks the forge to cancel a run, with the server's events
// going to the sink it returns.
func cancelRunWithEvents(t *testing.T, cancelErr error) []serverevent.Event {
	t.Helper()

	return cancelRunBodyWithEvents(t, cancelErr, cancelBody)
}

func cancelRunBodyWithEvents(t *testing.T, cancelErr error, body string) []serverevent.Event {
	t.Helper()
	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &cancelSource{err: cancelErr}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}}
	sink := &eventSink{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	postCancelRun(t, srv.URL, cookie, body)

	return forgeCallEvents(sink)
}

func TestForgeWrites_ACancelledRunIsRecordedAsDone(t *testing.T) {
	t.Parallel()

	calls := cancelRunWithEvents(t, nil)

	require.Len(t, calls, 1)
	assert.Equal(t, "done", calls[0].Code)
}

func TestForgeWrites_ARefusedCancelIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	calls := cancelRunWithEvents(t, errors.New("the forge said no"))

	require.Len(t, calls, 1)
	assert.Equal(t, "failed", calls[0].Code)
}

func TestForgeWrites_TheEventNamesTheOperationTheForgeAndTheRepository(t *testing.T) {
	t.Parallel()

	calls := cancelRunWithEvents(t, nil)

	require.Len(t, calls, 1)
	assert.Equal(t, map[string]string{"forge": "github", "repo": "alrayyes/a", "run": "77", "initiator": "user"}, calls[0].Attrs)
}

func TestForgeWrites_ACancelMadeFromAPullRequestNamesItsNumber(t *testing.T) {
	t.Parallel()

	calls := cancelRunBodyWithEvents(t, nil, `{"forge":"github","fullName":"alrayyes/a","runId":77,"number":12}`)

	require.Len(t, calls, 1)
	assert.Equal(t, map[string]string{"forge": "github", "repo": "alrayyes/a", "number": "12", "run": "77", "initiator": "user"}, calls[0].Attrs)
}

func TestForgeWrites_TheEventNeverHoldsTheForgesErrorText(t *testing.T) {
	t.Parallel()

	calls := cancelRunWithEvents(t, errors.New("secret detail from the forge"))

	require.Len(t, calls, 1)
	assert.NotContains(t, eventText(calls[0]), "secret detail")
}

// writeEvent posts to one of the pull-request write endpoints on a source that
// answers with err, and returns the forge-call events it left.
func writeEvent(t *testing.T, source dashboard.Source, path string) []serverevent.Event {
	t.Helper()
	sink := &eventSink{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, func(d *api.Deps) { d.ServerEvents = sink })
	body := `{"forge":"github","fullName":"alrayyes/a","number":5}`
	resp := doJSON(t, http.MethodPost, srvURL+path, body, cookie)
	_ = resp.Body.Close()

	return forgeCallEvents(sink)
}

func TestForgeWrites_AMergeIsRecordedUnderItsOperation(t *testing.T) {
	t.Parallel()

	calls := writeEvent(t, &fakePullRequestMergerSource{forge: dashboard.ForgeGitHub}, "/api/v1/pull-requests/merge")

	require.Len(t, calls, 1)
	assert.Equal(t, "merge", calls[0].Subject)
}

func TestForgeWrites_AFailedMergeIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	calls := writeEvent(t, &fakePullRequestMergerSource{forge: dashboard.ForgeGitHub, mergeErr: errors.New("no")}, "/api/v1/pull-requests/merge")

	require.Len(t, calls, 1)
	assert.Equal(t, "failed", calls[0].Code)
}

func TestForgeWrites_ACloseIsRecordedUnderItsOperation(t *testing.T) {
	t.Parallel()

	calls := writeEvent(t, &fakePullRequestCloserSource{forge: dashboard.ForgeGitHub}, "/api/v1/pull-requests/close")

	require.Len(t, calls, 1)
	assert.Equal(t, "close", calls[0].Subject)
}

func TestForgeWrites_ABranchUpdateIsRecordedUnderItsOperation(t *testing.T) {
	t.Parallel()

	calls := writeEvent(t, &fakeBranchUpdaterSource{forge: dashboard.ForgeGitHub}, "/api/v1/pull-requests/update-branch")

	require.Len(t, calls, 1)
	assert.Equal(t, "update_branch", calls[0].Subject)
}

// A refused update that named a conflict says so on its event, so a row that
// stays unconfirmed can be told from a refusal that never named one (#6778).
func TestForgeWrites_ARefusedUpdateNamingAConflictSaysSo(t *testing.T) {
	t.Parallel()

	refused := &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("409"), ConflictNamed: true}
	calls := writeEvent(t, &fakeBranchUpdaterSource{forge: dashboard.ForgeGitHub, updateErr: refused}, "/api/v1/pull-requests/update-branch")

	require.Len(t, calls, 1)
	assert.Equal(t, "true", calls[0].Attrs["conflict_named"])
}

func TestForgeWrites_ARefusedUpdateNamingNoConflictSaysNo(t *testing.T) {
	t.Parallel()

	refused := &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("409")}
	calls := writeEvent(t, &fakeBranchUpdaterSource{forge: dashboard.ForgeGitHub, updateErr: refused}, "/api/v1/pull-requests/update-branch")

	require.Len(t, calls, 1)
	assert.Equal(t, "false", calls[0].Attrs["conflict_named"])
}

func TestForgeWrites_AnUpdateThatWentThroughHasNoConflictAttr(t *testing.T) {
	t.Parallel()

	calls := writeEvent(t, &fakeBranchUpdaterSource{forge: dashboard.ForgeGitHub}, "/api/v1/pull-requests/update-branch")

	require.Len(t, calls, 1)
	assert.NotContains(t, calls[0].Attrs, "conflict_named")
}
