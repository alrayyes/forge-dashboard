package forgejo_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path"
	"strconv"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const hookTarget = "https://dashboard.example/api/webhooks/forgejo/tok123"

// stickyHookServer is a Forgejo whose PATCH keeps a hook's action_run events
// as they were (v16's editHook sets none of them) while its POST honours the
// list. With createIgnoresRuns, POST drops them too, as a server without the
// events would.
type stickyHookServer struct {
	mu               sync.Mutex
	hooks            map[int64][]string
	next             int64
	writes           []string
	createIgnoresRun bool
}

func isRunEvent(e string) bool { return e == "action_run_failure" || e == "action_run_success" }

func newStickyHookServer(t *testing.T, createIgnoresRuns bool) (*stickyHookServer, *forgejo.Client) {
	t.Helper()
	s := &stickyHookServer{
		hooks:            map[int64][]string{7: {"pull_request", "issues", "push"}},
		next:             8,
		createIgnoresRun: createIgnoresRuns,
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		switch r.Method {
		case http.MethodGet:
			s.list(t, w, r)
		case http.MethodPost:
			id := s.store(t, r, 0, !s.createIgnoresRun)
			w.WriteHeader(http.StatusCreated)
			writeJSON(t, w, map[string]any{"id": id})
		default:
			t.Errorf("unexpected %s on the collection", r.Method)
		}
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks/", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		id, err := strconv.ParseInt(path.Base(r.URL.Path), 10, 64)
		assert.NoError(t, err)
		switch r.Method {
		case http.MethodPatch:
			s.store(t, r, id, false)
			w.WriteHeader(http.StatusOK)
			writeJSON(t, w, map[string]any{"id": id})
		case http.MethodDelete:
			delete(s.hooks, id)
			s.writes = append(s.writes, "DELETE")
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected %s on a hook", r.Method)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return s, forgejo.NewClient(srv.URL, "test-token", "")
}

func (s *stickyHookServer) list(t *testing.T, w http.ResponseWriter, r *http.Request) {
	t.Helper()
	if r.URL.Query().Get("page") != "1" {
		writeJSON(t, w, []map[string]any{})

		return
	}
	var out []map[string]any
	for id, ev := range s.hooks {
		out = append(out, map[string]any{"id": id, "type": "forgejo", "events": ev, "config": map[string]string{"url": hookTarget}, "active": true})
	}
	writeJSON(t, w, out)
}

// store saves the request's events on hook id (0 makes a new one), keeping the
// action_run ones only when keepRuns is set, and returns the id.
func (s *stickyHookServer) store(t *testing.T, r *http.Request, id int64, keepRuns bool) int64 {
	t.Helper()
	var body struct {
		Events []string `json:"events"`
	}
	assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
	var kept []string
	for _, e := range body.Events {
		if keepRuns || !isRunEvent(e) {
			kept = append(kept, e)
		}
	}
	if id == 0 {
		id = s.next
		s.next++
		s.writes = append(s.writes, "POST")
	} else {
		s.writes = append(s.writes, "PATCH")
	}
	s.hooks[id] = kept

	return id
}

func TestUpgradeWebhook_PatchCannotAddRunEvents_ReplacesTheHook(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, false)

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Equal(t, []string{"PATCH", "POST", "DELETE"}, s.writes, "the new hook is made before the old one goes")
	require.Len(t, s.hooks, 1)
	assert.Contains(t, s.hooks[8], "action_run_failure")
	assert.Contains(t, s.hooks[8], "action_run_success")
}

func TestUpgradeWebhook_ServerNeverKeepsRunEvents_StopsWriting(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, true)

	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")
	require.NoError(t, err)
	s.mu.Lock()
	first := len(s.writes)
	s.mu.Unlock()

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.False(t, updated, "a second pass has nothing it can change")
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Len(t, s.writes, first, "no write on the second pass")
	assert.Len(t, s.hooks, 1, "one hook of ours is left")
}
