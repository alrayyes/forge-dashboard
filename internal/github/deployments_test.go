package github_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// deploymentForge serves one repository and what it has deployed, and keeps
// the deployment reads asked of it.
type deploymentForge struct {
	mu       sync.Mutex
	url      string
	nodes    []map[string]any
	releases []map[string]any
	refuse   bool
	queries  []graphqlRequestBody
	// ahead is how far the head is ahead of each deployed commit, by the
	// commit's id. A commit it doesn't hold answers 404, and compareStatus
	// overrides the answer.
	ahead         map[string]int
	compareStatus int
	compared      []string
	// head is the default branch's head when it isn't shaHead.
	head string
	// noBranch leaves the repository without a default branch, and noHead
	// gives the branch no commit id.
	noBranch, noHead bool
	// files are the repository's files, keyed by the git expression naming
	// one ("refs/tags/v1:composer.json"). manifestQueries keeps the reads of
	// them, and manifestsDown fails them.
	files           map[string]string
	manifestQueries []graphqlRequestBody
	manifestsDown   bool
	// down fails the deployments read, moreDeployments says there are older
	// ones than those served, pending is a run's waiting deployments and
	// statuses are a deployment's, by node id.
	down, moreDeployments bool
	pending               []map[string]any
	statuses              map[string][]map[string]any
	// runs is what the repository's workflow runs list answers, and runLists the
	// commits it was asked about.
	runs     []map[string]any
	runLists []string
	// runsDown makes the runs list fail.
	runsDown bool
	// during runs once, while a deployments read is being answered.
	during func()
}

