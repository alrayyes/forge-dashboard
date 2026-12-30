package github_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const incrementalHookPath = "/api/webhooks/github/tok123"

// incrementalServer is a GitHub that tells the three GraphQL shapes a refresh
// can send apart (the cheap probe, the account-wide listing, a batch of named
// repos) and counts each, so a test can assert what a refresh cost.
type incrementalServer struct {
	t   *testing.T
	srv *httptest.Server

	mu         sync.Mutex
	pushedAt   map[string]string // repo name -> pushedAt in the probe
	noHook     map[string]bool
	hookEvents map[string][]string // repo name -> events its hook subscribes to
	inactive   map[string]bool
	missing    map[string]bool // repo name -> left out of the batch answer
	probeFails bool
	pullTotal  map[string]int // repo name -> open pull requests it reports beyond the empty page sent
	archived   map[string]bool
	visibility map[string]string // repo name -> visibility the probe reports when asked for it
	stars      map[string]int    // repo name -> stars the probe reports when asked; its forks are one more
	probes     int
	listings   int
	batches    [][]string // repo names per batch call
	hookReads  int
	sinces     []any  // the since variable of each batch
	onSingle   func() // runs before a read of one repo is answered
	onListing  func() // runs before the account-wide listing is answered
	// longList lists each repo with two open issues on a page holding one, so
	// it is read on its own; failSingle makes that read fail.
	longList   bool
	failSingle atomic.Bool
}

func newIncrementalServer(t *testing.T, repos ...string) *incrementalServer {
	t.Helper()

	s := &incrementalServer{t: t, pushedAt: map[string]string{}, noHook: map[string]bool{}, hookEvents: map[string][]string{}, inactive: map[string]bool{}, missing: map[string]bool{}, archived: map[string]bool{}, visibility: map[string]string{}, stars: map[string]int{}}
	for _, r := range repos {
		s.pushedAt[r] = "2026-01-01T00:00:00Z"
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", s.route)
	mux.HandleFunc("/repos/alrayyes/", s.hooks)
	s.srv = httptest.NewServer(mux)
	t.Cleanup(s.srv.Close)

	return s
}

func (s *incrementalServer) hooks(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()

	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "hooks" {
		http.NotFound(w, r)

		return
	}
	s.hookReads++
	if s.noHook[parts[2]] {
		writeJSON(s.t, w, []map[string]any{})

		return
	}
	events := []string{"pull_request", "check_run"}
	if e, ok := s.hookEvents[parts[2]]; ok {
		events = e
	}
	writeJSON(s.t, w, []map[string]any{{
		"id": 1, "active": !s.inactive[parts[2]], "events": events,
		"config": map[string]any{"url": "https://dashboard.example" + incrementalHookPath},
	}})
}

// listedNode is one repo in the account-wide listing.
func (s *incrementalServer) listedNode(name string) map[string]any {
	if s.longList {
		return repoNodeWithIssues(name, 2, []map[string]any{issueNode(1, "first")})
	}

	return repoNodeWithIssues(name, 0, nil)
}

func (s *incrementalServer) graphql(w http.ResponseWriter, r *http.Request) {
	body := readGraphQLRequest(s.t, r)
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case strings.Contains(body.Query, "pushedAt"):
		s.probes++
		if s.probeFails {
			http.Error(w, "boom", http.StatusInternalServerError)

			return
		}
		var nodes []map[string]any
		for name := range s.pushedAt {
			nodes = append(nodes, s.probeNode(name, body.Query))
		}
		writeJSON(s.t, w, reposPage(nodes...))
	case strings.Contains(body.Query, "repositories("):
		s.listings++
		var nodes []map[string]any
		for name := range s.pushedAt {
			nodes = append(nodes, s.listedNode(name))
		}
		writeJSON(s.t, w, reposPage(nodes...))
	default:
		var batch []string
		data := map[string]any{}
		for i := 0; ; i++ {
			owner, ok := body.Variables["owner"+itoa(i)]
			if !ok {
				break
			}
			name, _ := body.Variables["name"+itoa(i)].(string)
			assert.Equal(s.t, "alrayyes", owner)
			batch = append(batch, name)
			if s.missing[name] {
				data["r"+itoa(i)] = nil

				continue
			}
			data["r"+itoa(i)] = map[string]any{
				"pullRequests":      map[string]any{"nodes": []map[string]any{}},
				"pullRequestsTotal": map[string]any{"totalCount": s.pullTotal[name]},
				"issuesTotal":       map[string]any{"totalCount": 0},
				"issues":            map[string]any{"nodes": []map[string]any{}},
			}
		}
		s.batches = append(s.batches, batch)
		s.sinces = append(s.sinces, body.Variables["since"])
		writeJSON(s.t, w, map[string]any{"data": data})
	}
}

