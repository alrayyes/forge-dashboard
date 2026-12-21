package forgejo_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path"
	"slices"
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
	failPost         bool
	failDelete       bool
	inactive         map[int64]bool
	postBody         string
	paged            bool
}

// hookServerOpts shapes a stickyHookServer.
type hookServerOpts struct {
	createIgnoresRuns bool
	failPost          bool
	failDelete        bool
	inactive          bool
	// hooks replaces the one stale hook (id 7) the server starts with.
	hooks map[int64][]string
	// paged lists one hook per page, by id.
	paged bool
}

func isRunEvent(e string) bool { return e == "action_run_failure" || e == "action_run_success" }

func newStickyHookServer(t *testing.T, o hookServerOpts) (*stickyHookServer, *forgejo.Client) {
	t.Helper()
	s := &stickyHookServer{
		hooks:            map[int64][]string{7: {"pull_request", "issues", "push"}},
		next:             8,
		createIgnoresRun: o.createIgnoresRuns,
		failPost:         o.failPost,
		failDelete:       o.failDelete,
		inactive:         map[int64]bool{7: o.inactive},
		paged:            o.paged,
	}
	if o.hooks != nil {
		s.hooks = o.hooks
		s.next = 100
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		switch r.Method {
		case http.MethodGet:
			s.list(t, w, r)
		case http.MethodPost:
			if s.failPost {
				http.Error(w, "boom", http.StatusInternalServerError)

				return
			}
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
			if s.failDelete {
				http.Error(w, "boom", http.StatusInternalServerError)

				return
			}
			delete(s.hooks, id)
			s.writes = append(s.writes, "DELETE")
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected %s on a hook", r.Method)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return s, forgejo.NewClient(srv.URL, "test-token")
}

func (s *stickyHookServer) list(t *testing.T, w http.ResponseWriter, r *http.Request) {
	t.Helper()
	ids := make([]int64, 0, len(s.hooks))
	for id := range s.hooks {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	if s.paged {
		if page > len(ids) {
			writeJSON(t, w, []map[string]any{})

			return
		}
		if page < len(ids) {
			w.Header().Set("Link", `<http://`+r.Host+`/api/v1/repos/alrayyes/a/hooks?page=`+strconv.Itoa(page+1)+`>; rel="next"`)
		}
		ids = ids[page-1 : page]
	} else if page != 1 {
		ids = nil
	}
	out := []map[string]any{}
	for _, id := range ids {
		out = append(out, map[string]any{"id": id, "type": "forgejo", "events": s.hooks[id], "config": map[string]string{"url": hookTarget}, "active": !s.inactive[id]})
	}
	writeJSON(t, w, out)
}

// store saves the request's events on hook id (0 makes a new one), keeping the
// action_run ones only when keepRuns is set, and returns the id.
func (s *stickyHookServer) store(t *testing.T, r *http.Request, id int64, keepRuns bool) int64 {
	t.Helper()
	raw, err := io.ReadAll(r.Body)
	assert.NoError(t, err)
	var body struct {
		Events []string `json:"events"`
	}
	assert.NoError(t, json.Unmarshal(raw, &body))
	var kept []string
	for _, e := range body.Events {
		if keepRuns || !isRunEvent(e) {
			kept = append(kept, e)
		}
	}
	if id == 0 {
		s.postBody = string(raw)
		id = s.next
		s.next++
		s.writes = append(s.writes, "POST")
	} else {
		s.writes = append(s.writes, "PATCH")
	}
	s.hooks[id] = kept
	s.inactive[id] = false

	return id
}

func TestUpgradeWebhook_PatchCannotAddRunEvents_ReplacesTheHook(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{})

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Equal(t, []string{"PATCH", "POST", "DELETE"}, s.writes, "the new hook is made before the old one goes")
	require.Len(t, s.hooks, 1)
	assert.Contains(t, s.hooks[8], "action_run_failure")
	assert.Contains(t, s.hooks[8], "action_run_success")
	assert.Contains(t, s.postBody, `"secret":"sekret"`, "the new hook carries the secret")
	assert.Contains(t, s.postBody, `"url":"`+hookTarget+`"`, "and the target URL")
	assert.Contains(t, s.postBody, `"content_type":"json"`, "and the content type")
}

func TestUpgradeWebhook_CreateFails_KeepsTheOldHook(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{failPost: true})

	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.Error(t, err)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Contains(t, s.hooks, int64(7), "the old hook stays")
	assert.NotContains(t, s.writes, "DELETE")
}

func TestUpgradeWebhook_DeleteFails_NextPassOnlyDeletesTheStaleHook(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{failDelete: true})
	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")
	require.Error(t, err)
	s.mu.Lock()
	s.failDelete = false
	s.writes = nil
	require.Len(t, s.hooks, 2, "the replacement and the old hook both exist")
	s.mu.Unlock()

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Equal(t, []string{"DELETE"}, s.writes, "no third hook, no PATCH")
	require.Len(t, s.hooks, 1)
	assert.Contains(t, s.hooks, int64(8), "the replacement is the one kept")
}