// listRuns answers the runs of the commit asked about.
func (f *deploymentForge) listRuns(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		sha := r.URL.Query().Get("head_sha")
		f.runLists = append(f.runLists, sha)
		if f.runsDown {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		runs := []map[string]any{}
		for _, run := range f.runs {
			if run["head_sha"] == sha {
				runs = append(runs, run)
			}
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	}
}

func newDeploymentForge(t *testing.T, nodes ...map[string]any) (*deploymentForge, *github.Client) {
	t.Helper()

	f := &deploymentForge{nodes: nodes}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		f.mu.Lock()
		defer f.mu.Unlock()

		if strings.Contains(body.Query, "deployments(") {
			f.queries = append(f.queries, body)
			if during := f.during; during != nil {
				f.during = nil
				during()
			}
			f.answerDeployments(t, w)

			return
		}
		if strings.Contains(body.Query, "object(expression:") {
			f.manifestQueries = append(f.manifestQueries, body)
			f.answerManifests(t, w, body)

			return
		}
		if strings.Contains(body.Query, "statuses(") {
			f.answerStatuses(t, w, body)

			return
		}
		node := map[string]any{
			"name": "a", "url": "https://github.com/alrayyes/a", "viewerPermission": "WRITE",
			"owner":            map[string]any{"login": "alrayyes"},
			"pullRequests":     map[string]any{"nodes": []map[string]any{}},
			"issues":           map[string]any{"nodes": []map[string]any{}},
			"defaultBranchRef": f.branch(),
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit":  map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"repository": node,
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false},
				"nodes":    []map[string]any{node},
			}},
		}})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/actions/runs", f.listRuns(t))
	mux.HandleFunc("/repos/alrayyes/a/actions/runs/9/pending_deployments", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		writeJSON(t, w, append([]map[string]any{}, f.pending...))
	})
	mux.HandleFunc("POST /repos/alrayyes/a/actions/runs/9/pending_deployments", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	// A run that is no fork's refuses the held-run approval, which leaves its
	// deployments to review.
	mux.HandleFunc("GET /repos/alrayyes/a/actions/runs/9", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"id": 9, "head_sha": shaB})
	})
	mux.HandleFunc("POST /repos/alrayyes/a/actions/runs/9/approve", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": "not a fork run"})
	})
	mux.HandleFunc("/repos/alrayyes/a/compare/", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.compared = append(f.compared, strings.TrimPrefix(r.URL.Path, "/repos/alrayyes/a/compare/"))
		base, _, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/repos/alrayyes/a/compare/"), "...")
		if f.compareStatus != 0 {
			w.WriteHeader(f.compareStatus)
			writeJSON(t, w, map[string]any{"message": "no"})

			return
		}
		n, known := f.ahead[base]
		if !known {
			w.WriteHeader(http.StatusNotFound)
			writeJSON(t, w, map[string]any{"message": "Not Found"})

			return
		}
		writeJSON(t, w, map[string]any{"ahead_by": n, "commits": []map[string]any{}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	f.url = srv.URL

	client := github.NewClient("test-token", srv.URL)
	client.ReadDeployments()

	return f, client
}

func (f *deploymentForge) answerDeployments(t *testing.T, w http.ResponseWriter) {
	t.Helper()

	if f.down {
		w.WriteHeader(http.StatusInternalServerError)

		return
	}
	if f.refuse {
		writeJSON(t, w, map[string]any{
			"data":   map[string]any{"r0": nil},
			"errors": []map[string]any{{"type": "FORBIDDEN", "path": []string{"r0"}, "message": "Resource not accessible by integration"}},
		})

		return
	}
	writeJSON(t, w, map[string]any{"data": map[string]any{
		"rateLimit": map[string]any{"cost": 1},
		"r0": map[string]any{
			"url":         "https://github.com/alrayyes/a",
			"deployments": map[string]any{"nodes": f.nodes, "pageInfo": map[string]any{"hasNextPage": f.moreDeployments}},
			"releases":    map[string]any{"nodes": f.releases},
		},
	}})
}

func (f *deploymentForge) answerStatuses(t *testing.T, w http.ResponseWriter, body graphqlRequestBody) {
	t.Helper()

	var nodes []any
	ids, _ := body.Variables["ids"].([]any)
	for _, id := range ids {
		key, _ := id.(string)
		// A deployment the fake has no statuses for is one that couldn't be read.
		statuses, known := f.statuses[key]
		if !known {
			nodes = append(nodes, nil)

			continue
		}
		// Newest first, as GitHub answers, so first and last take opposite ends.
		if strings.Contains(body.Query, "statuses(first: 10)") {
			statuses = statuses[:min(10, len(statuses))]
		} else {
			statuses = statuses[max(0, len(statuses)-10):]
		}
		nodes = append(nodes, map[string]any{"id": key, "statuses": map[string]any{"nodes": statuses}})
	}
	writeJSON(t, w, map[string]any{"data": map[string]any{"nodes": nodes}})
}

func (f *deploymentForge) answerManifests(t *testing.T, w http.ResponseWriter, body graphqlRequestBody) {
	t.Helper()

	if f.manifestsDown {
		w.WriteHeader(http.StatusInternalServerError)

		return
	}
	data := map[string]any{"rateLimit": map[string]any{"cost": 1}}
	for i := 0; ; i++ {
		expression, asked := body.Variables[fmt.Sprintf("expr%d", i)].(string)
		if !asked {
			break
		}
		var object any
		if text, held := f.files[expression]; held {
			object = map[string]any{"text": text}
		}
		data[fmt.Sprintf("m%d", i)] = map[string]any{"object": object}
	}
	writeJSON(t, w, map[string]any{"data": data})
}

func (f *deploymentForge) manifestReads() []graphqlRequestBody {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]graphqlRequestBody(nil), f.manifestQueries...)
}

func (f *deploymentForge) set(change func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change()
}

func (f *deploymentForge) branch() map[string]any {
	if f.noBranch {
		return nil
	}
	ref := branchRef(nil)
	if f.noHead {
		ref["target"].(map[string]any)["oid"] = ""
	}
	if f.head != "" {
		ref["target"].(map[string]any)["oid"] = f.head
	}

	return ref
}

func (f *deploymentForge) comparisons() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.compared...)
}

func (f *deploymentForge) reads() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return len(f.queries)
}

// deployed is one deployment node, newest first in a list.
func deployed(environment, state, sha string, ref map[string]any, at string) map[string]any {
	return map[string]any{
		"environment": environment, "state": state, "createdAt": at,
		"commit":       map[string]any{"oid": sha},
		"ref":          ref,
		"latestStatus": map[string]any{"createdAt": at, "logUrl": "https://github.com/alrayyes/a/actions/runs/9"},
	}
}

