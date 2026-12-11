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
	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &cancelSource{err: cancelErr}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}}
	sink := &eventSink{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.GitHubToken != token {
			return nil
		}

		return []dashboard.Source{src}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubToken":"`+token+`"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	postCancelRun(t, srv.URL, cookie, cancelBody)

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

func TestForgeWrites_TheEventNeverHoldsTheForgesErrorText(t *testing.T) {
	t.Parallel()

	calls := cancelRunWithEvents(t, errors.New("secret detail from the forge"))

	require.Len(t, calls, 1)
	assert.NotContains(t, calls[0].Subject+calls[0].Code+calls[0].Attrs["error"], "secret detail")
}
