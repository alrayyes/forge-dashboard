package forgejo_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	seenHead  = "1111111111111111111111111111111111111111"
	movedHead = "2222222222222222222222222222222222222222"
)

// mergeHeadForge answers a merge with mergeStatus and reports head as the
// pull request's head. reads counts the pull request reads.
func mergeHeadForge(t *testing.T, mergeStatus int, head string, sent *map[string]any, reads *atomic.Int32) *forgejo.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"default_merge_style": "merge"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		if reads != nil {
			reads.Add(1)
		}
		writeJSON(t, w, map[string]any{"head": map[string]any{"sha": head}})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		if sent != nil {
			assert.NoError(t, json.NewDecoder(r.Body).Decode(sent))
		}
		w.WriteHeader(mergeStatus)
		_, _ = w.Write([]byte(`{"message":"head out of date"}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token", "")
}

func TestMergePullRequest_ExpectedHead_IsSentAsHeadCommitID(t *testing.T) {
	t.Parallel()

	var sent map[string]any
	err := mergeHeadForge(t, http.StatusOK, seenHead, &sent, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	require.NoError(t, err)
	assert.Equal(t, seenHead, sent["head_commit_id"])
}

func TestMergePullRequest_RefusedWithANewHead_SaysTheHeadMoved(t *testing.T) {
	t.Parallel()

	err := mergeHeadForge(t, http.StatusConflict, movedHead, nil, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	assert.ErrorIs(t, err, dashboard.ErrHeadMoved)
}

func TestMergePullRequest_RefusedWithTheSameHead_KeepsTheForgesReason(t *testing.T) {
	t.Parallel()

	err := mergeHeadForge(t, http.StatusConflict, seenHead, nil, nil).MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	require.Error(t, err)
	assert.NotErrorIs(t, err, dashboard.ErrHeadMoved)
}

func TestMergePullRequest_RefusedWithNoExpectedHead_ReadsNoPullRequest(t *testing.T) {
	t.Parallel()

	var reads atomic.Int32
	err := mergeHeadForge(t, http.StatusConflict, movedHead, nil, &reads).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.Error(t, err)
	assert.Zero(t, reads.Load())
}