func tagRef(name string) map[string]any {
	return map[string]any{"name": name, "prefix": "refs/tags/"}
}

func branchNamed(name string) map[string]any {
	return map[string]any{"name": name, "prefix": "refs/heads/"}
}

const (
	shaA = "d98f3c2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	shaB = "1234567bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	// shaHead is the head of the fixture repository's default branch.
	shaHead = "0123456789abcdef0123456789abcdef01234567"
)

func TestFetch_MainBranch_DeploymentsRead(t *testing.T) {
	t.Parallel()

	t.Run("an answer counts as read, even an empty one", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t)

		assert.True(t, sweptRow(t, c).DeploymentsRead)
	})

	t.Run("a refused read does not", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t)
		f.set(func() { f.refuse = true })

		assert.False(t, sweptRow(t, c).DeploymentsRead)
	})
}

// A delivery drops the kept answer, so the one-repository read asks again.
func TestFetchMainBranch_ReadsDeploymentsItKeepsNoAnswerFor(t *testing.T) {
	t.Parallel()

	t.Run("once, after a delivery dropped it", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-18T10:00:00Z"))
		sweptRow(t, c)
		f.set(func() {
			f.nodes = []map[string]any{deployed("production", "FAILURE", shaB, tagRef("v1.0.1"), "2026-12-21T10:00:00Z")}
		})
		c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
		before := f.reads()

		row, err := c.FetchMainBranch(t.Context(), "alrayyes", "a", "alrayyes/a")
		require.NoError(t, err)
		again, err := c.FetchMainBranch(t.Context(), "alrayyes", "a", "alrayyes/a")
		require.NoError(t, err)

		assert.True(t, row.DeploymentsRead)
		require.Len(t, row.Deployments, 1)
		assert.Equal(t, "failed", string(row.Deployments[0].State))
		assert.Equal(t, row.Deployments, again.Deployments)
		assert.Equal(t, before+1, f.reads())
	})

	t.Run("not when deployments aren't read", func(t *testing.T) {
		t.Parallel()
		f, _ := newDeploymentForge(t)
		c := github.NewClient("test-token", f.url)

		row, err := c.FetchMainBranch(t.Context(), "alrayyes", "a", "alrayyes/a")
		require.NoError(t, err)

		assert.False(t, row.DeploymentsRead)
		assert.Zero(t, f.reads())
	})
}