func TestUpgradeWebhook_InactiveAfterGivingUp_PatchesWithoutReplacing(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{createIgnoresRuns: true})
	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")
	require.NoError(t, err)
	s.mu.Lock()
	for id := range s.hooks {
		s.inactive[id] = true
	}
	s.writes = nil
	s.mu.Unlock()

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Equal(t, []string{"PATCH"}, s.writes, "switched back on, not replaced again")
}

func TestUpgradeWebhook_InactiveHookWithEveryEvent_PatchesOnce(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{inactive: true})
	s.hooks[7] = []string{"pull_request", "issues", "issue_comment", "pull_request_comment", "pull_request_review_comment", "pull_request_review_approved", "pull_request_review_rejected", "push", "action_run_failure", "action_run_success", "release", "fork", "delete", "package"}

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Equal(t, []string{"PATCH"}, s.writes)
}

func TestUpgradeWebhook_ServerNeverKeepsRunEvents_StopsWriting(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{createIgnoresRuns: true})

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

// A hook made before deletions were listened for gets the event added.
func TestUpgradeWebhook_HookWithoutDelete_AddsIt(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{hooks: map[int64][]string{7: fullEvents[:len(fullEvents)-1]}})

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	require.Len(t, s.hooks, 1)
	for _, events := range s.hooks {
		assert.Contains(t, events, "delete")
	}
}

var (
	partialEvents = []string{"pull_request", "issues", "push"}
	fullEvents    = []string{"pull_request", "issues", "issue_comment", "pull_request_comment", "pull_request_review_comment", "pull_request_review_approved", "pull_request_review_rejected", "push", "action_run_failure", "action_run_success", "release", "fork", "delete", "package"}
)

func TestUpgradeWebhook_DuplicatesAndNoneGood_ReplacementLeavesOneHook(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{hooks: map[int64][]string{7: partialEvents, 8: partialEvents}})

	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	s.mu.Lock()
	defer s.mu.Unlock()
	require.Len(t, s.hooks, 1, "the new hook is the only one left")
	assert.Contains(t, s.hooks, int64(100))
}

func TestUpgradeWebhook_GoodHookOnALaterPage_DeletesOnlyTheStaleOne(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{paged: true, hooks: map[int64][]string{7: partialEvents, 8: fullEvents}})

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.Equal(t, []string{"DELETE"}, s.writes)
	assert.Contains(t, s.hooks, int64(8))
}

func TestUpgradeWebhook_HookGainsEventsThenLosesThem_IsNotLeftSilent(t *testing.T) {
	t.Parallel()
	s, client := newStickyHookServer(t, hookServerOpts{createIgnoresRuns: true})
	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")
	require.NoError(t, err)
	s.mu.Lock()
	require.Len(t, s.hooks, 1)
	var id int64
	for k := range s.hooks {
		id = k
	}
	s.hooks[id] = fullEvents
	s.mu.Unlock()
	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")
	require.NoError(t, err)
	require.False(t, updated, "a whole hook is left alone")
	s.mu.Lock()
	s.hooks[id] = partialEvents
	s.writes = nil
	s.mu.Unlock()

	updated, err = client.UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated, "a later loss is acted on, not skipped on an old note")
	s.mu.Lock()
	defer s.mu.Unlock()
	assert.NotEmpty(t, s.writes)
}