// route answers a read of one repo, with nothing open, for a test that set
// onSingle, and leaves everything else to graphql.
func (s *incrementalServer) route(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(r.Body)
	assert.NoError(s.t, err)
	r.Body = io.NopCloser(bytes.NewReader(raw))
	var body graphqlRequestBody
	assert.NoError(s.t, json.Unmarshal(raw, &body))
	if s.onListing != nil && strings.Contains(body.Query, "repositories(") && !strings.Contains(body.Query, "pushedAt") {
		s.onListing()
	}
	if _, one := body.Variables["owner"]; one && s.longList {
		if s.failSingle.Load() {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		writeJSON(s.t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues":       map[string]any{"nodes": []map[string]any{issueNode(1, "first"), issueNode(2, "second")}},
		}}})

		return
	}
	if _, one := body.Variables["owner"]; !one || s.onSingle == nil {
		s.graphql(w, r)

		return
	}
	s.onSingle()
	writeJSON(s.t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
		"pullRequests": map[string]any{"nodes": []map[string]any{}},
		"issues":       map[string]any{"nodes": []map[string]any{}},
	}}})
}

// probeNode is one repo's answer to the probe, with only the fields the query
// selects, as GitHub does.
func (s *incrementalServer) probeNode(name, query string) map[string]any {
	pushed := s.pushedAt[name]
	node := map[string]any{
		"name": name, "url": "https://github.com/alrayyes/" + name, "isArchived": s.archived[name], "isFork": false,
		"viewerPermission": "ADMIN", "owner": map[string]any{"login": "alrayyes"},
		"pushedAt": pushed, "updatedAt": pushed,
		"openPRs":    map[string]any{"totalCount": 0, "nodes": []map[string]any{}},
		"openIssues": map[string]any{"totalCount": 0, "nodes": []map[string]any{}},
	}
	if v, ok := s.visibility[name]; ok && strings.Contains(query, "visibility") {
		node["visibility"] = v
	}
	if n, ok := s.stars[name]; ok && strings.Contains(query, "stargazerCount forkCount") {
		node["stargazerCount"], node["forkCount"] = n, n+1
	}

	return node
}

func itoa(i int) string { return strconv.Itoa(i) }

func (s *incrementalServer) client() *github.Client {
	c := github.NewClient("test-token", s.srv.URL)
	c.SetWebhookPath(incrementalHookPath)

	return c
}

func (s *incrementalServer) reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.probes, s.listings, s.batches, s.hookReads, s.sinces = 0, 0, nil, 0, nil
}

func TestFetch_Incremental_NothingChanged_OnlyTheProbeAndHookChecks(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b", "c")
	client := s.client()
	client.Fetch(t.Context()) // a full pass records what each repo looked like
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.True(t, result.Health.Reachable)
	assert.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b", "alrayyes/c"}, result.Unchanged)
	assert.Equal(t, 1, s.probes, "one cheap probe for the whole account")
	assert.Zero(t, s.listings, "no account-wide query")
	assert.Empty(t, s.batches, "no per-repo query")
	assert.Equal(t, 3, s.hookReads, "hook health stays current for a skipped repo")
	assert.Len(t, result.Repos, 3, "every tracked repo still has its repo row")
	assert.Empty(t, result.PullRequests)
}

func TestFetch_Incremental_TwoReposChanged_OnlyThoseAreFetched(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b", "c")
	client := s.client()
	client.Fetch(t.Context())
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"
	s.pushedAt["c"] = "2026-02-02T00:00:00Z"

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Len(t, s.batches, 1)
	assert.ElementsMatch(t, []string{"a", "c"}, s.batches[0])
	assert.Zero(t, s.listings)
	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
}

