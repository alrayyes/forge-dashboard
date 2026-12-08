package github_test

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// heavyTokenServer is a token's GitHub whose account-wide page is refused for
// resource limits. It lists the repositories to the cheap probe and answers
// the per-repo batches.
type heavyTokenServer struct {
	t   *testing.T
	url string

	mu      sync.Mutex
	batches [][]string
	refuse  func(names []string) map[string]any
}

func newHeavyTokenServer(t *testing.T, repos ...string) *heavyTokenServer {
	t.Helper()

	s := &heavyTokenServer{t: t}
	nodes := make([]map[string]any, 0, len(repos))
	for _, name := range repos {
		nodes = append(nodes, map[string]any{
			"name": name, "url": "https://github.com/alrayyes/" + name, "visibility": "PRIVATE",
			"viewerPermission": "ADMIN", "owner": map[string]any{"login": "alrayyes"},
			"usesCustomOpenGraphImage": true, "openGraphImageUrl": appLogo,
		})
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		switch {
		case body.Variables["name0"] != nil:
			s.batch(w, body)
		case strings.Contains(body.Query, "pushedAt"):
			writeJSON(t, w, map[string]any{"data": map[string]any{"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""}, "nodes": nodes,
			}}}})
		default:
			writeJSON(t, w, map[string]any{"data": nil, "errors": []map[string]any{
				{"type": "RESOURCE_LIMITS_EXCEEDED", "message": resourceLimitMessage},
			}})
		}
	})
	mux.HandleFunc("/repos/alrayyes/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	s.url = srv.URL

	return s
}

func (s *heavyTokenServer) batch(w http.ResponseWriter, body graphqlRequestBody) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var names []string
	data := map[string]any{}
	for i := 0; ; i++ {
		name, ok := body.Variables["name"+itoa(i)].(string)
		if !ok {
			break
		}
		names = append(names, name)
		data["r"+itoa(i)] = map[string]any{
			"usesCustomOpenGraphImage": true, "openGraphImageUrl": appLogo,
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issuesTotal":  map[string]any{"totalCount": 0},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}
	}
	s.batches = append(s.batches, names)
	if s.refuse != nil {
		if entry := s.refuse(names); entry != nil {
			writeJSON(s.t, w, map[string]any{"data": nil, "errors": []map[string]any{entry}})

			return
		}
	}
	writeJSON(s.t, w, map[string]any{"data": data})
}

func (s *heavyTokenServer) client() *github.Client {
	return github.NewClient("test-token", "", s.url)
}

func TestTokenFetch_ARefusedPageIsReadInBatches(t *testing.T) {
	t.Parallel()

	s := newHeavyTokenServer(t, "a", "b", "c")
	s.refuse = refuseWhen(func(names []string) bool { return len(names) > 2 })

	result := s.client().Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Empty(t, result.FailedRepos)
	assert.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b", "alrayyes/c"}, mainBranchNames(result))
	row := repoRow(t, result.Repos, "alrayyes/a")
	assert.Equal(t, dashboard.VisibilityPrivate, row.Visibility)
	assert.True(t, row.CanManageWebhooks, "the viewer's role comes from the listing")
	assertNoBatchSentTwice(t, s.batches)
}

func TestTokenFetch_ARepoRefusedOnItsOwnIsAFailedRepo(t *testing.T) {
	t.Parallel()

	s := newHeavyTokenServer(t, "a", "b", "c", "d")
	s.refuse = refuseWhen(func(names []string) bool { return slices.Contains(names, "c") })

	result := s.client().Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/c", PullRequests: true, Issues: true, MainBranch: true}}, result.FailedRepos)
	assert.Equal(t, 4, result.Health.RepoCount)
	assert.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b", "alrayyes/d"}, mainBranchNames(result))
	row := repoRow(t, result.Repos, "alrayyes/c")
	assert.Equal(t, dashboard.VisibilityPrivate, row.Visibility)
	assert.Equal(t, appLogo, row.LogoURL)
	assert.True(t, row.CanManageWebhooks)
}

func TestTokenFetch_SplittingStopsBeforeTheDeadline(t *testing.T) {
	t.Parallel()

	s := newHeavyTokenServer(t, "a", "b", "c", "d", "e", "f", "g", "h")
	clock := &testClock{}
	s.refuse = refuseWhen(func(names []string) bool {
		if !slices.Contains(names, "g") {
			return false
		}
		clock.advance(40 * time.Second)

		return true
	})
	client := s.client()
	client.SetClock(clock.now)

	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Len(t, s.batches, 5, "no query after 90 seconds")
	assert.Equal(t, []string{"alrayyes/g", "alrayyes/h"}, failedNames(result))
}
