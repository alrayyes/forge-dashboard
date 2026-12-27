package github_test

import (
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// mergeRepo is what the fake forge says of alrayyes/a and its one pull
// request. A nil settings map is a reply that carries none.
type mergeRepo struct {
	settings map[string]any
	pr       map[string]any
	// linear is the ruleset read: nil requires nothing, otherwise it answers.
	linear http.HandlerFunc
	// classic answers the classic protection read; nil refuses it.
	classic http.HandlerFunc
	// errors are sent beside the data, as GitHub does for a refused field.
	errors  []map[string]any
	reads   atomic.Int32
	queries []string
}

func allMergeSettings() map[string]any {
	return map[string]any{
		"mergeCommitAllowed": true, "squashMergeAllowed": true, "rebaseMergeAllowed": true,
		"deleteBranchOnMerge": true,
	}
}

func (m *mergeRepo) server(t *testing.T) *httptest.Server {
	t.Helper()

	node := map[string]any{
		"number": 7, "title": "feature", "state": "OPEN", "baseRefName": "main", "headRefName": "feature",
		"mergeStateStatus": "CLEAN", "headRefOid": "cafef00d",
		"createdAt": "2026-10-12T12:27:00Z", "updatedAt": "2026-10-12T12:28:00Z",
	}
	maps.Copy(node, m.pr)
	repo := map[string]any{
		"name": "a", "viewerPermission": "WRITE", "owner": map[string]any{"login": "alrayyes"},
		"defaultBranchRef": map[string]any{"name": "main"},
		"pullRequests":     map[string]any{"nodes": []map[string]any{node}},
		"issues":           map[string]any{"nodes": []map[string]any{}},
	}
	maps.Copy(repo, m.settings)

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		var req struct {
			Query string `json:"query"`
		}
		assert.NoError(t, json.Unmarshal(body, &req))
		m.queries = append(m.queries, req.Query)

		data := map[string]any{"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"}}
		switch {
		case strings.Contains(req.Query, "viewer {\n    repositories"):
			data["viewer"] = map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false}, "nodes": []map[string]any{repo},
			}}
		case strings.Contains(req.Query, "pr0: repository"):
			answer := map[string]any{"pullRequest": node, "defaultBranchRef": repo["defaultBranchRef"]}
			maps.Copy(answer, m.settings)
			data["pr0"] = answer
		default:
			data["repository"] = repo
		}
		writeJSON(t, w, map[string]any{"data": data, "errors": m.errors})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection", func(w http.ResponseWriter, r *http.Request) {
		m.reads.Add(1)
		if m.classic != nil {
			m.classic(w, r)

			return
		}
		http.Error(w, `{"message":"Resource not accessible by personal access token"}`, http.StatusForbidden)
	})
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, r *http.Request) {
		if m.linear != nil {
			m.linear(w, r)

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func (m *mergeRepo) fetch(t *testing.T) dashboard.PullRequest {
	t.Helper()

	result := github.NewClient("test-token", m.server(t).URL).Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)

	return result.PullRequests[0]
}

func linearHistoryRule(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"type": "required_linear_history", "ruleset_id": 1}})
	}
}

func TestMergeFacts_EveryMethodAllowed_SaysAMergeCommit(t *testing.T) {
	t.Parallel()

	pr := (&mergeRepo{settings: allMergeSettings()}).fetch(t)

	assert.Equal(t, dashboard.MergeMethodMerge, pr.MergeMethod)
	assert.Equal(t, new(true), pr.MergeDeletesBranch)
}

func TestMergeFacts_LinearHistoryByRuleset_SaysSquash(t *testing.T) {
	t.Parallel()

	pr := (&mergeRepo{settings: allMergeSettings(), linear: linearHistoryRule(t)}).fetch(t)

	assert.Equal(t, dashboard.MergeMethodSquash, pr.MergeMethod)
}

func TestMergeFacts_LinearHistoryByClassicProtection_SaysSquash(t *testing.T) {
	t.Parallel()

	pr := (&mergeRepo{settings: allMergeSettings(), classic: func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	}}).fetch(t)

	assert.Equal(t, dashboard.MergeMethodSquash, pr.MergeMethod)
}