func TestFetch_MainBranch_Deployments(t *testing.T) {
	t.Parallel()

	t.Run("each environment shows its newest finished deployment", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t,
			deployed("staging", "ACTIVE", shaA, branchNamed("main"), "2026-12-21T09:00:00Z"),
			deployed("production", "ACTIVE", shaB, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"),
			deployed("production", "INACTIVE", shaA, tagRef("v2.4.0"), "2026-12-10T10:00:00Z"),
		)

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 2)
		prod, staging := row.Deployments[0], row.Deployments[1]
		assert.Equal(t, "production", prod.Environment)
		assert.Equal(t, "success", string(prod.State))
		assert.Equal(t, "v2.4.1", prod.Tag)
		assert.Equal(t, "1234567", prod.SHA)
		require.NotNil(t, prod.At)
		assert.True(t, prod.At.Equal(time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)))
		assert.Equal(t, "staging", staging.Environment)
		assert.Empty(t, staging.Tag, "a branch isn't a release: the sha names it")
		assert.Equal(t, "d98f3c2", staging.SHA)
	})

	t.Run("a failure says what is still live and comes first", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t,
			deployed("production", "FAILURE", shaB, tagRef("v1.12.1"), "2026-12-21T10:00:00Z"),
			deployed("production", "ACTIVE", shaA, tagRef("v1.12.0"), "2026-12-18T10:00:00Z"),
			deployed("docs", "ACTIVE", shaA, branchNamed("main"), "2026-12-21T09:00:00Z"),
		)

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 2)
		failed := row.Deployments[0]
		assert.Equal(t, "production", failed.Environment)
		assert.Equal(t, "failed", string(failed.State))
		assert.Equal(t, "v1.12.1", failed.Tag)
		require.NotNil(t, failed.Live)
		assert.Equal(t, "v1.12.0", failed.Live.Tag)
		assert.Equal(t, "d98f3c2", failed.Live.SHA)
	})

	t.Run("an errored deployment reads as failed", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t, deployed("production", "ERROR", shaB, tagRef("v1.0.0"), "2026-12-21T10:00:00Z"))

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Equal(t, "failed", string(row.Deployments[0].State))
		assert.Nil(t, row.Deployments[0].Live, "nothing earlier was live")
	})

	t.Run("a deployment still going is skipped for the one before it", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t,
			deployed("production", "IN_PROGRESS", shaB, tagRef("v2.5.0"), "2026-12-21T10:00:00Z"),
			deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"),
		)

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Equal(t, "v2.4.1", row.Deployments[0].Tag)
	})

	t.Run("a torn down or pending environment shows nothing", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t,
			deployed("preview", "DESTROYED", shaA, branchNamed("x"), "2026-12-21T10:00:00Z"),
			deployed("staging", "PENDING", shaA, branchNamed("main"), "2026-12-21T10:00:00Z"),
		)

		assert.Empty(t, sweptRow(t, c).Deployments)
	})

	t.Run("the log link is kept only when it is a web address", func(t *testing.T) {
		t.Parallel()
		bad := deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-21T10:00:00Z")
		bad["latestStatus"] = map[string]any{"createdAt": "2026-12-21T10:00:00Z", "logUrl": "javascript:alert(1)"}
		_, c := newDeploymentForge(t, bad)

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Empty(t, row.Deployments[0].URL)
	})

	t.Run("a good log link is kept", func(t *testing.T) {
		t.Parallel()
		_, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-21T10:00:00Z"))

		assert.Equal(t, "https://github.com/alrayyes/a/actions/runs/9", sweptRow(t, c).Deployments[0].URL)
	})
}

func TestFetch_MainBranch_DeploymentsCostFewRequests(t *testing.T) {
	t.Parallel()

	t.Run("the answer is kept, so the next refresh asks nothing", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-21T10:00:00Z"))

		sweptRow(t, c)
		row := sweptRow(t, c)

		assert.Equal(t, 1, f.reads())
		assert.Len(t, row.Deployments, 1)
	})

	t.Run("it is asked again once the kept answer is old", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-21T10:00:00Z"))

		sweptRow(t, c)
		f.set(func() { f.nodes = nil })
		c.ExpireDeployments()
		row := sweptRow(t, c)

		assert.Equal(t, 2, f.reads())
		assert.Empty(t, row.Deployments)
	})

	t.Run("a repo that refuses the read shows nothing and is left alone for a while", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t)
		f.set(func() { f.refuse = true })

		row := sweptRow(t, c)
		sweptRow(t, c)

		assert.Empty(t, row.Deployments)
		assert.Equal(t, 1, f.reads())
	})

	t.Run("the read asks for newest deployments first and passes names as variables", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t)

		sweptRow(t, c)

		require.Equal(t, 1, f.reads())
		assert.Contains(t, f.queries[0].Query, "CREATED_AT")
		assert.NotContains(t, f.queries[0].Query, "alrayyes")
		assert.Equal(t, "alrayyes", f.queries[0].Variables["owner0"])
		assert.Equal(t, "a", f.queries[0].Variables["name0"])
	})
}