func TestFetch_Incremental_RepoWithoutConfirmedWebhook_CountsAsChanged(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	s.noHook["b"] = true
	client := s.client()
	client.Fetch(t.Context())
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Len(t, s.batches, 1)
	assert.Equal(t, []string{"b"}, s.batches[0])
	assert.Equal(t, []string{"alrayyes/a"}, result.Unchanged)
}

func TestFetch_Incremental_NoWebhookConfigured_FetchesEverything(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := github.NewClient("test-token", s.srv.URL)
	client.Fetch(t.Context())
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Empty(t, result.Unchanged)
	assert.Equal(t, 1, s.listings)
	assert.Zero(t, s.probes, "with no webhook nothing could be skipped, so no probe")
}

func TestFetch_Incremental_ProbeFails_FetchesEverything(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := s.client()
	client.Fetch(t.Context())
	s.reset()
	s.probeFails = true

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.True(t, result.Health.Reachable)
	assert.Empty(t, result.Unchanged)
	assert.Equal(t, 1, s.listings, "a probe that cannot be trusted means the account-wide query")
}

func TestFetch_NotIncremental_FetchesEverythingWhateverTheProbeSays(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := s.client()
	client.Fetch(t.Context())
	s.reset()

	result := client.Fetch(t.Context())

	assert.Empty(t, result.Unchanged)
	assert.Equal(t, 1, s.listings)
	assert.Empty(t, s.batches)
}

func TestFetch_Incremental_BeforeAnyFetch_FetchesEverything(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")

	result := s.client().Fetch(dashboard.WithIncremental(t.Context()))

	assert.Empty(t, result.Unchanged, "a fresh process has recorded nothing to compare with")
	assert.Equal(t, 1, s.listings)
}

func TestFetch_Incremental_IssuesSinceAdvancesOnlyForFetchedRepos(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := s.client()
	client.Fetch(t.Context())
	first := client.IssueSinceForTest("alrayyes/b")
	require.NotNil(t, first)
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"

	client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, first, client.IssueSinceForTest("alrayyes/b"), "the skipped repo's marker stays where it was")
	advanced := client.IssueSinceForTest("alrayyes/a")
	require.NotNil(t, advanced)
	assert.True(t, advanced.After(*first), "the fetched repo's marker moves on")
}

func TestFetch_Incremental_HookThatMissesCheckEvents_CountsAsChanged(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b", "c")
	s.hookEvents["b"] = []string{"push", "pull_request"}
	s.inactive["c"] = true
	client := s.client()
	client.Fetch(t.Context())
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Len(t, s.batches, 1)
	assert.ElementsMatch(t, []string{"b", "c"}, s.batches[0],
		"a hook that isn't active, or doesn't deliver checks, can't vouch for a skipped repo")
	assert.Equal(t, []string{"alrayyes/a"}, result.Unchanged)
}

func TestFetch_Incremental_ChangedRepoMissingFromTheAnswer_IsReportedFailed(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := s.client()
	client.Fetch(t.Context())
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"
	s.missing["a"] = true

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/a", PullRequests: true, Issues: true, MainBranch: true}},
		result.FailedRepos, "its earlier rows are kept rather than dropped")
}

// A repository delivery runs an incremental pass, which has to take an
// archived repository off the board all the same.
func TestRefreshDebounced_ArchivedRepo_DropsUnderAnIncrementalPass(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	fire := make(chan func(), 1)
	agg := dashboard.NewAggregator([]dashboard.Source{s.client()}, dashboard.WithDebounceTimer(func(_ time.Duration, f func()) func() bool {
		fire <- f

		return func() bool { return true }
	}))
	agg.Refresh(t.Context())
	require.Len(t, agg.Get().Repos, 2)
	s.reset()
	s.archived["b"] = true

	require.True(t, agg.RefreshDebounced(t.Context()))
	(<-fire)()

	repos := agg.Get().Repos
	require.Len(t, repos, 1)
	assert.Equal(t, "alrayyes/a", repos[0].FullName)
	assert.Zero(t, s.listings, "an incremental pass asks for no account-wide listing")
}
