package github_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// rulesPageLimit is the most pages a branch's rules are read across. A list
// longer than this is read as unknown, as the settle step reads its own lists.
const rulesPageLimit = 10

// nextPageLink points a response's Link header at the given page.
func nextPageLink(w http.ResponseWriter, r *http.Request, page int) {
	w.Header().Set("Link", `<http://`+r.Host+r.URL.Path+`?page=`+strconv.Itoa(page)+`&per_page=100>; rel="next"`)
}

// pageRecorder keeps the page of each request, in order.
type pageRecorder struct {
	mu    sync.Mutex
	pages []string
}

func (p *pageRecorder) add(r *http.Request) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pages = append(p.pages, r.URL.Query().Get("page"))
}

func (p *pageRecorder) all() []string {
	p.mu.Lock()
	defer p.mu.Unlock()

	return append([]string(nil), p.pages...)
}

func TestFetch_StrictRuleOnTheThirdPageOfRules_ReadsThePagesInOrder(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	var seen pageRecorder
	srv := upToDateServerRules(t, "BEHIND", nil, &reads, nil, func(w http.ResponseWriter, r *http.Request) {
		seen.add(r)
		switch r.URL.Query().Get("page") {
		case "3":
			writeJSON(t, w, []map[string]any{ruleBody(true)})
		case "2":
			nextPageLink(w, r, 3)
			writeJSON(t, w, []map[string]any{ruleBody(false)})
		default:
			nextPageLink(w, r, 2)
			writeJSON(t, w, []map[string]any{ruleBody(false)})
		}
	})

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	require.NotNil(t, result.PullRequests[0].BaseRequiresUpToDate)
	assert.True(t, *result.PullRequests[0].BaseRequiresUpToDate)
	assert.Equal(t, []string{"", "2", "3"}, seen.all())
}

func TestFetch_RulesLinkThatDoesNotAdvance_EndsTheReadAsUnknown(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	var seen pageRecorder
	srv := upToDateServerRules(t, "BEHIND", nil, &reads, nil, func(w http.ResponseWriter, r *http.Request) {
		seen.add(r)
		nextPageLink(w, r, 1)
		writeJSON(t, w, []map[string]any{ruleBody(false)})
	})

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Nil(t, result.PullRequests[0].BaseRequiresUpToDate)
	assert.Equal(t, []string{"", "1"}, seen.all())
}

func TestFetch_RulesWithoutAnEnd_AreReadUpToThePageLimitAsUnknown(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	var seen pageRecorder
	srv := upToDateServerRules(t, "BEHIND", nil, &reads, nil, func(w http.ResponseWriter, r *http.Request) {
		seen.add(r)
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		nextPageLink(w, r, page+1)
		writeJSON(t, w, []map[string]any{ruleBody(false)})
	})

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Nil(t, result.PullRequests[0].BaseRequiresUpToDate)
	assert.Len(t, seen.all(), rulesPageLimit)
}

func TestListChecks_RulesetOnTheSecondPageOfRules_CountsAsRequired(t *testing.T) {
	t.Parallel()
	var seen pageRecorder
	client := requiredChecksServer(t, func(mux *http.ServeMux) {
		mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusNotFound)
			writeJSON(t, w, map[string]string{"message": "Branch not protected"})
		})
		mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, r *http.Request) {
			seen.add(r)
			rule := func(context string) map[string]any {
				return map[string]any{
					"type":       "required_status_checks",
					"parameters": map[string]any{"required_status_checks": []map[string]any{{"context": context}}},
				}
			}
			if r.URL.Query().Get("page") == "2" {
				writeJSON(t, w, []map[string]any{rule("lint")})

				return
			}
			nextPageLink(w, r, 2)
			writeJSON(t, w, []map[string]any{rule("build")})
		})
	})

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, map[string]string{"build": "required", "lint": "required", "codecov": "advisory"}, requiredOf(checks))
	assert.Equal(t, []string{"", "2"}, seen.all())
}

func TestListChecks_NullRulesBody_ReadsLikeUnreadableRules(t *testing.T) {
	t.Parallel()
	read := func(rules http.HandlerFunc) map[string]string {
		client := requiredChecksServer(t, func(mux *http.ServeMux) {
			mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"strict": false, "contexts": []string{"build"}})
			})
			mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", rules)
		})
		checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)

		return requiredOf(checks)
	}

	null := read(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("null")) })
	refused := read(func(w http.ResponseWriter, _ *http.Request) { http.Error(w, `{"message":"no"}`, http.StatusForbidden) })

	assert.Equal(t, refused, null)
}

// linearHistoryMerge merges pull request 5 with the repository's rules served
// by rules, and returns the merge method sent.
func linearHistoryMerge(t *testing.T, rules http.HandlerFunc) string {
	t.Helper()
	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, mergeRepoJSON()) })
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", rules)
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	require.NoError(t, github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, ""))
	method, _ := mergeBody["merge_method"].(string)

	return method
}

func TestMergePullRequest_LinearHistoryRuleOnTheSecondPageOfRules_SkipsMerge(t *testing.T) {
	t.Parallel()

	method := linearHistoryMerge(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "2" {
			writeJSON(t, w, []map[string]any{{"type": "required_linear_history"}})

			return
		}
		nextPageLink(w, r, 2)
		writeJSON(t, w, []map[string]any{{"type": "deletion"}})
	})

	assert.Equal(t, "squash", method)
}

func TestMergePullRequest_NullRulesBody_ReadsAsNoLinearHistoryRule(t *testing.T) {
	t.Parallel()

	method := linearHistoryMerge(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("null")) })

	assert.Equal(t, "merge", method)
}