// Without a merge commit allowed, or with nothing else allowed, linear history
// changes nothing, so it isn't read.
func TestMergeFacts_SettingsAloneDecide_ReadNoBranchRule(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		merge, squash, rebase bool
		want                  dashboard.MergeMethod
	}{
		"merge commit only":  {merge: true, want: dashboard.MergeMethodMerge},
		"squash over rebase": {squash: true, rebase: true, want: dashboard.MergeMethodSquash},
		"rebase only":        {rebase: true, want: dashboard.MergeMethodRebase},
		"none allowed":       {},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			m := &mergeRepo{settings: map[string]any{
				"mergeCommitAllowed": tc.merge, "squashMergeAllowed": tc.squash, "rebaseMergeAllowed": tc.rebase,
			}}

			pr := m.fetch(t)

			assert.Equal(t, tc.want, pr.MergeMethod)
			assert.Zero(t, m.reads.Load())
		})
	}
}

func TestMergeFacts_ReplyWithoutTheSettings_SaysNothing(t *testing.T) {
	t.Parallel()

	pr := (&mergeRepo{}).fetch(t)

	assert.Empty(t, pr.MergeMethod)
	assert.Nil(t, pr.MergeDeletesBranch)
}

func TestMergeFacts_BranchRuleReadFailing_LeavesTheMethodUnsaid(t *testing.T) {
	t.Parallel()

	pr := (&mergeRepo{settings: allMergeSettings(), linear: func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}}).fetch(t)

	assert.Empty(t, pr.MergeMethod)
}

func TestMergeFacts_BranchThatStays_SaysSo(t *testing.T) {
	t.Parallel()

	cases := map[string]map[string]any{
		"head in a fork":          {"isCrossRepository": true},
		"head is the default":     {"headRefName": "main", "baseRefName": "release"},
		"head protected deletion": {"headRef": map[string]any{"refUpdateRule": map[string]any{"allowsDeletions": false}}},
	}
	for name, node := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			m := &mergeRepo{settings: map[string]any{"deleteBranchOnMerge": true}, pr: node}

			assert.Equal(t, new(false), m.fetch(t).MergeDeletesBranch)
		})
	}
}

func TestMergeFacts_LinearHistoryReadOncePerBaseBranch(t *testing.T) {
	t.Parallel()
	m := &mergeRepo{settings: allMergeSettings()}
	client := github.NewClient("test-token", m.server(t).URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.Equal(t, int32(1), m.reads.Load())
}

// The single-repo refresh and the pending re-read say the same of a pull
// request as the full fetch, and each asks for what that takes.
func TestMergeFacts_EveryReadOfAPullRequestCarriesThem(t *testing.T) {
	t.Parallel()

	reads := map[string]func(*testing.T, *github.Client) []dashboard.PullRequest{
		"one repository": func(t *testing.T, c *github.Client) []dashboard.PullRequest {
			t.Helper()
			prs, _, err := c.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")
			require.NoError(t, err)

			return prs
		},
		"pending": func(t *testing.T, c *github.Client) []dashboard.PullRequest {
			t.Helper()
			got, err := c.RefreshPending(t.Context(), []dashboard.PullRequestRef{
				{Owner: "alrayyes", Name: "a", FullName: "alrayyes/a", Number: 7},
			})
			require.NoError(t, err)

			return got.Pulls
		},
		"full": func(t *testing.T, c *github.Client) []dashboard.PullRequest {
			t.Helper()

			return c.Fetch(t.Context()).PullRequests
		},
	}
	for name, read := range reads {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			m := &mergeRepo{settings: allMergeSettings()}

			prs := read(t, github.NewClient("test-token", m.server(t).URL))

			require.Len(t, prs, 1)
			assert.Equal(t, dashboard.MergeMethodMerge, prs[0].MergeMethod)
			assert.Equal(t, new(true), prs[0].MergeDeletesBranch)
			require.NotEmpty(t, m.queries)
			for _, field := range []string{
				"mergeCommitAllowed", "squashMergeAllowed", "rebaseMergeAllowed", "deleteBranchOnMerge",
				"refUpdateRule { allowsDeletions }",
			} {
				assert.Contains(t, m.queries[0], field)
			}
		})
	}
}

func TestMergeFacts_ExpireCachedReadsTheLinearHistoryRuleAgain(t *testing.T) {
	t.Parallel()
	m := &mergeRepo{settings: allMergeSettings()}
	client := github.NewClient("test-token", m.server(t).URL)

	client.Fetch(t.Context())
	client.ExpireCached()
	client.Fetch(t.Context())

	assert.Equal(t, int32(2), m.reads.Load())
}