func TestFetch_MainBranch_DeploymentsBehind(t *testing.T) {
	t.Parallel()

	t.Run("a deployment counts the commits the branch holds beyond it", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))
		f.set(func() { f.ahead = map[string]int{shaA: 5} })

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Equal(t, 5, row.Deployments[0].Behind)
		assert.Equal(t, []string{shaA + "..." + shaHead}, f.comparisons())
	})

	t.Run("a failed deployment counts from what is still live", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t,
			deployed("production", "FAILURE", shaB, tagRef("v1.12.1"), "2026-12-21T10:00:00Z"),
			deployed("production", "ACTIVE", shaA, tagRef("v1.12.0"), "2026-12-18T10:00:00Z"),
		)
		f.set(func() { f.ahead = map[string]int{shaA: 3, shaB: 1} })

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Equal(t, 3, row.Deployments[0].Behind)
		assert.Equal(t, []string{shaA + "..." + shaHead}, f.comparisons())
	})

	t.Run("a failed deployment with nothing live before it counts nothing", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "FAILURE", shaB, tagRef("v1.0.0"), "2026-12-21T10:00:00Z"))
		f.set(func() { f.ahead = map[string]int{shaB: 1} })

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Zero(t, row.Deployments[0].Behind)
		assert.Empty(t, f.comparisons())
	})

	t.Run("an environment on the head asks nothing", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaHead, branchNamed("main"), "2026-12-19T10:00:00Z"))

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Zero(t, row.Deployments[0].Behind)
		assert.Empty(t, f.comparisons())
	})

	t.Run("the count is kept while neither commit moved", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))
		f.set(func() { f.ahead = map[string]int{shaA: 5} })

		sweptRow(t, c)
		c.ExpireDeployments()
		row := sweptRow(t, c)

		assert.Len(t, f.comparisons(), 1)
		assert.Equal(t, 5, row.Deployments[0].Behind)
	})

	t.Run("a refusal is asked again once its memory is over", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))

		sweptRow(t, c)
		f.set(func() { f.ahead = map[string]int{shaA: 5} })
		c.ExpireBehindRefusals()
		row := sweptRow(t, c)

		assert.Len(t, f.comparisons(), 2)
		assert.Equal(t, 5, row.Deployments[0].Behind)
	})

	t.Run("a repository with no default branch or no head commit compares nothing", func(t *testing.T) {
		t.Parallel()
		for name, change := range map[string]func(*deploymentForge){
			"no branch": func(f *deploymentForge) { f.noBranch = true },
			"no head":   func(f *deploymentForge) { f.noHead = true },
		} {
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))
				f.set(func() { f.ahead = map[string]int{shaA: 5}; change(f) })

				row := sweptRow(t, c)

				require.Len(t, row.Deployments, 1)
				assert.Zero(t, row.Deployments[0].Behind)
				assert.Empty(t, f.comparisons())
			})
		}
	})

	t.Run("a new head is compared again", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))
		f.set(func() { f.ahead = map[string]int{shaA: 5} })

		sweptRow(t, c)
		f.set(func() { f.ahead = map[string]int{shaA: 6}; f.head = shaB })
		row := sweptRow(t, c)

		assert.Equal(t, 6, row.Deployments[0].Behind)
		assert.Equal(t, []string{shaA + "..." + shaHead, shaA + "..." + shaB}, f.comparisons())
	})

	t.Run("a new deployed commit is compared again", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))
		f.set(func() { f.ahead = map[string]int{shaA: 5, shaB: 2} })

		sweptRow(t, c)
		f.set(func() {
			f.nodes = []map[string]any{deployed("production", "ACTIVE", shaB, tagRef("v2.4.2"), "2026-12-20T10:00:00Z")}
		})
		c.ExpireDeployments()
		row := sweptRow(t, c)

		assert.Equal(t, 2, row.Deployments[0].Behind)
		assert.Equal(t, []string{shaA + "..." + shaHead, shaB + "..." + shaHead}, f.comparisons())
	})

	t.Run("a comparison the forge fails shows no count and keeps the deployment", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))
		f.set(func() { f.compareStatus = http.StatusInternalServerError })

		row := sweptRow(t, c)

		require.Len(t, row.Deployments, 1)
		assert.Zero(t, row.Deployments[0].Behind)
	})

	t.Run("a comparison the forge refuses isn't asked again", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-19T10:00:00Z"))

		sweptRow(t, c)
		c.ExpireDeployments()
		f.set(func() { f.ahead = map[string]int{shaA: 5} })
		row := sweptRow(t, c)

		assert.Len(t, f.comparisons(), 1, "a 404 stays unasked for a while")
		assert.Zero(t, row.Deployments[0].Behind)
	})
}
