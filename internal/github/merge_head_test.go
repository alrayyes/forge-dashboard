package github_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	seenHead  = "1111111111111111111111111111111111111111"
	movedHead = "2222222222222222222222222222222222222222"
)

// mergeHeadForge answers a merge with mergeStatus and reports head as the
// pull request's head once the merge has been asked for.
func mergeHeadForge(t *testing.T, mergeStatus int, head string, sent *map[string]any) *github.Client {
	t.Helper()

	var asked atomic.Bool
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_merge_commit": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		sha := seenHead
		if asked.Load() {
			sha = head
		}
		writeJSON(t, w, map[string]any{"head": map[string]any{"sha": sha}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		asked.Store(true)
		raw, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		if sent != nil {
			assert.NoError(t, json.Unmarshal(raw, sent))
		}
		w.WriteHeader(mergeStatus)
		_, _ = w.Write([]byte(`{"message":"refused"}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func TestMergePullRequest_ExpectedHead_IsSentAsSha(t *testing.T) {
	t.Parallel()

	var sent map[string]any
	err := mergeHeadForge(t, http.StatusOK, seenHead, &sent).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	require.NoError(t, err)
	assert.Equal(t, seenHead, sent["sha"])
}

func TestMergePullRequest_NoExpectedHead_SendsNoSha(t *testing.T) {
	t.Parallel()

	var sent map[string]any
	err := mergeHeadForge(t, http.StatusOK, seenHead, &sent).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.NotContains(t, sent, "sha")
}

func TestMergePullRequest_ShaConflict_SaysTheHeadMoved(t *testing.T) {
	t.Parallel()

	err := mergeHeadForge(t, http.StatusConflict, seenHead, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	assert.ErrorIs(t, err, dashboard.ErrHeadMoved)
}

func TestMergePullRequest_OtherRefusalWithANewHead_SaysTheHeadMoved(t *testing.T) {
	t.Parallel()

	err := mergeHeadForge(t, http.StatusMethodNotAllowed, movedHead, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	assert.ErrorIs(t, err, dashboard.ErrHeadMoved)
}

func TestMergePullRequest_OtherRefusalWithTheSameHead_KeepsTheForgesReason(t *testing.T) {
	t.Parallel()

	err := mergeHeadForge(t, http.StatusMethodNotAllowed, seenHead, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	require.Error(t, err)
	assert.NotErrorIs(t, err, dashboard.ErrHeadMoved)
}

func TestMergePullRequest_ConflictWithNoExpectedHead_IsNotAMovedHead(t *testing.T) {
	t.Parallel()

	err := mergeHeadForge(t, http.StatusConflict, movedHead, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.Error(t, err)
	assert.NotErrorIs(t, err, dashboard.ErrHeadMoved)
}
