package github_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// queueForge is GitHub as far as a merge on a merge-queue repository goes. It
// keeps every request made after the board's fetch.
type queueForge struct {
	queue        bool
	mergeStatus  int
	mergeMessage string
	enqueueError string
	head         string

	mu        sync.Mutex
	requests  []string
	enqueued  map[string]any
	autoMerge map[string]any
}

func (f *queueForge) client(t *testing.T) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) { f.graphql(t, w, r) })
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_merge_commit": true, "default_branch": "main"})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		head := f.head
		if head == "" {
			head = seenHead
		}
		writeJSON(t, w, map[string]any{
			"node_id": "PR_5", "head": map[string]any{"sha": head}, "base": map[string]any{"ref": "main"},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		w.WriteHeader(f.mergeStatus)
		assert.NoError(t, json.NewEncoder(w).Encode(map[string]any{"message": f.mergeMessage}))
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{
			"id": 1, "active": true, "events": []string{"pull_request", "check_run"},
			"config": map[string]any{"url": "https://dashboard.example" + incrementalHookPath},
		}})
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.requests = append(f.requests, r.Method+" "+r.URL.Path)
		f.mu.Unlock()
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)

	c := github.NewClient("test-token", srv.URL)
	c.SetWebhookPath(incrementalHookPath)

	return c
}

func (f *queueForge) graphql(t *testing.T, w http.ResponseWriter, r *http.Request) {
	t.Helper()

	var body struct {
		Query     string         `json:"query"`
		Variables map[string]any `json:"variables"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		t.Errorf("decoding the GraphQL request: %v", err)

		return
	}

	f.mu.Lock()
	defer f.mu.Unlock()
	switch {
	case strings.Contains(body.Query, "pushedAt"):
		writeJSON(t, w, reposPage(map[string]any{
			"name": "a", "viewerPermission": "WRITE", "owner": map[string]any{"login": "alrayyes"},
			"pushedAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z",
			"openPRs":    map[string]any{"totalCount": 1, "nodes": []map[string]any{}},
			"openIssues": map[string]any{"totalCount": 0, "nodes": []map[string]any{}},
		}))
	case strings.Contains(body.Query, "enqueuePullRequest("):
		f.enqueued = body.Variables
		if f.enqueueError != "" {
			writeJSON(t, w, map[string]any{"errors": []map[string]any{{"type": "UNPROCESSABLE", "message": f.enqueueError}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{}})
	case strings.Contains(body.Query, "enablePullRequestAutoMerge("):
		f.autoMerge = body.Variables
		writeJSON(t, w, map[string]any{"data": map[string]any{}})
	case strings.Contains(body.Query, "mergeCommitAllowed") && body.Variables["number"] != nil:
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"mergeCommitAllowed": true, "defaultBranchRef": map[string]any{"name": "main"},
			"pullRequest": map[string]any{"id": "PR_5", "baseRefName": "main"},
		}}})
	default:
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false},
				"nodes": []map[string]any{{
					"name": "a", "viewerPermission": "WRITE", "owner": map[string]any{"login": "alrayyes"},
					"mergeCommitAllowed": true, "squashMergeAllowed": false, "rebaseMergeAllowed": false,
					"pullRequests": map[string]any{"nodes": []map[string]any{{
						"number": 5, "title": "feat: x", "mergeStateStatus": "BLOCKED", "baseRefName": "main",
						"isMergeQueueEnabled": f.queue,
					}}},
					"issues": map[string]any{"nodes": []map[string]any{}},
				}},
			}},
		}})
	}
}

// merge fetches the board when seen is true, then merges, and returns what the
// merge alone asked for.
func (f *queueForge) merge(t *testing.T, seen bool) ([]string, error) {
	t.Helper()

	client := f.client(t)
	if seen {
		client.Fetch(t.Context())
	}
	f.requests = nil
	err := client.MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	return f.requests, err //nolint:wrapcheck // the tests assert on the client's own error
}

func TestFetch_MapsTheMergeQueueOfTheBaseBranch(t *testing.T) {
	t.Parallel()

	for _, queue := range []bool{true, false} {
		result := (&queueForge{queue: queue}).client(t).Fetch(t.Context())

		require.Len(t, result.PullRequests, 1)
		assert.Equal(t, queue, result.PullRequests[0].MergeQueue)
		if queue {
			// The queue chooses the method, so none is promised.
			assert.Empty(t, result.PullRequests[0].MergeMethod)
		}
	}
}

func TestMergePullRequest_QueueSeenOnTheBoard_EnqueuesTheExpectedHead(t *testing.T) {
	t.Parallel()

	f := &queueForge{queue: true}
	requests, err := f.merge(t, true)

	require.ErrorIs(t, err, dashboard.ErrMergeQueued)
	assert.Equal(t, map[string]any{"id": "PR_5", "head": seenHead}, f.enqueued)
	assert.NotContains(t, requests, "PUT /repos/alrayyes/a/pulls/5/merge")
}

func TestMergePullRequest_RefusedForAQueueNotSeenYet_Enqueues(t *testing.T) {
	t.Parallel()

	f := &queueForge{
		mergeStatus:  http.StatusMethodNotAllowed,
		mergeMessage: "Repository rule violations found\n\nChanges must be made through the merge queue",
	}
	_, err := f.merge(t, false)

	require.ErrorIs(t, err, dashboard.ErrMergeQueued)
	assert.Equal(t, "PR_5", f.enqueued["id"])
}

func TestMergePullRequest_OtherRefusalWithoutAQueue_AsksNothingMore(t *testing.T) {
	t.Parallel()

	f := &queueForge{mergeStatus: http.StatusMethodNotAllowed, mergeMessage: "Required status check is expected."}
	requests, err := f.merge(t, true)

	require.Error(t, err)
	require.NotErrorIs(t, err, dashboard.ErrMergeQueued)
	assert.Nil(t, f.enqueued)
	assert.NotContains(t, requests, "POST /graphql")
}

func TestMergePullRequest_QueueRefusesTheEntry_KeepsGitHubsReason(t *testing.T) {
	t.Parallel()

	f := &queueForge{queue: true, enqueueError: "Pull request is already in the queue"}
	_, err := f.merge(t, true)

	require.ErrorIs(t, err, dashboard.ErrEnqueueRefused)
	assert.Contains(t, err.Error(), "Pull request is already in the queue")
}

func TestMergePullRequest_QueueRefusesAMovedHead_SaysTheHeadMoved(t *testing.T) {
	t.Parallel()

	f := &queueForge{queue: true, enqueueError: "Head sha didn't match", head: movedHead}
	_, err := f.merge(t, true)

	require.ErrorIs(t, err, dashboard.ErrHeadMoved)
}

// Arming on a queue branch sends the same mutation as anywhere else and never
// enqueues. That GitHub then queues the pull request is its documented
// behaviour, which this fake can't show.
func TestEnableAutoMerge_OnAQueueBranch_ArmsGitHubsOwn(t *testing.T) {
	t.Parallel()

	f := &queueForge{queue: true}
	require.NoError(t, f.client(t).EnableAutoMerge(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, "PR_5", f.autoMerge["id"])
	assert.Nil(t, f.enqueued)
}
