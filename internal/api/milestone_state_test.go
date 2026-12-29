package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// milestoneStateSource is milestoneListSource with the write. Its reads keep
// answering "open", so only the server's own store can show the new state.
type milestoneStateSource struct {
	milestoneListSource

	mu    sync.Mutex
	err   error
	calls []string
}

func (s *milestoneStateSource) SetMilestoneState(_ context.Context, owner, name string, number int, state dashboard.MilestoneState) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, string(state)+" "+owner+"/"+name+"#"+itoa(number))

	return s.err
}

func (s *milestoneStateSource) made() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]string(nil), s.calls...)
}

func milestoneStateServer(t *testing.T, source *milestoneStateSource, mods ...func(*api.Deps)) (string, *http.Cookie) {
	t.Helper()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source,
		append([]func(*api.Deps){readingMilestones}, mods...)...)
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listMilestonesOver(t, srvURL, cookie, "").Milestones) == 1
	}, pollBudget, 10*time.Millisecond)

	return srvURL, cookie
}

const milestoneBody = `{"forge":"github","fullName":"o/r","number":1}`

func postMilestone(t *testing.T, srvURL string, cookie *http.Cookie, action, body string) (int, map[string]any) {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srvURL+"/api/v1/milestones/"+action, strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	out := map[string]any{}
	if len(raw) > 0 {
		require.NoError(t, json.Unmarshal(raw, &out))
	}

	return resp.StatusCode, out
}

// listedState is the state the one milestone is listed under.
func listedState(t *testing.T, srvURL string, cookie *http.Cookie) string {
	t.Helper()

	for _, state := range []string{"open", "closed"} {
		if got := listMilestonesOver(t, srvURL, cookie, "?state="+state).Milestones; len(got) == 1 {
			return got[0].State
		}
	}

	return ""
}

func TestMilestoneState_CloseAndReopenShowInTheListAtOnce(t *testing.T) {
	t.Parallel()

	source := &milestoneStateSource{}
	srvURL, cookie := milestoneStateServer(t, source)

	status, _ := postMilestone(t, srvURL, cookie, "close", milestoneBody)

	require.Equal(t, http.StatusNoContent, status)
	assert.Equal(t, "closed", listedState(t, srvURL, cookie))

	status, _ = postMilestone(t, srvURL, cookie, "reopen", milestoneBody)

	require.Equal(t, http.StatusNoContent, status)
	assert.Equal(t, "open", listedState(t, srvURL, cookie))
	assert.Equal(t, []string{"closed o/r#1", "open o/r#1"}, source.made())
}

func TestMilestoneState_ARepositoryNameInAnotherCasingStillShowsClosed(t *testing.T) {
	t.Parallel()

	source := &milestoneStateSource{}
	srvURL, cookie := milestoneStateServer(t, source)

	status, _ := postMilestone(t, srvURL, cookie, "close", `{"forge":"github","fullName":"O/R","number":1}`)

	require.Equal(t, http.StatusNoContent, status)
	assert.Equal(t, "closed", listedState(t, srvURL, cookie))
}

func TestMilestoneState_WithoutASessionIs401(t *testing.T) {
	t.Parallel()

	source := &milestoneStateSource{}
	srvURL, _ := milestoneStateServer(t, source)

	for _, action := range []string{"close", "reopen"} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srvURL+"/api/v1/milestones/"+action, strings.NewReader(milestoneBody))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		assert.Equal(t, http.StatusUnauthorized, resp.StatusCode, action)
	}
	assert.Empty(t, source.made())
}

func TestMilestoneState_ARefusalSaysWhyAndChangesNothing(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		err     error
		status  int
		message string
	}{
		"no permission": {
			&dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: assert.AnError, PermissionMessage: "needs Issues write"},
			http.StatusForbidden, "needs Issues write",
		},
		"gone": {
			&dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: assert.AnError},
			http.StatusNotFound, "couldn't find this milestone",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &milestoneStateSource{err: tc.err}
			srvURL, cookie := milestoneStateServer(t, source)

			status, body := postMilestone(t, srvURL, cookie, "close", milestoneBody)

			assert.Equal(t, tc.status, status)
			assert.Contains(t, body["message"], tc.message)
			assert.Equal(t, "open", listedState(t, srvURL, cookie))
		})
	}
}

func TestMilestoneState_ABadRequestNeverReachesTheForge(t *testing.T) {
	t.Parallel()

	source := &milestoneStateSource{}
	srvURL, cookie := milestoneStateServer(t, source)

	for name, body := range map[string]string{
		"not JSON":      "{",
		"no owner":      `{"forge":"github","fullName":"r","number":1}`,
		"no number":     `{"forge":"github","fullName":"o/r"}`,
		"unknown forge": `{"forge":"gitlab","fullName":"o/r","number":1}`,
	} {
		status, _ := postMilestone(t, srvURL, cookie, "close", body)
		assert.Equal(t, http.StatusBadRequest, status, name)
	}
	assert.Empty(t, source.made())
}

func TestMilestoneState_EachWriteIsKeptInTheAuditLog(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	source := &milestoneStateSource{}
	srvURL, cookie := milestoneStateServer(t, source, func(d *api.Deps) { d.ServerEvents = sink })

	postMilestone(t, srvURL, cookie, "close", milestoneBody)
	postMilestone(t, srvURL, cookie, "reopen", milestoneBody)

	calls := forgeCallEvents(sink)
	require.Len(t, calls, 2)
	assert.Equal(t, "close_milestone", calls[0].Subject)
	assert.Equal(t, "reopen_milestone", calls[1].Subject)
	assert.Equal(t, "done", calls[0].Code)
	assert.Equal(t, map[string]string{"forge": "github", "repo": "o/r", "milestone": "1", "initiator": "user"}, calls[0].Attrs)
}

func TestMCP_MilestoneTools_CloseAndReopen(t *testing.T) {
	t.Parallel()

	source := &milestoneStateSource{}
	srvURL, cookie := milestoneStateServer(t, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	args := map[string]any{"forge": "github", "fullName": "o/r", "number": 1}

	assert.False(t, callTool(t, session, "close_milestone", args).IsError)
	assert.False(t, callTool(t, session, "reopen_milestone", args).IsError)

	assert.Equal(t, []string{"closed o/r#1", "open o/r#1"}, source.made())
	assertDestructive(t, session, map[string]bool{"close_milestone": true, "reopen_milestone": false})
}
