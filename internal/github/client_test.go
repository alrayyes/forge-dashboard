package github_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// writeJSON runs inside the httptest server's own goroutine, not the test
// goroutine — assert.NoError (Errorf under the hood), never require
// (FailNow/Goexit), which testing's own docs restrict to the test's
// goroutine.
func writeJSON(t *testing.T, w http.ResponseWriter, v any) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	assert.NoError(t, json.NewEncoder(w).Encode(v))
}

// graphqlRequestBody is what the client actually posted — tests read it
// back to assert on the query/variables the client sent, or just to
// dispatch per-page fixtures during pagination.
type graphqlRequestBody struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables"`
}

func readGraphQLRequest(t *testing.T, r *http.Request) graphqlRequestBody {
	t.Helper()
	var body graphqlRequestBody
	assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))

	return body
}

// TestFetch_QueriesNewestPullRequestsAndIssuesFirst is a regression test
// for a real bug: GitHub's GraphQL schema defaults an issues/pullRequests
// connection's order to CREATED_AT ascending — oldest first — when no
// orderBy is given. itemsPerRepo (50) is a hard page cap with no further
// pagination, so on a repo with 50+ open items, "oldest first" silently
// drops everything newer than the 50th-oldest, including whatever a
// webhook just fired for. Asserting on the query text itself, not a
// fixture server's response ordering: this repo's own fake server just
// returns whatever JSON a test hands it, so it can't reproduce GitHub's
// real default-ordering behavior — the only way to prove the fix is to
// confirm the client actually asks for descending order, trusting
// GitHub's own docs for what happens without it.
func TestFetch_QueriesNewestPullRequestsAndIssuesFirst(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		assert.Equal(t, 2, strings.Count(body.Query, "orderBy: {field: CREATED_AT, direction: DESC}"), "both pullRequests and issues should ask for newest first")
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
}

// discoveryOK is an empty but valid answer to the repo discovery query.
func discoveryOK(t *testing.T, w http.ResponseWriter) {
	t.Helper()

	writeJSON(t, w, map[string]any{
		"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"viewer": map[string]any{
				"repositories": map[string]any{
					"pageInfo": map[string]any{"hasNextPage": false},
					"nodes":    []map[string]any{},
				},
			},
		},
	})
}

// A blip of a few seconds must not mark every repository stale (#3160).
func TestFetch_TransientGatewayError_IsRetriedAndStaysReachable(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)

			return
		}
		discoveryOK(t, w)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
}

func TestFetch_EveryAttemptFails_GivesUpAfterThree(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, int32(3), calls.Load())
}

func TestFetch_BadCredentials_IsNotRetried(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusUnauthorized)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, int32(1), calls.Load())
}

func TestFetchRepo_QueriesNewestPullRequestsAndIssuesFirst(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		assert.Equal(t, 2, strings.Count(body.Query, "orderBy: {field: CREATED_AT, direction: DESC}"), "both pullRequests and issues should ask for newest first")
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"pullRequests": map[string]any{"nodes": []map[string]any{}},
					"issues":       map[string]any{"nodes": []map[string]any{}},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	_, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
}

func TestFetch_TokenConfigured_UsesGraphQL(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""},
						"nodes": []map[string]any{
							{
								"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
								"owner":        map[string]any{"login": "alrayyes"},
								"pullRequests": map[string]any{"nodes": []map[string]any{}},
								"issues":       map[string]any{"nodes": []map[string]any{}},
							},
						},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, 1, result.Health.RepoCount)
}

func TestFetch_ReportsRateLimit(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "cost": 3, "remaining": 4922, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.NotNil(t, result.Health.RateLimitGraphQL)
	assert.Equal(t, 5000, result.Health.RateLimitGraphQL.Limit)
	assert.Equal(t, 4922, result.Health.RateLimitGraphQL.Remaining)
	assert.Equal(t, 3, result.Health.RateLimitGraphQL.Cost, "the actual point price this call was charged (#440), not just what's left")
}

func TestFetch_ExcludesArchivedForkedAndReadOnlyRepos(t *testing.T) {
	t.Parallel()

	repoNode := func(name string, archived, fork bool, permission string) map[string]any {
		return map[string]any{
			"name": name, "isArchived": archived, "isFork": fork, "viewerPermission": permission,
			"owner":        map[string]any{"login": "alrayyes"},
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{
							repoNode("active", false, false, "WRITE"),
							repoNode("archived", true, false, "WRITE"),
							repoNode("forked", false, true, "WRITE"),
							repoNode("read-only", false, false, "READ"),
							repoNode("admin", false, false, "ADMIN"),
						},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, 2, result.Health.RepoCount, "only \"active\" (WRITE) and \"admin\" (ADMIN) should count")
	assert.ElementsMatch(t, []dashboard.Repo{
		{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/active", CanManageWebhooks: false},
		{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/admin", CanManageWebhooks: true},
	}, result.Repos, "WRITE tracks the repo but can't manage its webhooks; only ADMIN can")
}

func TestFetch_MapsPullRequestFieldsAndCIFromStatusCheckRollup(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{
							{
								"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
								"owner": map[string]any{"login": "alrayyes"},
								"pullRequests": map[string]any{
									"nodes": []map[string]any{
										{
											"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
											"isDraft": false, "author": map[string]any{"login": "ryankes", "avatarUrl": "https://avatars.example.com/u/1"},
											"labels":    map[string]any{"nodes": []map[string]any{{"name": "topic/monitoring", "color": "1d76db"}}},
											"createdAt": "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
											"commits": map[string]any{
												"nodes": []map[string]any{
													{"commit": map[string]any{"statusCheckRollup": map[string]any{"state": "SUCCESS"}}},
												},
											},
										},
									},
								},
								"issues": map[string]any{"nodes": []map[string]any{}},
							},
						},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	pr := result.PullRequests[0]

	t.Run("basic fields", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, 12, pr.Number)
		assert.Equal(t, "Add NTP alarm", pr.Title)
		assert.Equal(t, "ryankes", pr.Author)
		assert.Equal(t, "alrayyes/a", pr.Repo)
	})
	t.Run("author avatar carries through", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "https://avatars.example.com/u/1", pr.AuthorAvatarURL)
	})
	t.Run("labels carry through", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, []dashboard.Label{{Name: "topic/monitoring", Color: "1d76db"}}, pr.Labels)
	})
	t.Run("CI reflects the status check rollup", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, dashboard.CISuccess, pr.CI)
	})
}

func TestFetch_PullRequestWithNoStatusCheckRollup_ReportsCINone(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{
							{
								"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
								"owner": map[string]any{"login": "alrayyes"},
								"pullRequests": map[string]any{
									"nodes": []map[string]any{
										{
											"number": 1, "title": "x", "url": "https://x", "isDraft": false,
											"author": map[string]any{"login": "u"}, "labels": map[string]any{"nodes": []map[string]any{}},
											"createdAt": "2026-09-01T00:00:00Z", "updatedAt": "2026-09-01T00:00:00Z",
											"commits": map[string]any{
												"nodes": []map[string]any{
													{"commit": map[string]any{"statusCheckRollup": nil}},
												},
											},
										},
									},
								},
								"issues": map[string]any{"nodes": []map[string]any{}},
							},
						},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CINone, result.PullRequests[0].CI)
}

func TestFetch_NullAuthor_ReportsGhost(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{
							{
								"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
								"owner":        map[string]any{"login": "alrayyes"},
								"pullRequests": map[string]any{"nodes": []map[string]any{}},
								"issues": map[string]any{
									"nodes": []map[string]any{
										{
											"number": 5, "title": "deleted account's issue", "url": "https://x",
											"author": nil, "labels": map[string]any{"nodes": []map[string]any{}},
											"createdAt": "2026-09-01T00:00:00Z", "updatedAt": "2026-09-01T00:00:00Z",
										},
									},
								},
							},
						},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	assert.Equal(t, "ghost", result.Issues[0].Author)
}

func TestFetch_FollowsPagination(t *testing.T) {
	t.Parallel()

	repoNode := func(name string) map[string]any {
		return map[string]any{
			"name": name, "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
			"owner":        map[string]any{"login": "alrayyes"},
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}
	}

	calls := 0
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		calls++
		if body.Variables["cursor"] == nil {
			writeJSON(t, w, map[string]any{
				"data": map[string]any{
					"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
					"viewer": map[string]any{
						"repositories": map[string]any{
							"pageInfo": map[string]any{"hasNextPage": true, "endCursor": "cursor-1"},
							"nodes":    []map[string]any{repoNode("a")},
						},
					},
				},
			})

			return
		}
		assert.Equal(t, "cursor-1", body.Variables["cursor"])
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNode("b")},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, 2, result.Health.RepoCount)
	assert.Equal(t, 2, calls)
}

func TestFetch_GraphQLErrorsArray_ReportsUnreachable(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"errors": []map[string]any{{"message": "Could not resolve to a User with the login of 'ghost'."}},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorUnknown), result.Health.Error)
	assert.NotContains(t, result.Health.Error, "Could not resolve to a User")
}

func TestFetch_GraphQLErrorsArray_RateLimitReportedAsHTTP200_StillGetsShortMessageAndRateLimit(t *testing.T) {
	t.Parallel()

	// Confirmed live: GitHub doesn't always reject a rate-limited GraphQL
	// request outright — sometimes it answers 200 with the same "API rate
	// limit exceeded" complaint as a query-level error instead, carrying
	// the same X-RateLimit-* headers regardless.
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", "1789400145")
		writeJSON(t, w, map[string]any{
			"errors": []map[string]any{{"message": "API rate limit exceeded for user ID 511318. If you reach out to GitHub Support for help..."}},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorRateLimited), result.Health.Error)
	assert.NotContains(t, result.Health.Error, "GitHub Support")
	require.NotNil(t, result.Health.RateLimitGraphQL)
	assert.Equal(t, 0, result.Health.RateLimitGraphQL.Remaining)
}

func TestFetch_GraphQL_ClassifiesErrorKindFromStatus(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name       string
		statusCode int
		wantKind   dashboard.ForgeErrorKind
	}{
		{"unauthorized", http.StatusUnauthorized, dashboard.ForgeErrorUnauthorized},
		{"forbidden", http.StatusForbidden, dashboard.ForgeErrorUnauthorized},
		{"not found", http.StatusNotFound, dashboard.ForgeErrorNotFound},
		{"server error", http.StatusInternalServerError, dashboard.ForgeErrorUnknown},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.statusCode)
				writeJSON(t, w, map[string]string{"message": "boom"})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.False(t, result.Health.Reachable)
			assert.Equal(t, tt.wantKind, result.Health.ErrorKind)
		})
	}
}

func TestFetch_GraphQL_RateLimitHeadersOverrideStatusClassification(t *testing.T) {
	t.Parallel()

	// A 403 with an exhausted budget is rate limiting, not "unauthorized" —
	// the header check has to win over the plain status-code mapping.
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]string{"message": "API rate limit exceeded."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorRateLimited, result.Health.ErrorKind)
}

func TestFetch_GraphQL_ClassifiesErrorKindFromExtensionsType(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name          string
		extensionType string
		wantKind      dashboard.ForgeErrorKind
	}{
		{"forbidden", "FORBIDDEN", dashboard.ForgeErrorUnauthorized},
		{"unauthenticated", "UNAUTHENTICATED", dashboard.ForgeErrorUnauthorized},
		{"insufficient scopes", "INSUFFICIENT_SCOPES", dashboard.ForgeErrorUnauthorized},
		{"not found", "NOT_FOUND", dashboard.ForgeErrorNotFound},
		{"rate limited", "RATE_LIMITED", dashboard.ForgeErrorRateLimited},
		{"unrecognized", "SOMETHING_NEW", dashboard.ForgeErrorUnknown},
		{"absent", "", dashboard.ForgeErrorUnknown},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				entry := map[string]any{"message": "boom"}
				if tt.extensionType != "" {
					entry["extensions"] = map[string]string{"type": tt.extensionType}
				}
				writeJSON(t, w, map[string]any{"errors": []map[string]any{entry}})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.False(t, result.Health.Reachable)
			assert.Equal(t, tt.wantKind, result.Health.ErrorKind)
		})
	}
}

func TestFetch_GraphQL_TransportFailure_ClassifiesAsUnreachable(t *testing.T) {
	t.Parallel()

	// Port 1 requires root to bind on Linux — reliably unreachable,
	// unlike a closed httptest server whose port another parallel test
	// can reuse (#1897).
	client := github.NewClient("test-token", "", "http://127.0.0.1:1")
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorUnreachable, result.Health.ErrorKind)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorUnreachable), result.Health.Error)
}

func TestFetch_NoToken_ClassifiesErrorKindFromStatus(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name       string
		statusCode int
		wantKind   dashboard.ForgeErrorKind
	}{
		{"unauthorized", http.StatusUnauthorized, dashboard.ForgeErrorUnauthorized},
		{"not found", http.StatusNotFound, dashboard.ForgeErrorNotFound},
		{"too many requests", http.StatusTooManyRequests, dashboard.ForgeErrorRateLimited},
		{"server error", http.StatusInternalServerError, dashboard.ForgeErrorUnknown},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.statusCode)
				writeJSON(t, w, map[string]string{"message": "boom"})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("", "alrayyes", srv.URL)
			result := client.Fetch(t.Context())

			require.False(t, result.Health.Reachable)
			assert.Equal(t, tt.wantKind, result.Health.ErrorKind)
		})
	}
}

func TestFetch_NoToken_TransportFailure_ClassifiesAsUnreachable(t *testing.T) {
	t.Parallel()

	// Port 1 requires root to bind on Linux — reliably unreachable,
	// unlike a closed httptest server whose port another parallel test
	// can reuse (#1897).
	client := github.NewClient("", "alrayyes", "http://127.0.0.1:1")
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorUnreachable, result.Health.ErrorKind)
}

func TestFetch_ErrorOmitsAPIMessage(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]string{"message": "Repository access blocked"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorUnauthorized), result.Health.Error)
	assert.NotContains(t, result.Health.Error, "Repository access blocked")
}

// TestFetch_RateLimitMessageSanitizedEvenWithoutHeaders is #360's own
// repro: a real incident this session also hit independently showed
// "API rate limit exceeded for user ID 511318." reaching a client
// verbatim, account ID included — a secondary/abuse-limit rejection
// GitHub sent with none of the usual X-RateLimit-* headers, so the
// header-based check in rateLimitShortMessage never got a chance to
// sanitize it. The message's own content is the fallback.
func TestFetch_RateLimitMessageSanitizedEvenWithoutHeaders(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]string{"message": "API rate limit exceeded for user ID 511318."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorRateLimited, result.Health.ErrorKind)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorRateLimited), result.Health.Error)
	assert.NotContains(t, result.Health.Error, "511318")
}

func TestFetch_RateLimitExceeded_ShortMessage_NotGitHubsBoilerplate(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", "1789400145")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]string{
			"message": "API rate limit exceeded for user ID 511318. If you reach out to GitHub Support for help, please include the request ID 96A4:2BFEEC:245A8CA:235532C:6AA812F3 and timestamp 2026-09-14 15:29:55 UTC. For more on scraping GitHub and how it may affect your rights, please review our Terms of Service (https://docs.github.com/en/site-policy/github-terms/github-terms-of-service)",
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorRateLimited), result.Health.Error)
	assert.NotContains(t, result.Health.Error, "Terms of Service")
	assert.NotContains(t, result.Health.Error, "GitHub Support")
}

func TestFetch_RateLimitExceeded_StillPopulatesRateLimit(t *testing.T) {
	t.Parallel()

	// The whole point of #142: this is the one moment a person most needs
	// to see the budget, and the old design never even attempted the
	// check because the request that would have made it also failed.
	// GitHub sends the same X-RateLimit-* headers on the failed response
	// itself.
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", "1789400145")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]string{"message": "API rate limit exceeded."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	require.NotNil(t, result.Health.RateLimitGraphQL)
	assert.Equal(t, 5000, result.Health.RateLimitGraphQL.Limit)
	assert.Equal(t, 0, result.Health.RateLimitGraphQL.Remaining)
	assert.Equal(t, int64(1789400145), result.Health.RateLimitGraphQL.ResetsAt.Unix())
}

func TestFetch_FailureWithNoRateLimitHeaders_LeavesRateLimitNil(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		writeJSON(t, w, map[string]string{"message": "Bad credentials"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorUnauthorized), result.Health.Error)
	assert.Nil(t, result.Health.RateLimitGraphQL, "no rate-limit headers means nothing to report, not a fabricated zero")
}

func TestFetch_RetryAfterStillClassifiesAsRateLimited(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "42")
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "7")
		w.Header().Set("X-RateLimit-Reset", "1789400145")
		w.WriteHeader(http.StatusTooManyRequests)
		writeJSON(t, w, map[string]string{"message": "You have exceeded a secondary rate limit."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorRateLimited, result.Health.ErrorKind)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorRateLimited), result.Health.Error)
	require.NotNil(t, result.Health.RateLimitGraphQL, "the budget the response reported must survive the mapped wording")
	assert.Equal(t, 7, result.Health.RateLimitGraphQL.Remaining)
}

func TestFetch_NoTokenNoUsername_ReportsUnreachable(t *testing.T) {
	t.Parallel()

	client := github.NewClient("", "", "http://unused.invalid")
	result := client.Fetch(t.Context())

	require.False(t, result.Health.Reachable)
	assert.NotEmpty(t, result.Health.Error)
}

// ---- REST fallback: username configured, no token ----

func TestFetch_NoToken_FallsBackToUsernamesPublicRepos(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		assert.Empty(t, r.Header.Get("Authorization"), "the public fallback should never send a credential")
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/tempus-fugit", "name": "tempus-fugit", "owner": map[string]string{"login": "alrayyes"}},
		})
	})
	mux.HandleFunc("/repos/alrayyes/tempus-fugit/pulls", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/tempus-fugit/issues", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("", "alrayyes", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, 1, result.Health.RepoCount)
	assert.Nil(t, result.Health.RateLimitREST, "this fake server sets no X-RateLimit-* headers, so there's nothing to have recorded")
	assert.Equal(t, []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/tempus-fugit"}}, result.Repos)
}

func TestFetch_NoToken_ExcludesArchivedAndForkedRepos(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/active", "name": "active", "owner": map[string]string{"login": "alrayyes"}, "archived": false, "fork": false},
			{"full_name": "alrayyes/archived", "name": "archived", "owner": map[string]string{"login": "alrayyes"}, "archived": true, "fork": false},
			{"full_name": "alrayyes/forked", "name": "forked", "owner": map[string]string{"login": "alrayyes"}, "archived": false, "fork": true},
		})
	})
	mux.HandleFunc("/repos/alrayyes/active/pulls", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/active/issues", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("", "alrayyes", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, 1, result.Health.RepoCount)
}

func TestFetch_NoToken_MapsPullRequestFieldsAndResolvesCIFromCheckRuns(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{
				"number": 12, "title": "Add NTP alarm", "html_url": "https://github.com/alrayyes/a/pull/12",
				"draft": false, "user": map[string]string{"login": "ryankes", "avatar_url": "https://avatars.example.com/u/1"},
				"labels":     []map[string]string{{"name": "topic/monitoring", "color": "1d76db"}},
				"created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-02T00:00:00Z",
				"head": map[string]string{"sha": "cafef00d"},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]string{{"status": "completed", "conclusion": "success"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", noStatuses(t))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("", "alrayyes", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	pr := result.PullRequests[0]
	assert.Equal(t, 12, pr.Number)
	assert.Equal(t, "ryankes", pr.Author)
	assert.Equal(t, "https://avatars.example.com/u/1", pr.AuthorAvatarURL)
	assert.Equal(t, dashboard.CISuccess, pr.CI)
}

func TestFetch_NoToken_ExcludesPullRequestsFromIssues(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{
				"number": 1, "title": "a real issue", "html_url": "https://x",
				"user": map[string]string{"login": "u"}, "labels": []map[string]string{},
				"created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-01T00:00:00Z",
			},
			{
				"number": 2, "title": "actually a PR", "html_url": "https://x",
				"user": map[string]string{"login": "u"}, "labels": []map[string]string{},
				"created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-01T00:00:00Z",
				"pull_request": map[string]string{"url": "https://x"},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("", "alrayyes", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	assert.Equal(t, 1, result.Issues[0].Number)
}

func TestFetch_Source(t *testing.T) {
	t.Parallel()
	var _ dashboard.Source = github.NewClient("token", "", "")
}

func TestClient_ImplementsRepoRefresher(t *testing.T) {
	t.Parallel()
	var _ dashboard.RepoRefresher = github.NewClient("token", "", "")
}

func TestFetchRepo_QueriesOnlyTheNamedRepo(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "compare(") {
			// The behind lookup is its own request, aliased per PR.
			writeJSON(t, w, map[string]any{"data": map[string]any{}})

			return
		}
		assert.Contains(t, body.Query, "repository(owner: $owner, name: $name)")
		assert.Equal(t, "alrayyes", body.Variables["owner"])
		assert.Equal(t, "a", body.Variables["name"])

		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"pullRequests": map[string]any{
						"nodes": []map[string]any{
							{
								"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
								"isDraft": false, "author": map[string]string{"login": "ryankes"},
								"mergeStateStatus": "CLEAN",
								"labels":           map[string]any{"nodes": []map[string]string{{"name": "topic/monitoring", "color": "1d76db"}}},
								"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
								"commits": map[string]any{"nodes": []map[string]any{
									{"commit": map[string]any{"statusCheckRollup": map[string]any{"state": "SUCCESS"}}},
								}},
							},
						},
					},
					"issues": map[string]any{
						"nodes": []map[string]any{
							{
								"number": 7, "title": "a real issue", "url": "https://github.com/alrayyes/a/issues/7",
								"author":    map[string]string{"login": "ryankes"},
								"labels":    map[string]any{"nodes": []map[string]string{}},
								"createdAt": "2026-09-01T00:00:00Z", "updatedAt": "2026-09-01T00:00:00Z",
							},
						},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	prs, issues, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.Equal(t, 12, prs[0].Number)
	assert.Equal(t, "alrayyes/a", prs[0].Repo)
	assert.Equal(t, dashboard.CISuccess, prs[0].CI)
	require.Len(t, issues, 1)
	assert.Equal(t, 7, issues[0].Number)
	assert.Equal(t, "alrayyes/a", issues[0].Repo)
}

func TestFetchRepo_RepositoryNotFound_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": nil}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	_, _, err := client.FetchRepo(t.Context(), "alrayyes", "gone", "alrayyes/gone")

	require.Error(t, err)
}

func TestFetchRepo_GraphQLError_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"errors": []map[string]string{{"message": "Bad credentials"}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	_, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.Error(t, err)
	assert.Contains(t, err.Error(), "Bad credentials")
}

func TestFetch_MapsMergeStatusFromMergeStateStatus(t *testing.T) {
	t.Parallel()

	cases := []struct {
		mergeStateStatus string
		want             dashboard.MergeStatus
	}{
		{"CLEAN", dashboard.MergeMergeable},
		{"DIRTY", dashboard.MergeConflicting},
		{"BLOCKED", dashboard.MergeBlocked},
		// BEHIND is deliberately MergeUnknown, not MergeBlocked (#359):
		// Behind already carries this exact fact (see
		// TestFetch_MapsBehindFromMergeStateStatus below), and the
		// Update-branch button it drives is the specific, actionable
		// signal — a generic "Blocked" pill next to it would say the
		// same thing twice, less usefully the second time.
		{"BEHIND", dashboard.MergeUnknown},
		{"UNSTABLE", dashboard.MergeUnstable},
		{"HAS_HOOKS", dashboard.MergeBlocked},
		{"DRAFT", dashboard.MergeUnknown},
		{"UNKNOWN", dashboard.MergeUnknown},
	}

	for _, tc := range cases {
		t.Run(tc.mergeStateStatus, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner": map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{
											"nodes": []map[string]any{
												{
													"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
													"isDraft": false, "author": map[string]any{"login": "ryankes"},
													"mergeStateStatus": tc.mergeStateStatus,
													"autoMergeRequest": nil,
													"labels":           map[string]any{"nodes": []map[string]any{}},
													"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
													"commits": map[string]any{"nodes": []map[string]any{}},
												},
											},
										},
										"issues": map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].MergeStatus)
		})
	}
}

// TestFetch_MapsBehindFromMergeStateStatus proves Behind is derived
// straight from mergeStateStatus, independent of MergeStatus's own coarser
// bucketing — BEHIND is true here even though it maps to MergeUnknown, not
// MergeBlocked (see TestFetch_MapsMergeStatusFromMergeStateStatus), and
// every value that does stay in the MergeBlocked bucket (BLOCKED,
// UNSTABLE, HAS_HOOKS) is false here, since "something's blocking this"
// isn't the same claim as "specifically because the base moved."
func TestFetch_MapsBehindFromMergeStateStatus(t *testing.T) {
	t.Parallel()

	cases := []struct {
		mergeStateStatus string
		want             bool
	}{
		{"CLEAN", false},
		{"BEHIND", true},
		{"BLOCKED", false},
		{"UNSTABLE", false},
		{"HAS_HOOKS", false},
		{"DIRTY", false},
	}

	for _, tc := range cases {
		t.Run(tc.mergeStateStatus, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner": map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{
											"nodes": []map[string]any{
												{
													"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
													"isDraft": false, "author": map[string]any{"login": "ryankes"},
													"mergeStateStatus": tc.mergeStateStatus,
													"autoMergeRequest": nil,
													"labels":           map[string]any{"nodes": []map[string]any{}},
													"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
													"commits": map[string]any{"nodes": []map[string]any{}},
												},
											},
										},
										"issues": map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].Behind)
		})
	}
}

// TestFetch_MapsEmptyFromDiffstat is a regression test for a real finding
// (the Forgejo-side counterpart already covered in internal/forgejo): a
// pull request can be mergeable while its additions/deletions/changedFiles
// are all 0 — its content already landed on the base branch some other
// route, so merging it would be an empty commit.
func TestFetch_MapsEmptyFromDiffstat(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name                               string
		additions, deletions, changedFiles int
		want                               bool
	}{
		{"all zero: empty", 0, 0, 0, true},
		{"real diff: not empty", 3, 1, 2, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner": map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{
											"nodes": []map[string]any{
												{
													"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
													"isDraft": false, "author": map[string]any{"login": "ryankes"},
													"mergeStateStatus": "CLEAN",
													"additions":        tc.additions,
													"deletions":        tc.deletions,
													"changedFiles":     tc.changedFiles,
													"autoMergeRequest": nil,
													"labels":           map[string]any{"nodes": []map[string]any{}},
													"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
													"commits": map[string]any{"nodes": []map[string]any{}},
												},
											},
										},
										"issues": map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].Empty)
		})
	}
}

// pullRequestNode is a single-PR repositories.nodes fixture shared by the
// behind-detection tests below — mergeStateStatus and headRefOid are the
// two fields that actually vary between cases.
func pullRequestNode(mergeStateStatus string) map[string]any {
	return map[string]any{
		"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
		"owner": map[string]any{"login": "alrayyes"},
		"pullRequests": map[string]any{
			"nodes": []map[string]any{
				{
					"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
					"isDraft": false, "author": map[string]any{"login": "ryankes"},
					"mergeStateStatus": mergeStateStatus,
					"headRefOid":       "deadbeef",
					"autoMergeRequest": nil,
					"labels":           map[string]any{"nodes": []map[string]any{}},
					"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
					"commits": map[string]any{"nodes": []map[string]any{}},
				},
			},
		},
		"issues": map[string]any{"nodes": []map[string]any{}},
	}
}

func reposQueryFixture(repoNode map[string]any) map[string]any {
	return map[string]any{
		"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"viewer": map[string]any{
				"repositories": map[string]any{
					"pageInfo": map[string]any{"hasNextPage": false},
					"nodes":    []map[string]any{repoNode},
				},
			},
		},
	}
}

// TestFetch_MergeStateStatusBlockedButActuallyBehind_ReportsBehindTrue is a
// regression test for #495: GitHub's mergeStateStatus collapses to BLOCKED
// (never BEHIND) whenever a PR is behind its base *and* blocked for
// another reason — confirmed live on alrayyes/forge-dashboard#493, which
// showed BLOCKED while genuinely one commit behind main. A PR whose
// mergeStateStatus isn't itself a reliable signal gets one extra,
// batched compare check instead of being silently reported as not behind.
func TestFetch_MergeStateStatusBlockedButActuallyBehind_ReportsBehindTrue(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "compare(") {
			assert.Equal(t, "alrayyes", body.Variables["owner0"])
			assert.Equal(t, "a", body.Variables["name0"])
			assert.InDelta(t, 12, body.Variables["number0"], 0)
			assert.Equal(t, "deadbeef", body.Variables["head0"])
			writeJSON(t, w, map[string]any{
				"data": map[string]any{
					"pr0": map[string]any{
						"pullRequest": map[string]any{
							"baseRef": map[string]any{
								"compare": map[string]any{"behindBy": 1},
							},
						},
					},
				},
			})

			return
		}
		writeJSON(t, w, reposQueryFixture(pullRequestNode("BLOCKED")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.True(t, result.PullRequests[0].Behind)
}

// TestFetch_MergeStateStatusBlockedAndNotBehind_StaysFalse is the other
// side of the same fix: an ambiguous mergeStateStatus that turns out NOT
// to be behind (behindBy: 0) must not flip Behind to true just because
// the extra check ran.
func TestFetch_MergeStateStatusBlockedAndNotBehind_StaysFalse(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "compare(") {
			writeJSON(t, w, map[string]any{
				"data": map[string]any{
					"pr0": map[string]any{
						"pullRequest": map[string]any{
							"baseRef": map[string]any{
								"compare": map[string]any{"behindBy": 0},
							},
						},
					},
				},
			})

			return
		}
		writeJSON(t, w, reposQueryFixture(pullRequestNode("BLOCKED")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.False(t, result.PullRequests[0].Behind)
}

// TestFetch_BehindMergeStateStatus_IssuesNoCompareQuery guards the one case
// that needs no lookup: BEHIND already says the branch is behind, so a poll
// where every PR is BEHIND must not pay for the compare request.
func TestFetch_BehindMergeStateStatus_IssuesNoCompareQuery(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "compare(") {
			t.Fatal("every PR is already BEHIND — a compare query should never have been sent")
		}
		writeJSON(t, w, reposQueryFixture(pullRequestNode("BEHIND")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.True(t, result.PullRequests[0].Behind)
}

// TestFetch_CleanMergeStateStatus_BehindFollowsCompare is the #1183
// regression: without "require branches to be up to date" GitHub reports a
// PR whose base moved as CLEAN, so mergeStateStatus can't say it is behind.
// The batched compare decides: behindBy above zero is behind, zero is not,
// and a null compare (a deleted head, a fork GitHub can't compare) leaves
// it not behind. Merge stays allowed either way, since CLEAN is mergeable.
func TestFetch_CleanMergeStateStatus_BehindFollowsCompare(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		compare any
		want    bool
	}{
		{"behind by one", map[string]any{"behindBy": 1}, true},
		{"not behind", map[string]any{"behindBy": 0}, false},
		{"null compare", nil, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				body := readGraphQLRequest(t, r)
				if strings.Contains(body.Query, "compare(") {
					writeJSON(t, w, map[string]any{
						"data": map[string]any{
							"pr0": map[string]any{
								"pullRequest": map[string]any{
									"baseRef": map[string]any{"compare": tc.compare},
								},
							},
						},
					})

					return
				}
				writeJSON(t, w, reposQueryFixture(pullRequestNode("CLEAN")))
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].Behind)
			assert.Equal(t, dashboard.MergeMergeable, result.PullRequests[0].MergeStatus)
		})
	}
}

// TestFetch_CompareQueryFails_DegradesToMergeStateStatusOnly matches the
// existing degrade-gracefully convention (see
// TestFetch_HooksAPIFails_DegradesToFalseWithoutFailingFetch): a failed
// follow-up check is a worse answer, not a failed poll.
func TestFetch_CompareQueryFails_DegradesToMergeStateStatusOnly(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "compare(") {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		writeJSON(t, w, reposQueryFixture(pullRequestNode("BLOCKED")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.False(t, result.PullRequests[0].Behind)
}

func TestFetch_MapsAutoMergeFromAutoMergeRequest(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name             string
		autoMergeRequest any
		want             bool
	}{
		{"present means enabled", map[string]any{"mergeMethod": "SQUASH"}, true},
		{"absent means not enabled", nil, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner": map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{
											"nodes": []map[string]any{
												{
													"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
													"isDraft": false, "author": map[string]any{"login": "ryankes"},
													"mergeStateStatus": "CLEAN",
													"autoMergeRequest": tc.autoMergeRequest,
													"labels":           map[string]any{"nodes": []map[string]any{}},
													"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
													"commits": map[string]any{"nodes": []map[string]any{}},
												},
											},
										},
										"issues": map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			require.NotNil(t, result.PullRequests[0].AutoMergeEnabled)
			assert.Equal(t, tc.want, *result.PullRequests[0].AutoMergeEnabled)
			if tc.want {
				assert.Equal(t, dashboard.AutoMergeHeldByForge, result.PullRequests[0].AutoMergeHeldBy)
			} else {
				assert.Empty(t, result.PullRequests[0].AutoMergeHeldBy, "off has no holder")
			}
		})
	}
}

func TestFetch_FlagsAutoMergeArmedByAutomation(t *testing.T) {
	t.Parallel()

	bot := map[string]any{"mergeMethod": "SQUASH", "enabledBy": map[string]any{"__typename": "Bot", "login": "github-actions"}}
	cases := []struct {
		name             string
		own              string
		appInUse         bool
		autoMergeRequest any
		want             bool
	}{
		{"a bot armed it", "forge-dashboard-app", true, bot, true},
		{"a person armed it", "forge-dashboard-app", true, map[string]any{"mergeMethod": "SQUASH", "enabledBy": map[string]any{"__typename": "User", "login": "ryankes"}}, false},
		{"this app's own account armed it", "forge-dashboard-app", true, map[string]any{"mergeMethod": "SQUASH", "enabledBy": map[string]any{"__typename": "Bot", "login": "forge-dashboard-app"}}, false},
		{"an app saved in the board, named as it appears with the bot suffix", "saved-app[bot]", true, map[string]any{"mergeMethod": "SQUASH", "enabledBy": map[string]any{"__typename": "Bot", "login": "saved-app"}}, false},
		{"app configured, slug unresolved", "", true, bot, false},
		{"no app configured, a bot flags", "", false, bot, true},
		{"nobody is named", "forge-dashboard-app", true, map[string]any{"mergeMethod": "SQUASH"}, false},
		{"not armed", "forge-dashboard-app", true, nil, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner": map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{
											"nodes": []map[string]any{
												{
													"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
													"isDraft": false, "author": map[string]any{"login": "ryankes"},
													"mergeStateStatus": "CLEAN",
													"autoMergeRequest": tc.autoMergeRequest,
													"labels":           map[string]any{"nodes": []map[string]any{}},
													"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
													"commits": map[string]any{"nodes": []map[string]any{}},
												},
											},
										},
										"issues": map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			client.SetOwnBot(tc.own, tc.appInUse)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].AutoMergeByAutomation)
		})
	}
}

// TestFetch_MapsAutoMergeAllowedFromViewerCanEnableAutoMerge uses the real
// shape of alrayyes/pipeline-analytics#367 (#738): a stacked pull request
// whose base branch has no protection rule, where GitHub reports
// viewerCanEnableAutoMerge false. A response without the field maps to
// nil, so an older or partial response never hides a working action.
func TestFetch_MapsAutoMergeAllowedFromViewerCanEnableAutoMerge(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		fields map[string]any
		want   *bool
	}{
		{"unprotected stacked base is false", map[string]any{"viewerCanEnableAutoMerge": false}, new(false)},
		{"protected base is true", map[string]any{"viewerCanEnableAutoMerge": true}, new(true)},
		{"absent field is unknown", map[string]any{}, nil},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			var query string
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Query string `json:"query"`
				}
				_ = json.NewDecoder(r.Body).Decode(&body)
				if !strings.Contains(body.Query, "compare(") {
					query = body.Query
				}

				pr := map[string]any{
					"number": 367, "title": "feat(runs): handler", "url": "https://github.com/alrayyes/pipeline-analytics/pull/367",
					"isDraft": false, "author": map[string]any{"login": "ryankes"},
					"mergeStateStatus": "CLEAN",
					"autoMergeRequest": nil,
					"labels":           map[string]any{"nodes": []map[string]any{}},
					"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
					"commits": map[string]any{"nodes": []map[string]any{}},
				}
				maps.Copy(pr, tc.fields)
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "pipeline-analytics", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner":        map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{"nodes": []map[string]any{pr}},
										"issues":       map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			assert.Contains(t, query, "viewerCanEnableAutoMerge")
			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].AutoMergeAllowed)
		})
	}
}

// restFallbackPullServer serves one open pull request over the REST endpoints
// the no-token path reads. autoMerge is the pull request's auto_merge value:
// an object when on, nil (JSON null) when off.
func restFallbackPullServer(t *testing.T, autoMerge any) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{
				"number": 12, "title": "Add NTP alarm", "html_url": "https://github.com/alrayyes/a/pull/12",
				"draft": false, "user": map[string]string{"login": "ryankes"},
				"labels":     []map[string]string{},
				"created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-02T00:00:00Z",
				"head":       map[string]string{"sha": "cafef00d"},
				"auto_merge": autoMerge,
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]string{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"state": "success"})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

// TestFetch_NoToken_AutoMergeFreeButMergeStatusUnknown documents the
// REST-fallback path's asymmetry: AutoMerge is already on the List
// response go-github decodes, but Mergeable/MergeableState aren't (per
// go-github's own doc comment), and this path deliberately doesn't pay a
// per-PR Get call to resolve them — see design.md's Open Questions in
// openspec/changes/archive/*/show-pr-merge-status.
func TestFetch_NoToken_AutoMergeFreeButMergeStatusUnknown(t *testing.T) {
	t.Parallel()

	srv := restFallbackPullServer(t, map[string]string{"merge_method": "squash"})

	client := github.NewClient("", "alrayyes", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	pr := result.PullRequests[0]
	assert.Equal(t, dashboard.MergeUnknown, pr.MergeStatus)
	require.NotNil(t, pr.AutoMergeEnabled)
	assert.True(t, *pr.AutoMergeEnabled)
	assert.Equal(t, dashboard.AutoMergeHeldByForge, pr.AutoMergeHeldBy)
}

// With auto-merge off the REST fallback reports it disabled and names no
// holder, the same as the GraphQL path (#1608).
func TestFetch_NoToken_AutoMergeOffOmitsHolder(t *testing.T) {
	t.Parallel()

	srv := restFallbackPullServer(t, nil)

	client := github.NewClient("", "alrayyes", srv.URL)
	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	pr := result.PullRequests[0]
	require.NotNil(t, pr.AutoMergeEnabled)
	assert.False(t, *pr.AutoMergeEnabled)
	assert.Empty(t, pr.AutoMergeHeldBy)
}

func repoNodeWithOwnerName() map[string]any {
	return map[string]any{
		"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
		"owner":        map[string]any{"login": "alrayyes"},
		"pullRequests": map[string]any{"nodes": []map[string]any{}},
		"issues":       map[string]any{"nodes": []map[string]any{}},
	}
}

func TestFetch_SetWebhookPath_MarksRepoWithMatchingHookAsHasWebhook(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"id": 1, "config": map[string]any{"url": "https://elsewhere.example/hook"}},
			{"id": 2, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	require.Len(t, result.Repos, 1)
	assert.True(t, result.Repos[0].HasWebhook)
}

// TestFetch_CheckWebhooksSuccess_ReportsRESTRateLimit is #361's own core
// property: checkWebhooks is the one REST call fetchViaGraphQL still
// makes per poll, and its own rate-limit budget — a completely separate
// 5000/hour allowance from the GraphQL query's own rateLimit block —
// has to reach ForgeHealth distinctly, not get silently dropped just
// because the overall fetch is GraphQL-driven.
func TestFetch_CheckWebhooksSuccess_ReportsRESTRateLimit(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "4321")
		w.Header().Set("X-RateLimit-Reset", "1789400145")
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	require.NotNil(t, result.Health.RateLimitGraphQL)
	assert.Equal(t, 4999, result.Health.RateLimitGraphQL.Remaining, "the GraphQL budget the query itself reported")
	require.NotNil(t, result.Health.RateLimitREST)
	assert.Equal(t, 5000, result.Health.RateLimitREST.Limit)
	assert.Equal(t, 4321, result.Health.RateLimitREST.Remaining, "checkWebhooks' own REST budget, distinct from GraphQL's")
	assert.Equal(t, int64(1789400145), result.Health.RateLimitREST.ResetsAt.Unix())
}

// TestFetch_CheckWebhooksRateLimited_StillReportsRESTRateLimit is the
// case that matters most: exactly when the REST budget is what just ran
// out, its own response still carries the headers saying so — this must
// reach RateLimitREST from the failure path too, not only a success.
func TestFetch_CheckWebhooksRateLimited_StillReportsRESTRateLimit(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", "1789400145")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]string{"message": "API rate limit exceeded."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	result := client.Fetch(t.Context())

	// checkWebhooks logs and skips a per-repo failure rather than
	// failing the whole forge (see its own doc comment) — the fetch as
	// a whole still succeeds, just with HasWebhook left false for the
	// one repo whose check failed.
	require.True(t, result.Health.Reachable)
	require.Len(t, result.Repos, 1)
	assert.False(t, result.Repos[0].HasWebhook)
	require.NotNil(t, result.Health.RateLimitREST)
	assert.Equal(t, 0, result.Health.RateLimitREST.Remaining)
}

func TestFetch_SetWebhookPath_NoMatchingHook(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"id": 1, "config": map[string]any{"url": "https://elsewhere.example/hook"}},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	require.Len(t, result.Repos, 1)
	assert.False(t, result.Repos[0].HasWebhook)
}

func TestFetch_NoWebhookPathConfigured_SkipsHookCheckEntirely(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(_ http.ResponseWriter, _ *http.Request) {
		t.Fatal("the hooks endpoint should not be called with no webhook path configured")
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	require.Len(t, result.Repos, 1)
	assert.False(t, result.Repos[0].HasWebhook)
}

func TestFetch_HooksAPIFails_DegradesToFalseWithoutFailingFetch(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	require.Len(t, result.Repos, 1)
	assert.False(t, result.Repos[0].HasWebhook)
}

func TestEnsureWebhook_CreatesWhenMissing(t *testing.T) {
	t.Parallel()

	var createBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			writeJSON(t, w, []map[string]any{
				{"id": 1, "config": map[string]any{"url": "https://elsewhere.example/hook"}},
			})
		case http.MethodPost:
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&createBody))
			writeJSON(t, w, map[string]any{"id": 2})
		default:
			t.Fatalf("unexpected method %s", r.Method)
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnsureWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	require.NotNil(t, createBody)
	config, ok := createBody["config"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "https://dashboard.example/api/webhooks/github/tok123", config["url"])
	assert.Equal(t, "sekret", config["secret"])
	assert.Equal(t, "json", config["content_type"])
	assert.Equal(t, true, createBody["active"])
	assert.ElementsMatch(t, []any{"pull_request", "issues", "issue_comment", "pull_request_review", "pull_request_review_comment", "pull_request_review_thread", "status", "check_run", "push", "release", "repository", "dependabot_alert", "secret_scanning_alert", "branch_protection_rule", "repository_ruleset", "workflow_run", "milestone", "star", "fork", "sub_issues"}, createBody["events"])
}

func TestEnsureWebhook_EditsExistingHookInPlace(t *testing.T) {
	t.Parallel()

	var editBody map[string]any
	var editedPath string
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		writeJSON(t, w, []map[string]any{
			{"id": 7, "events": []string{"pull_request", "issues", "status", "check_run"}, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}, "active": false},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
		editedPath = r.URL.Path
		assert.Equal(t, http.MethodPatch, r.Method)
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&editBody))
		writeJSON(t, w, map[string]any{"id": 7})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnsureWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	assert.Equal(t, "/repos/alrayyes/a/hooks/7", editedPath)
	assert.Equal(t, true, editBody["active"])
	// A hook made before comment events existed gets them at the next ensure,
	// in place: the POST handler above would fail the test on a duplicate.
	assert.Contains(t, editBody["events"], "issue_comment")
	assert.Contains(t, editBody["events"], "pull_request_review")
	assert.Contains(t, editBody["events"], "pull_request_review_comment")
}

// TestEnsureWebhook_SendsAuthorizationHeader is a regression test for a
// real bug: the REST client used for webhook calls was built from a bare
// http.Client and never had the token applied to it, so every request
// went out with no Authorization header at all. Real GitHub rejects that
// with 401 "Requires authentication" — reproduced here by having the
// fake server do the same, rather than asserting on the header directly,
// so the test fails the same way a live call against github.com would.
func TestEnsureWebhook_SendsAuthorizationHeader(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-token" {
			w.WriteHeader(http.StatusUnauthorized)
			writeJSON(t, w, map[string]any{"message": "Requires authentication"})

			return
		}
		switch r.Method {
		case http.MethodGet:
			writeJSON(t, w, []map[string]any{})
		case http.MethodPost:
			writeJSON(t, w, map[string]any{"id": 2})
		default:
			t.Fatalf("unexpected method %s", r.Method)
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnsureWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
}

func TestEnsureWebhook_ForgeErrorPropagates(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			w.WriteHeader(http.StatusForbidden)

			return
		}
		t.Fatalf("unexpected method %s", r.Method)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnsureWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.Error(t, err)
}

// TestEnsureWebhook_RateLimited_ClassifiesAsDashboardClientError is a
// regression test for a real bug: EnsureWebhook returns the package's own
// unexported apiError, which carries a Kind classification internally but
// was never promoted to dashboard.ClientError at this method's own
// boundary — unlike internal/forgejo's client, which always wraps at its
// equivalent boundary (forgejoError). clientErrorStatus (internal/api/
// webhook_ensure.go) classifies purely via errors.As(err,
// &dashboard.ClientError{}), so a real GitHub rate-limit response here fell
// through to the generic 502 default instead of 429 — indistinguishable
// from a genuine outage. This reproduces the real shape GitHub sends for
// core rate limiting: 403 with X-RateLimit-Remaining: 0 (go-github's own
// CheckResponse is what turns that into a *github.RateLimitError).
func TestEnsureWebhook_RateLimited_ClassifiesAsDashboardClientError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": "API rate limit exceeded"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnsureWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorRateLimited, clientErr.Kind)
}

func TestMergePullRequest_RepoAllowsMergeCommit_UsesMerge(t *testing.T) {
	t.Parallel()

	var mergedPath string
	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"allow_merge_commit": true,
			"allow_squash_merge": true,
			"allow_rebase_merge": true,
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		mergedPath = r.URL.Path
		assert.Equal(t, http.MethodPut, r.Method)
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true, "message": "Pull Request successfully merged"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "/repos/alrayyes/a/pulls/5/merge", mergedPath)
	assert.Equal(t, "merge", mergeBody["merge_method"])
}

func TestMergePullRequest_RepoDisallowsMergeCommit_FallsBackToSquash(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"allow_merge_commit": false,
			"allow_squash_merge": true,
			"allow_rebase_merge": false,
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true, "message": "Pull Request successfully merged"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "squash", mergeBody["merge_method"])
}

func TestMergePullRequest_Squash_TitlesTheCommitWithThePullRequestTitle(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_squash_merge": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "title": "docs(openspec): archive a change"})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "docs(openspec): archive a change (#5)", mergeBody["commit_title"])
}

func TestMergePullRequest_Squash_BodiesTheCommitWithThePullRequestDescription(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_squash_merge": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "title": "feat(web): add a tab", "body": "Why it matters.\n\nRefs #9"})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	// Sending only a title makes GitHub write the body itself, as the title
	// again plus a closing line, which release-please reads as a second commit.
	assert.Equal(t, "Why it matters.\n\nRefs #9", mergeBody["commit_message"])
}

func TestMergePullRequest_Squash_BlankDescription_SendsAnEmptyBody(t *testing.T) {
	t.Parallel()

	for name, description := range map[string]string{"empty": "", "whitespace only": " \n\t\n"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var mergeBody map[string]any
			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"allow_squash_merge": true})
			})
			mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"number": 5, "title": "feat(web): add a tab", "body": description})
			})
			mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
				assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
				writeJSON(t, w, map[string]any{"merged": true})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

			require.NoError(t, err)
			// Left out, the body is GitHub's own: the title again plus a closing line.
			assert.Contains(t, mergeBody, "commit_message")
			assert.Empty(t, mergeBody["commit_message"])
		})
	}
}

func TestMergePullRequest_Squash_PullRequestLookupFails_StillMerges(t *testing.T) {
	t.Parallel()

	var merged bool
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_squash_merge": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, _ *http.Request) {
		merged = true
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.True(t, merged, "a title lookup that fails must not stop the merge")
}

func TestMergePullRequest_MergeCommit_SendsNoCommitTitle(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_merge_commit": true, "allow_squash_merge": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.NotContains(t, mergeBody, "commit_title")
}

func TestMergePullRequest_RepoAllowsOnlyRebase_UsesRebase(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"allow_merge_commit": false,
			"allow_squash_merge": false,
			"allow_rebase_merge": true,
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true, "message": "Pull Request successfully merged"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "rebase", mergeBody["merge_method"])
}

func mergeRepoJSON() map[string]any {
	return map[string]any{
		"default_branch":     "main",
		"allow_merge_commit": true,
		"allow_squash_merge": true,
		"allow_rebase_merge": true,
	}
}

func TestMergePullRequest_ProtectionRequiresLinearHistory_SkipsMerge(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, mergeRepoJSON()) })
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "squash", mergeBody["merge_method"])
}

func TestMergePullRequest_RulesetRequiresLinearHistory_SkipsMerge(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, mergeRepoJSON()) })
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"type": "required_linear_history"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "squash", mergeBody["merge_method"])
}

func TestMergePullRequest_LinearHistoryAndOnlyMergeAllowed_KeepsMerge(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"default_branch": "main", "allow_merge_commit": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "merge", mergeBody["merge_method"])
}

// The rule belongs to the branch the pull request targets, which is not
// always the default branch (a release branch, a stack parent).
func TestMergePullRequest_BaseBranchRequiresLinearHistory_SkipsMerge(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, mergeRepoJSON()) })
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"title": "Add a thing", "base": map[string]any{"ref": "release"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/release/protection", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "squash", mergeBody["merge_method"])
}

func TestMergePullRequest_OnlyDefaultBranchRequiresLinearHistory_KeepsMerge(t *testing.T) {
	t.Parallel()

	var mergeBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, mergeRepoJSON()) })
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"title": "Add a thing", "base": map[string]any{"ref": "release"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, r *http.Request) {
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&mergeBody))
		writeJSON(t, w, map[string]any{"merged": true})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.NoError(t, err)
	assert.Equal(t, "merge", mergeBody["merge_method"])
}

func TestEnableAutoMerge_BaseBranchRequiresLinearHistory_SkipsMerge(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"mergeCommitAllowed": true,
			"squashMergeAllowed": true,
			"rebaseMergeAllowed": true,
			"defaultBranchRef":   map[string]any{"name": "main"},
			"pullRequest":        map[string]any{"id": "PR_kwABC", "baseRefName": "release"},
		}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/release/protection", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "SQUASH", mutationVars["method"])
}

func TestEnableAutoMerge_ProtectionRequiresLinearHistory_SkipsMerge(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"mergeCommitAllowed": true,
			"squashMergeAllowed": true,
			"rebaseMergeAllowed": true,
			"defaultBranchRef":   map[string]any{"name": "main"},
			"pullRequest":        map[string]any{"id": "PR_kwABC"},
		}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"required_linear_history": map[string]any{"enabled": true}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "SQUASH", mutationVars["method"])
}

func TestMergePullRequest_RepoLookupFails_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(t, w, map[string]any{"message": "Not Found"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}

func TestMergePullRequest_NotMergeable_ClassifiesAsForgeErrorConflict(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_merge_commit": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusMethodNotAllowed)
		writeJSON(t, w, map[string]any{"message": "Pull Request is not mergeable"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorConflict, clientErr.Kind)
}

func TestClosePullRequest_ClosesViaEditEndpoint(t *testing.T) {
	t.Parallel()

	var editBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&editBody))
		writeJSON(t, w, map[string]any{"number": 5, "state": "closed"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.ClosePullRequest(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.NotNil(t, editBody)
	assert.Equal(t, "closed", editBody["state"])
}

func TestClosePullRequest_ForgeRejects_ClassifiesTheError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(t, w, map[string]any{"message": "Not Found"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.ClosePullRequest(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}

func TestUpdateBranch_CallsTheUpdateEndpoint(t *testing.T) {
	t.Parallel()

	var updatedPath string
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, r *http.Request) {
		updatedPath = r.URL.Path
		assert.Equal(t, http.MethodPut, r.Method)
		writeJSON(t, w, map[string]any{"message": "Updating pull request branch."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	accepted, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.False(t, accepted)
	assert.Equal(t, "/repos/alrayyes/a/pulls/5/update-branch", updatedPath)
}

func TestUpdateBranch_ScheduledAsBackgroundJob_ReportsAcceptedNotAnError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	accepted, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.True(t, accepted)
}

func TestUpdateBranch_CannotMergeCleanly_ClassifiesAsForgeErrorConflict(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		writeJSON(t, w, map[string]any{"message": "Merge conflict"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorConflict, clientErr.Kind)
}

// GitHub's update-branch endpoint answers 422, not 409, when the head
// can't be updated cleanly (#701).
func TestUpdateBranch_UnprocessableEntity_ClassifiesAsForgeErrorConflict(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		writeJSON(t, w, map[string]any{"message": "merge conflict between base and head"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorConflict, clientErr.Kind)
}

// GitHub answers its own 5xx to an update-branch request now and then
// ("Server Error"). The call is idempotent, so one more try after a short
// wait is safe, and usually enough.
func TestUpdateBranch_ServerError_IsTriedOnceMoreAndCanSucceed(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusInternalServerError)
			writeJSON(t, w, map[string]any{"message": "Server Error"})

			return
		}
		w.WriteHeader(http.StatusAccepted)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetServerErrorRetryWait(time.Millisecond)

	accepted, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.True(t, accepted)
	assert.Equal(t, int32(2), calls.Load())
}

func TestUpdateBranch_ServerErrorTwice_CarriesTheUpstreamStatusAndRequestID(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("X-GitHub-Request-Id", "DC37:31D3AC:5E7D4F9:83EE23F:6AD77763")
		w.WriteHeader(http.StatusBadGateway)
		writeJSON(t, w, map[string]any{"message": "Server Error"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetServerErrorRetryWait(time.Millisecond)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, http.StatusBadGateway, clientErr.UpstreamStatus)
	assert.Equal(t, "DC37:31D3AC:5E7D4F9:83EE23F:6AD77763", clientErr.RequestID)
	assert.Equal(t, int32(2), calls.Load(), "one try and one more, not a loop")
}

// A conflict is the branch's own answer, not GitHub's trouble: asking again
// would only repeat it.
func TestUpdateBranch_UnprocessableEntity_IsNotTriedAgain(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusUnprocessableEntity)
		writeJSON(t, w, map[string]any{"message": "merge conflict between base and head"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetServerErrorRetryWait(time.Millisecond)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Zero(t, clientErr.UpstreamStatus, "only a 5xx is GitHub's own failure")
	assert.Equal(t, int32(1), calls.Load())
}

func TestUpdateBranch_ServerError_StopsWaitingWhenTheRequestEnds(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
		writeJSON(t, w, map[string]any{"message": "Server Error"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	// The request ends the moment the client starts its retry wait, and the
	// wait itself never fires, so only the request ending can release it.
	github.SetWaitForTest(client, func(time.Duration) <-chan time.Time {
		cancel()

		return nil
	})

	type result struct{ err error }
	done := make(chan result, 1)
	go func() {
		_, err := client.UpdateBranch(ctx, "alrayyes", "a", 5)
		done <- result{err}
	}()

	select {
	case got := <-done:
		var clientErr *dashboard.ClientError
		require.ErrorAs(t, got.err, &clientErr)
		assert.Equal(t, http.StatusInternalServerError, clientErr.UpstreamStatus)
		require.NotErrorIs(t, got.err, context.Canceled)
		assert.Equal(t, int32(1), calls.Load())
	case <-time.After(5 * time.Second):
		t.Fatal("the wait did not end with the request")
	}
}

// The first try may have worked and only its answer been lost. GitHub then
// answers the second with 422 "no new commits": the branch is already up to
// date, which is what was asked for, so it is a success and not a conflict.
func TestUpdateBranch_NoNewCommitsAfterARetry_IsSuccess(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)
			writeJSON(t, w, map[string]any{"message": "Server Error"})

			return
		}
		w.WriteHeader(http.StatusUnprocessableEntity)
		writeJSON(t, w, map[string]any{"message": "There are no new commits on the base branch."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetServerErrorRetryWait(time.Millisecond)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, int32(2), calls.Load())
}

// Only the retry gets that reading. On the first try the same answer means
// the branch was already up to date, which the person is told.
func TestUpdateBranch_NoNewCommitsOnTheFirstTry_StaysARefusal(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		writeJSON(t, w, map[string]any{"message": "There are no new commits on the base branch."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
}

func TestUpdateBranch_RealConflictAfterARetry_StaysAConflict(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/update-branch", func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusInternalServerError)
			writeJSON(t, w, map[string]any{"message": "Server Error"})

			return
		}
		w.WriteHeader(http.StatusUnprocessableEntity)
		writeJSON(t, w, map[string]any{"message": "merge conflict between base and head"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetServerErrorRetryWait(time.Millisecond)

	_, err := client.UpdateBranch(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorConflict, clientErr.Kind)
}

// A GraphQL call GitHub answers with its own 5xx (Enable and cancel auto-merge
// use it) carries the status and request id like a REST one.
func TestEnableAutoMerge_GitHubServerError_CarriesTheUpstreamStatusAndRequestID(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-GitHub-Request-Id", "AAAA:1111:2222:3333:4444")
		w.WriteHeader(http.StatusBadGateway)
		writeJSON(t, w, map[string]any{"message": "Server Error"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, http.StatusBadGateway, clientErr.UpstreamStatus)
	assert.Equal(t, "AAAA:1111:2222:3333:4444", clientErr.RequestID)
}

// A query-level error comes back as a 200, so there is no 5xx to carry; the
// request id still goes with it, so a report can be traced.
func TestEnableAutoMerge_QueryLevelError_CarriesTheRequestIDButNoUpstreamStatus(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-GitHub-Request-Id", "BBBB:1111:2222:3333:4444")
		writeJSON(t, w, map[string]any{"errors": []map[string]any{{"message": "Something went wrong while executing your query."}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, "BBBB:1111:2222:3333:4444", clientErr.RequestID)
	assert.Zero(t, clientErr.UpstreamStatus)
}

func TestListChecks_ReturnsEveryCheckRunForThePullRequestsHeadSHA(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "build", "status": "completed", "conclusion": "success", "html_url": "https://github.com/alrayyes/a/runs/1"},
			{"name": "test", "status": "in_progress", "html_url": "https://github.com/alrayyes/a/runs/2"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 2)
	assert.Equal(t, dashboard.Check{Name: "build", State: dashboard.CheckSuccess, ReportedConclusion: "success", URL: "https://github.com/alrayyes/a/runs/1"}, checks[0])
	assert.Equal(t, dashboard.Check{Name: "test", State: dashboard.CheckRunning, URL: "https://github.com/alrayyes/a/runs/2"}, checks[1])
}

func TestListChecks_MapsEveryStatusAndConclusionToACheckState(t *testing.T) {
	t.Parallel()

	tests := []struct {
		status     string
		conclusion string
		want       dashboard.CheckState
	}{
		{status: "queued", want: dashboard.CheckQueued},
		{status: "in_progress", want: dashboard.CheckRunning},
		{status: "completed", conclusion: "success", want: dashboard.CheckSuccess},
		{status: "completed", conclusion: "neutral", want: dashboard.CheckSuccess},
		{status: "completed", conclusion: "failure", want: dashboard.CheckFailure},
		{status: "completed", conclusion: "action_required", want: dashboard.CheckAwaitingApproval},
		{status: "completed", conclusion: "cancelled", want: dashboard.CheckCancelled},
		{status: "completed", conclusion: "skipped", want: dashboard.CheckSkipped},
		{status: "completed", conclusion: "timed_out", want: dashboard.CheckTimedOut},
	}

	for _, tt := range tests {
		t.Run(tt.status+"/"+tt.conclusion, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
			})
			mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
					{"name": "job", "status": tt.status, "conclusion": tt.conclusion},
				}})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)

			checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			require.Len(t, checks, 1)
			assert.Equal(t, tt.want, checks[0].State)
		})
	}
}

func TestListChecks_NoCheckRuns_FallsBackToCombinedStatus(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{
			{"context": "ci/legacy", "state": "pending", "target_url": "https://ci.example/build/1"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 1)
	assert.Equal(t, dashboard.Check{Name: "ci/legacy", State: dashboard.CheckRunning, URL: "https://ci.example/build/1"}, checks[0])
}

func TestListChecks_NoChecksAtAll_ReturnsEmptySlice(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Empty(t, checks)
}

func TestListDefaultBranchChecks_ReturnsTheCheckRunsOfTheNewestCommit(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}, {"sha": "deadbeef"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "build", "status": "completed", "conclusion": "success", "html_url": "https://github.com/alrayyes/a/runs/1"},
			{"name": "test", "status": "in_progress", "html_url": "https://github.com/alrayyes/a/runs/2"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.Check{
		{Name: "build", State: dashboard.CheckSuccess, ReportedConclusion: "success", URL: "https://github.com/alrayyes/a/runs/1"},
		{Name: "test", State: dashboard.CheckRunning, URL: "https://github.com/alrayyes/a/runs/2"},
	}, checks)
}

// A gateway error from GitHub's edge carries an HTML or empty body, so the
// error has no message of its own; the log line must still say what happened.
func TestListDefaultBranchChecks_GatewayErrorWithoutMessage_NamesTheStatus(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.Error(t, err)
	assert.Contains(t, err.Error(), "502 Bad Gateway")
}

// A release bot's "[skip ci]" commit has no checks; the row shows the commit
// before it, so the panel must too (the pill and the panel describe one run).
func TestListDefaultBranchChecks_NewestCommitHasNoChecks_UsesTheNewestThatDoes(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}, {"sha": "deadbeef"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/deadbeef/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "build", "status": "completed", "conclusion": "success", "html_url": "https://github.com/alrayyes/a/runs/9"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, "https://github.com/alrayyes/a/runs/9", checks[0].URL)
}

func TestListDefaultBranchChecks_NoCommitHasChecks_ReturnsNone(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Empty(t, checks)
}

// GitHub answers 409 "Git Repository is empty" for the commits of a repo with
// no commit yet, which is no pipeline, the way its row reads it.
func TestListDefaultBranchChecks_EmptyRepo_ReturnsNone(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		writeJSON(t, w, map[string]any{"message": "Git Repository is empty."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Empty(t, checks)
}

func TestListDefaultBranchChecks_CommitListFails_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(t, w, map[string]any{"message": "Not Found"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.Error(t, err)
}

func TestListChecks_PullRequestLookupFails_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(t, w, map[string]any{"message": "Not Found"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}

func TestEnableAutoMerge_RepoAllowsMergeCommit_UsesMerge(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"mergeCommitAllowed": true,
					"squashMergeAllowed": true,
					"rebaseMergeAllowed": true,
					"pullRequest":        map[string]any{"id": "PR_kwABC"},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.NotNil(t, mutationVars)
	assert.Equal(t, "PR_kwABC", mutationVars["id"])
	assert.Equal(t, "MERGE", mutationVars["method"])
}

func TestEnableAutoMerge_RepoDisallowsMergeCommit_FallsBackToSquash(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"mergeCommitAllowed": false,
					"squashMergeAllowed": true,
					"rebaseMergeAllowed": false,
					"pullRequest":        map[string]any{"id": "PR_kwABC"},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "SQUASH", mutationVars["method"])
}

func TestEnableAutoMerge_Squash_TitlesTheCommitWithThePullRequestTitle(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"squashMergeAllowed": true,
			"defaultBranchRef":   map[string]any{"name": "main"},
			"pullRequest":        map[string]any{"id": "PR_kwABC", "title": "docs(openspec): archive a change"},
		}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "docs(openspec): archive a change (#5)", mutationVars["headline"])
}

func TestEnableAutoMerge_Squash_BodiesTheCommitWithThePullRequestDescription(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"squashMergeAllowed": true,
			"defaultBranchRef":   map[string]any{"name": "main"},
			"pullRequest":        map[string]any{"id": "PR_kwABC", "title": "feat(web): add a tab", "body": "Why it matters.\n\nRefs #9"},
		}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "Why it matters.\n\nRefs #9", mutationVars["body"])
}

func TestEnableAutoMerge_Squash_BlankDescription_SendsAnEmptyBody(t *testing.T) {
	t.Parallel()

	for name, description := range map[string]string{"empty": "", "whitespace only": " \n\t\n"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var mutationVars map[string]any
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				body := readGraphQLRequest(t, r)
				if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
					mutationVars = body.Variables
					writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

					return
				}
				writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
					"squashMergeAllowed": true,
					"defaultBranchRef":   map[string]any{"name": "main"},
					"pullRequest":        map[string]any{"id": "PR_kwABC", "title": "feat(web): add a tab", "body": description},
				}}})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			err := github.NewClient("test-token", "", srv.URL).EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			// An empty string, not null: null leaves GitHub to write its own body.
			assert.Contains(t, mutationVars, "body")
			assert.Empty(t, mutationVars["body"])
		})
	}
}

func TestEnableAutoMerge_RepoAllowsOnlyRebase_UsesRebase(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"enablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"mergeCommitAllowed": false,
					"squashMergeAllowed": false,
					"rebaseMergeAllowed": true,
					"pullRequest":        map[string]any{"id": "PR_kwABC"},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "REBASE", mutationVars["method"])
}

func TestEnableAutoMerge_LookupFails_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"errors": []map[string]string{{"message": "Bad credentials"}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "Bad credentials")
}

// TestEnableAutoMerge_RepoDoesNotAllowAutoMerge_ReturnsError is the case
// AC #3 (#526) exists for: a repo whose own allow_auto_merge setting is
// off rejects the mutation itself with a real GraphQL error, surfaced
// here rather than pre-checked — there's no separate "does this repo
// allow auto-merge" field this client fetches ahead of time.
func TestEnableAutoMerge_RepoDoesNotAllowAutoMerge_ReturnsError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
			writeJSON(t, w, map[string]any{"errors": []map[string]any{{
				"message":    "Auto merge is not allowed for this repository",
				"extensions": map[string]string{"type": "UNPROCESSABLE"},
			}}})

			return
		}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"mergeCommitAllowed": true,
					"squashMergeAllowed": true,
					"rebaseMergeAllowed": true,
					"pullRequest":        map[string]any{"id": "PR_kwABC"},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "not allowed")
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
}

func TestFetch_MapsReviewState(t *testing.T) {
	t.Parallel()

	reviews := func(states ...string) map[string]any {
		nodes := make([]map[string]any, 0, len(states))
		for _, s := range states {
			nodes = append(nodes, map[string]any{"state": s})
		}

		return map[string]any{"nodes": nodes}
	}

	cases := []struct {
		name     string
		decision any
		requests int
		latest   map[string]any
		want     dashboard.ReviewState
	}{
		{"review required", "REVIEW_REQUIRED", 2, reviews(), dashboard.ReviewState{Decision: dashboard.ReviewRequired, RequestedReviewers: 2}},
		{"approved counts approvals", "APPROVED", 0, reviews("APPROVED", "APPROVED", "COMMENTED"), dashboard.ReviewState{Decision: dashboard.ReviewApproved, Approvals: 2}},
		{"changes requested", "CHANGES_REQUESTED", 1, reviews("CHANGES_REQUESTED", "APPROVED"), dashboard.ReviewState{Decision: dashboard.ReviewChangesRequested, Approvals: 1, RequestedReviewers: 1}},
		{"null decision, nothing happened", nil, 0, reviews(), dashboard.ReviewState{Decision: dashboard.ReviewNone}},
		{"null decision derives approval", nil, 0, reviews("APPROVED"), dashboard.ReviewState{Decision: dashboard.ReviewApproved, Approvals: 1}},
		{"null decision derives requested", nil, 1, reviews(), dashboard.ReviewState{Decision: dashboard.ReviewRequired, RequestedReviewers: 1}},
		{"null decision derives changes", nil, 0, reviews("CHANGES_REQUESTED"), dashboard.ReviewState{Decision: dashboard.ReviewChangesRequested}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			var seenQuery string
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Query string `json:"query"`
				}
				assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
				if !strings.Contains(body.Query, "compare(") {
					seenQuery = body.Query
				}
				writeJSON(t, w, map[string]any{
					"data": map[string]any{
						"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
						"viewer": map[string]any{
							"repositories": map[string]any{
								"pageInfo": map[string]any{"hasNextPage": false},
								"nodes": []map[string]any{
									{
										"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
										"owner": map[string]any{"login": "alrayyes"},
										"pullRequests": map[string]any{
											"nodes": []map[string]any{
												{
													"number": 12, "title": "Add NTP alarm", "url": "https://github.com/alrayyes/a/pull/12",
													"isDraft": false, "author": map[string]any{"login": "ryankes"},
													"mergeStateStatus": "CLEAN",
													"reviewDecision":   tc.decision,
													"reviewRequests":   map[string]any{"totalCount": tc.requests},
													"latestReviews":    tc.latest,
													"labels":           map[string]any{"nodes": []map[string]any{}},
													"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
													"commits": map[string]any{"nodes": []map[string]any{}},
												},
											},
										},
										"issues": map[string]any{"nodes": []map[string]any{}},
									},
								},
							},
						},
					},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			client := github.NewClient("test-token", "", srv.URL)
			result := client.Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			require.NotNil(t, result.PullRequests[0].Review)
			assert.Equal(t, tc.want, *result.PullRequests[0].Review)
			// Same single query, no extra per-PR calls (#683).
			assert.Contains(t, seenQuery, "reviewDecision")
			assert.Contains(t, seenQuery, "reviewRequests")
			assert.Contains(t, seenQuery, "latestReviews")
		})
	}
}

// TestFetch_ReviewFieldsAbsentMeansUnknown covers a response without any
// review fields (an older stub, a partial response): unknown, not "none".
func TestFetch_ReviewFieldsAbsentMeansUnknown(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{{
							"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
							"owner": map[string]any{"login": "alrayyes"},
							"pullRequests": map[string]any{"nodes": []map[string]any{{
								"number": 12, "title": "x", "url": "https://x", "isDraft": false,
								"author": map[string]any{"login": "u"}, "mergeStateStatus": "CLEAN",
								"labels":    map[string]any{"nodes": []map[string]any{}},
								"createdAt": "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
								"commits": map[string]any{"nodes": []map[string]any{}},
							}}},
							"issues": map[string]any{"nodes": []map[string]any{}},
						}},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Nil(t, result.PullRequests[0].Review)
}

// requiredChecksServer serves one PR (base branch main) with three check
// runs, plus whatever protection/rules handlers the caller adds.
func requiredChecksServer(t *testing.T, extra func(mux *http.ServeMux)) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"ref": "main"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "build", "status": "completed", "conclusion": "success"},
			{"name": "lint", "status": "completed", "conclusion": "failure"},
			{"name": "codecov", "status": "completed", "conclusion": "success"},
		}})
	})
	extra(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func requiredOf(checks []dashboard.Check) map[string]string {
	out := map[string]string{}
	for _, c := range checks {
		switch {
		case c.Required == nil:
			out[c.Name] = "unknown"
		case *c.Required:
			out[c.Name] = "required"
		default:
			out[c.Name] = "advisory"
		}
	}

	return out
}

func TestListChecks_BranchProtectionRequiredChecks_SplitRequiredFromAdvisory(t *testing.T) {
	t.Parallel()

	client := requiredChecksServer(t, func(mux *http.ServeMux) {
		mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(t, w, map[string]any{"strict": true, "contexts": []string{"build"}, "checks": []map[string]any{{"context": "build", "app_id": 15368}}})
		})
		mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(t, w, []map[string]any{})
		})
	})

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, map[string]string{"build": "required", "lint": "advisory", "codecov": "advisory"}, requiredOf(checks))
}

func TestListChecks_RulesetRequiredStatusChecks_CountAsRequired(t *testing.T) {
	t.Parallel()

	client := requiredChecksServer(t, func(mux *http.ServeMux) {
		mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusNotFound)
			writeJSON(t, w, map[string]string{"message": "Branch not protected"})
		})
		mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(t, w, []map[string]any{{
				"type":       "required_status_checks",
				"parameters": map[string]any{"strict_required_status_checks_policy": false, "required_status_checks": []map[string]any{{"context": "lint"}}},
			}})
		})
	})

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, map[string]string{"build": "advisory", "lint": "required", "codecov": "advisory"}, requiredOf(checks))
}

func TestListChecks_ProtectionUnreadable_RequiredStaysUnknownUnlessARuleSaysSo(t *testing.T) {
	t.Parallel()

	client := requiredChecksServer(t, func(mux *http.ServeMux) {
		mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusForbidden)
			writeJSON(t, w, map[string]string{"message": "Resource not accessible by personal access token"})
		})
		mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(t, w, []map[string]any{{
				"type":       "required_status_checks",
				"parameters": map[string]any{"required_status_checks": []map[string]any{{"context": "build"}}},
			}})
		})
	})

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	// build is known required from the ruleset; the others could still be
	// required by a protection rule this token can't read, so never guess.
	assert.Equal(t, map[string]string{"build": "required", "lint": "unknown", "codecov": "unknown"}, requiredOf(checks))
}

func TestListChecks_NoProtectionLookupSucceeds_RequiredIsAbsentFromJSON(t *testing.T) {
	t.Parallel()

	client := requiredChecksServer(t, func(*http.ServeMux) {})

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 3)
	body, err := json.Marshal(checks[0])
	require.NoError(t, err)
	assert.NotContains(t, string(body), "required")
}

// Real response shapes from GitHub's "Merge a pull request" docs. The
// merge endpoint answers 405 for a PR that can't be merged, 409 when the
// head moved after the request was built, and 403 for a token that isn't
// allowed to merge. The forge's own text has to survive to the caller,
// because the API layer classifies the refusal from it.
func TestMergePullRequest_RefusalsKeepTheForgesOwnMessage(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		status  int
		message string
		kind    dashboard.ForgeErrorKind
	}{
		{"405 not mergeable", http.StatusMethodNotAllowed, "Pull Request is not mergeable", dashboard.ForgeErrorConflict},
		{"409 head modified", http.StatusConflict, "Head branch was modified. Review and try the merge again.", dashboard.ForgeErrorConflict},
		{"403 no permission", http.StatusForbidden, "Resource not accessible by personal access token", dashboard.ForgeErrorUnauthorized},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"allow_merge_commit": true})
			})
			mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				writeJSON(t, w, map[string]any{"message": tc.message, "documentation_url": "https://docs.github.com/rest/pulls/pulls#merge-a-pull-request"})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

			require.Error(t, err)
			var clientErr *dashboard.ClientError
			require.ErrorAs(t, err, &clientErr)
			assert.Equal(t, tc.kind, clientErr.Kind)
			assert.Contains(t, err.Error(), tc.message)
		})
	}
}

func TestMergePullRequest_RateLimited_CarriesWhenTheBudgetResets(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"allow_merge_commit": true})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", "1893456000")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": "API rate limit exceeded for user ID 1."})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", "", srv.URL).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorRateLimited, clientErr.Kind)
	require.NotNil(t, clientErr.RateLimit)
	assert.Equal(t, int64(1893456000), clientErr.RateLimit.ResetsAt.Unix())
}

// "Get a pull request" fields the re-read uses: merged, state,
// draft and mergeable_state (clean, dirty, behind, blocked, unstable,
// draft, has_hooks, unknown).
func TestReadPullRequestState_MapsGetPullRequestFields(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		body map[string]any
		want dashboard.PullRequestState
	}{
		{"already merged", map[string]any{"state": "closed", "merged": true, "merged_at": "2026-10-01T10:00:00Z", "merged_by": map[string]any{"login": "octo"}, "mergeable_state": "unknown"}, dashboard.PullRequestState{Merged: true, Closed: true, MergedBy: "octo", MergedAt: new(time.Date(2026, 10, 1, 10, 0, 0, 0, time.UTC))}},
		{"merged, forge names nobody and no time", map[string]any{"state": "closed", "merged": true}, dashboard.PullRequestState{Merged: true, Closed: true}},
		{"closed unmerged", map[string]any{"state": "closed", "merged": false, "mergeable_state": "unknown"}, dashboard.PullRequestState{Closed: true}},
		{"conflicting", map[string]any{"state": "open", "merged": false, "mergeable": false, "mergeable_state": "dirty"}, dashboard.PullRequestState{Conflicting: true}},
		{"behind", map[string]any{"state": "open", "merged": false, "mergeable_state": "behind"}, dashboard.PullRequestState{Behind: true}},
		{"blocked", map[string]any{"state": "open", "merged": false, "mergeable_state": "blocked"}, dashboard.PullRequestState{Blocked: true}},
		{"unstable", map[string]any{"state": "open", "merged": false, "mergeable_state": "unstable"}, dashboard.PullRequestState{ChecksFailing: true}},
		{"draft", map[string]any{"state": "open", "merged": false, "draft": true, "mergeable_state": "draft"}, dashboard.PullRequestState{Draft: true}},
		{"clean", map[string]any{"state": "open", "merged": false, "mergeable": true, "mergeable_state": "clean"}, dashboard.PullRequestState{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodGet, r.Method)
				tc.body["number"] = 5
				writeJSON(t, w, tc.body)
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			got, err := github.NewClient("test-token", "", srv.URL).ReadPullRequestState(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestReadPullRequestState_ForgeFails_ReturnsClassifiedError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		writeJSON(t, w, map[string]any{"message": "Not Found"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	_, err := github.NewClient("test-token", "", srv.URL).ReadPullRequestState(t.Context(), "alrayyes", "a", 5)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}

// GraphQL refuses auto-merge with a 200 and an errors array, no status of
// its own, so the API layer reads the reason from the message. The texts
// below are the ones the dashboard has seen live (#621, #662) and GitHub's
// own wording for a repo that disallows auto-merge.
func TestEnableAutoMerge_RefusalKeepsGitHubsOwnMessage(t *testing.T) {
	t.Parallel()

	for _, message := range []string{
		"Pull request is in clean status",
		"Pull request is in unstable status",
		"Auto merge is not allowed for this repository",
	} {
		t.Run(message, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				body := readGraphQLRequest(t, r)
				if strings.Contains(body.Query, "enablePullRequestAutoMerge") {
					writeJSON(t, w, map[string]any{"data": nil, "errors": []map[string]any{{"type": "UNPROCESSABLE", "message": message}}})

					return
				}
				writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
					"mergeCommitAllowed": true, "pullRequest": map[string]any{"id": "PR_kwABC"},
				}}})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			err := github.NewClient("test-token", "", srv.URL).EnableAutoMerge(t.Context(), "alrayyes", "a", 5)

			require.Error(t, err)
			assert.Contains(t, dashboard.ForgeMessage(err), message)
		})
	}
}

// A pull request lists who was asked to review it (#695), from the same query
// that counts them, so there is no extra call. A team request has no login
// and is left out.
func TestFetch_MapsTheRequestedReviewerLogins(t *testing.T) {
	t.Parallel()

	node := pullRequestNode("CLEAN")
	pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
	pr["reviewRequests"] = map[string]any{
		"totalCount": 3,
		"nodes": []map[string]any{
			{"requestedReviewer": map[string]any{"login": "bob"}},
			{"requestedReviewer": map[string]any{}},
			{"requestedReviewer": map[string]any{"login": "amy"}},
		},
	}
	pr["latestReviews"] = map[string]any{"nodes": []map[string]any{}}

	var seenQuery string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; !strings.Contains(q, "compare(") {
			seenQuery = q
		}
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, []string{"bob", "amy"}, result.PullRequests[0].RequestedReviewerLogins)
	assert.Contains(t, seenQuery, "requestedReviewer")
}

// A pull request counts its review comments and how many review threads are
// still unresolved (#1335), from the same query, so there is no extra call.
func TestFetch_MapsReviewCommentsAndUnresolvedThreads(t *testing.T) {
	t.Parallel()

	node := pullRequestNode("CLEAN")
	pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
	pr["reviewThreads"] = map[string]any{
		"totalCount": 3,
		"nodes": []map[string]any{
			{"isResolved": true, "comments": map[string]any{"totalCount": 4}},
			{"isResolved": false, "comments": map[string]any{"totalCount": 2}},
			{"isResolved": false, "comments": map[string]any{"totalCount": 1}},
		},
	}

	var seenQuery string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; !strings.Contains(q, "compare(") {
			seenQuery = q
		}
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	got := result.PullRequests[0]
	assert.Equal(t, 7, got.ReviewComments)
	require.NotNil(t, got.UnresolvedThreads)
	assert.Equal(t, 2, *got.UnresolvedThreads)
	assert.Contains(t, seenQuery, "reviewThreads")
}

// The conversation comments are counted apart from the review comments, from
// the same query, so a client can show their sum (#1953).
func TestFetch_MapsConversationComments(t *testing.T) {
	t.Parallel()

	node := pullRequestNode("CLEAN")
	pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
	pr["comments"] = map[string]any{"totalCount": 2}

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, 2, result.PullRequests[0].ConversationComments)
	assert.Equal(t, 0, result.PullRequests[0].ReviewComments)
}

// lastCommentAt is the creation time of the newest comment, conversation or
// review, read from the same query (#4539).
func TestFetch_MapsLastCommentAtFromTheNewestComment(t *testing.T) {
	t.Parallel()

	newest := func(at string) map[string]any {
		return map[string]any{"nodes": []map[string]any{{"createdAt": at}}}
	}
	thread := func(at string) map[string]any {
		return map[string]any{
			"isResolved": false,
			"comments":   map[string]any{"totalCount": 1},
			"newest":     newest(at),
		}
	}
	cases := []struct {
		name         string
		conversation any
		threads      []map[string]any
		want         string
	}{
		{
			"a review comment is newest", newest("2026-11-20T10:00:00Z"),
			[]map[string]any{thread("2026-11-21T09:00:00Z"), thread("2026-11-22T08:30:00Z")},
			"2026-11-22T08:30:00Z",
		},
		{
			"a conversation comment is newest", newest("2026-11-23T01:00:00Z"),
			[]map[string]any{thread("2026-11-21T09:00:00Z")},
			"2026-11-23T01:00:00Z",
		},
		{
			"only review comments", nil,
			[]map[string]any{thread("2026-11-21T09:00:00Z")},
			"2026-11-21T09:00:00Z",
		},
		{"no comments", map[string]any{"nodes": []map[string]any{}}, nil, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			node := pullRequestNode("CLEAN")
			pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
			if tc.conversation != nil {
				pr["newestConversation"] = tc.conversation
			}
			pr["reviewThreads"] = map[string]any{"nodes": tc.threads}

			var seenQuery string
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				if q := readGraphQLRequest(t, r).Query; !strings.Contains(q, "compare(") {
					seenQuery = q
				}
				writeJSON(t, w, reposQueryFixture(node))
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			got := result.PullRequests[0].LastCommentAt
			if tc.want == "" {
				assert.Nil(t, got)
			} else {
				require.NotNil(t, got)
				assert.Equal(t, tc.want, got.UTC().Format(time.RFC3339))
			}
			assert.Contains(t, seenQuery, "newestConversation: comments(last: 1)")
		})
	}
}

// No review threads is zero comments and zero open threads, never null: GitHub
// does report resolved state, so "none" is an answer.
func TestFetch_NoReviewThreadsIsZeroNotUnknown(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, reposQueryFixture(pullRequestNode("CLEAN")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, 0, result.PullRequests[0].ReviewComments)
	require.NotNil(t, result.PullRequests[0].UnresolvedThreads)
	assert.Equal(t, 0, *result.PullRequests[0].UnresolvedThreads)
}

// A pull request carries its base and head branch names and whether it comes
// from a fork (#860), the raw facts a stack is worked out from.
func TestFetch_MapsTheBranchesAndForkFlag(t *testing.T) {
	t.Parallel()

	node := pullRequestNode("CLEAN")
	pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
	pr["baseRefName"] = "feat/parent"
	pr["headRefName"] = "feat/child"
	pr["isCrossRepository"] = true
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	got := result.PullRequests[0]
	assert.Equal(t, "feat/parent", got.BaseBranch)
	assert.Equal(t, "feat/child", got.HeadBranch)
	assert.True(t, got.CrossRepository)
}

// A pull request carries its head commit SHA (#759), so a bot's rebase can be
// seen as the head moving even when the pull request is still behind.
func TestFetch_MapsTheHeadCommitSHA(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, reposQueryFixture(pullRequestNode("CLEAN")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, "deadbeef", result.PullRequests[0].HeadSHA)
}

// hooksServer plays GitHub for three repos (a, b, c) whose hook lists answer
// with the status and message given per repo, counting each call. Used by the
// webhook-check denial tests (#894).
type hooksServer struct {
	mu    sync.Mutex
	calls map[string]int
}

func (h *hooksServer) start(t *testing.T, answers map[string][2]string) *httptest.Server {
	t.Helper()

	h.calls = map[string]int{}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		nodes := []map[string]any{}
		for _, name := range []string{"a", "b", "c"} {
			node := repoNodeWithOwnerName()
			node["name"] = name
			nodes = append(nodes, node)
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false}, "nodes": nodes,
			}},
		}})
	})
	for _, name := range []string{"a", "b", "c"} {
		answer := answers[name]
		mux.HandleFunc("/repos/alrayyes/"+name+"/hooks", func(w http.ResponseWriter, _ *http.Request) {
			h.mu.Lock()
			h.calls[name]++
			h.mu.Unlock()
			if answer[0] != "" {
				w.WriteHeader(http.StatusForbidden)
				writeJSON(t, w, map[string]any{"message": answer[1]})

				return
			}
			writeJSON(t, w, []map[string]any{})
		})
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func (h *hooksServer) total() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, c := range h.calls {
		n += c
	}

	return n
}

// A GitHub App without permission to read hooks is refused on every repo with
// the same answer, so it is learned once and not asked again for a while
// (#894). Production made about 50 of these calls per refresh, each also
// writing a request-log row, and the refresh took 25 to 37 seconds.
func TestFetch_WebhookChecks_DenialIsRemembered(t *testing.T) {
	t.Parallel()

	denied := [2]string{"403", "Resource not accessible by integration"}
	newClient := func(srv *httptest.Server) *github.Client {
		c := github.NewClient("test-token", "", srv.URL)
		c.SetWebhookPath("/api/webhooks/github/tok123")

		return c
	}

	t.Run("an app that can't read hooks costs no further calls", func(t *testing.T) {
		t.Parallel()
		h := &hooksServer{}
		client := newClient(h.start(t, map[string][2]string{"a": denied, "b": denied, "c": denied}))

		client.Fetch(t.Context())
		afterFirst := h.total()
		client.Fetch(t.Context())
		client.Fetch(t.Context())

		assert.Equal(t, afterFirst, h.total(), "the second and third refresh make none of those calls")
		assert.LessOrEqual(t, afterFirst, 3)
	})

	t.Run("a repo the token can't administer is remembered by itself", func(t *testing.T) {
		t.Parallel()
		h := &hooksServer{}
		client := newClient(h.start(t, map[string][2]string{"b": {"403", "Must have admin rights to Repository."}}))

		client.Fetch(t.Context())
		client.Fetch(t.Context())

		assert.Equal(t, 1, h.calls["b"], "asked once")
		assert.Equal(t, 2, h.calls["a"], "the others are still checked every refresh")
		assert.Equal(t, 2, h.calls["c"])
	})

	t.Run("the denial expires, so a granted permission is noticed", func(t *testing.T) {
		t.Parallel()
		h := &hooksServer{}
		client := newClient(h.start(t, map[string][2]string{"a": denied, "b": denied, "c": denied}))
		client.SetWebhookDenialTTL(20 * time.Millisecond)

		client.Fetch(t.Context())
		afterFirst := h.total()
		time.Sleep(60 * time.Millisecond)
		client.Fetch(t.Context())

		assert.Greater(t, h.total(), afterFirst)
	})
}

// failedCheckServer plays GitHub for one pull request with one failed
// Actions job (#697): the check run, the job with its steps, and the job's
// log behind a redirect to a blob that serves byte ranges, as the real one
// does. calls counts hits per path.
type failedCheckServer struct {
	jobStatus int
	log       string
	calls     map[string]int
	mu        sync.Mutex
}

func (f *failedCheckServer) handler(t *testing.T) *http.ServeMux {
	t.Helper()

	count := func(path string) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.calls[path]++
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"id": 76, "name": "lint", "status": "completed", "conclusion": "success", "html_url": "https://github.com/alrayyes/a/runs/76", "started_at": "2026-10-03T10:00:00Z", "completed_at": "2026-10-03T10:00:20Z"},
			{"id": 77, "name": "test", "status": "completed", "conclusion": "failure", "html_url": "https://github.com/alrayyes/a/runs/77", "started_at": "2026-10-03T10:00:00Z", "completed_at": "2026-10-03T10:01:30Z"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/jobs/77", func(w http.ResponseWriter, _ *http.Request) {
		count("job")
		if f.jobStatus != 0 {
			w.WriteHeader(f.jobStatus)
			writeJSON(t, w, map[string]any{"message": "Not Found"})

			return
		}
		writeJSON(t, w, map[string]any{"id": 77, "steps": []map[string]any{
			{"number": 1, "name": "Set up job", "conclusion": "success"},
			{"number": 2, "name": "run tests", "conclusion": "failure"},
			{"number": 3, "name": "Post checkout", "conclusion": "skipped"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/jobs/77/logs", func(w http.ResponseWriter, r *http.Request) {
		count("logs")
		http.Redirect(w, r, "/blob/job-77.log", http.StatusFound)
	})
	mux.HandleFunc("/blob/job-77.log", func(w http.ResponseWriter, r *http.Request) {
		count("blob")
		body := f.log
		var n int
		if _, err := fmt.Sscanf(r.Header.Get("Range"), "bytes=-%d", &n); err == nil && n < len(body) {
			w.WriteHeader(http.StatusPartialContent)
			body = body[len(body)-n:]
		}
		_, _ = io.WriteString(w, body)
	})

	return mux
}

func checkNamed(t *testing.T, checks []dashboard.Check, name string) dashboard.Check {
	t.Helper()
	for _, c := range checks {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("no check named %q", name)

	return dashboard.Check{}
}

func TestListChecks_FailureDetail(t *testing.T) {
	t.Parallel()

	var log strings.Builder
	for i := range 400 {
		fmt.Fprintf(&log, "2026-10-03T10:01:%02d.123456789Z noise line %d\n", i%60, i)
	}
	log.WriteString("2026-10-03T10:01:29.000000000Z \x1b[31mFAIL\x1b[0m TestSomething (0.01s)\n")
	log.WriteString("2026-10-03T10:01:29.100000000Z     expected: 2\n")
	log.WriteString("2026-10-03T10:01:29.200000000Z     actual  : 3 <b>not html</b>\n")
	log.WriteString("2026-10-03T10:01:29.300000000Z ##[error]Process completed with exit code 1.\n")

	setup := func(t *testing.T, f *failedCheckServer) []dashboard.Check {
		t.Helper()
		f.calls = map[string]int{}
		srv := httptest.NewServer(f.handler(t))
		t.Cleanup(srv.Close)

		checks, err := github.NewClient("test-token", "", srv.URL).ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)

		return checks
	}

	t.Run("a completed check carries its start and end as facts", func(t *testing.T) {
		t.Parallel()
		checks := setup(t, &failedCheckServer{log: log.String()})

		lint := checkNamed(t, checks, "lint")
		require.NotNil(t, lint.StartedAt)
		require.NotNil(t, lint.CompletedAt)
		assert.Equal(t, time.Date(2026, 10, 3, 10, 0, 0, 0, time.UTC), *lint.StartedAt)
		assert.Equal(t, time.Date(2026, 10, 3, 10, 0, 20, 0, time.UTC), *lint.CompletedAt)
		test := checkNamed(t, checks, "test")
		assert.Equal(t, time.Date(2026, 10, 3, 10, 1, 30, 0, time.UTC), *test.CompletedAt)
	})

	t.Run("a failed check names the step that failed", func(t *testing.T) {
		t.Parallel()
		checks := setup(t, &failedCheckServer{log: log.String()})

		assert.Equal(t, "run tests", checkNamed(t, checks, "test").FailedStep)
	})

	t.Run("the excerpt is the tail of the log as plain text", func(t *testing.T) {
		t.Parallel()
		checks := setup(t, &failedCheckServer{log: log.String()})

		excerpt := checkNamed(t, checks, "test").Excerpt

		assert.Contains(t, excerpt, "FAIL TestSomething (0.01s)", "ANSI colour codes are stripped")
		assert.Contains(t, excerpt, "##[error]Process completed with exit code 1.")
		assert.Contains(t, excerpt, "actual  : 3 <b>not html</b>", "kept as text, never interpreted")
		assert.NotContains(t, excerpt, "2026-10-03T", "the per-line timestamps are stripped")
		assert.NotContains(t, excerpt, "\x1b")
		assert.NotContains(t, excerpt, "noise line 0\n", "only the end of the log")
		assert.LessOrEqual(t, len(excerpt), 2000)
	})

	t.Run("an error behind a long cleanup is still read", func(t *testing.T) {
		t.Parallel()
		cleanup := "2026-10-03T10:01:30.000000000Z Post job cleanup.\n" +
			strings.Repeat("2026-10-03T10:01:31.000000000Z removing\n", 1200)
		checks := setup(t, &failedCheckServer{log: log.String() + cleanup})

		assert.True(t, strings.HasSuffix(checkNamed(t, checks, "test").Excerpt, "##[error]Process completed with exit code 1."))
	})

	t.Run("a passing check costs no extra calls and has no detail", func(t *testing.T) {
		t.Parallel()
		f := &failedCheckServer{log: log.String()}
		checks := setup(t, f)

		lint := checkNamed(t, checks, "lint")

		assert.Empty(t, lint.FailedStep)
		assert.Empty(t, lint.Excerpt)
		assert.Equal(t, 1, f.calls["job"], "only the failed check's job is read")
	})

	t.Run("a job GitHub won't show leaves the check as it was, nothing invented", func(t *testing.T) {
		t.Parallel()
		checks := setup(t, &failedCheckServer{log: log.String(), jobStatus: http.StatusNotFound})

		failed := checkNamed(t, checks, "test")

		assert.Empty(t, failed.FailedStep)
		assert.Empty(t, failed.Excerpt)
		assert.Equal(t, "https://github.com/alrayyes/a/runs/77", failed.URL, "the link to the run remains")
		assert.Equal(t, dashboard.CheckFailure, failed.State)
	})
}

func TestReadPullRequestState_ChangesWorkflowFiles(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		files  []map[string]any
		status int
		want   bool
	}{
		"touches a workflow":  {files: []map[string]any{{"filename": "README.md"}, {"filename": ".github/workflows/ci.yml"}}, status: http.StatusOK, want: true},
		"touches no workflow": {files: []map[string]any{{"filename": "README.md"}}, status: http.StatusOK, want: false},
		"file list failed":    {status: http.StatusInternalServerError, want: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"number": 5, "state": "open", "mergeable_state": "behind"})
			})
			mux.HandleFunc("/repos/alrayyes/a/pulls/5/files", func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				writeJSON(t, w, tc.files)
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			got, err := github.NewClient("test-token", "", srv.URL).ReadPullRequestState(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			assert.Equal(t, tc.want, got.ChangesWorkflows)
			assert.True(t, got.Behind)
		})
	}
}

// DisableAutoMerge looks the pull request's node ID up, then sends the
// disablePullRequestAutoMerge mutation with it (#1293).
func TestDisableAutoMerge_SendsTheMutationWithTheNodeID(t *testing.T) {
	t.Parallel()

	var mutationVars map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "disablePullRequestAutoMerge") {
			mutationVars = body.Variables
			writeJSON(t, w, map[string]any{"data": map[string]any{"disablePullRequestAutoMerge": map[string]any{"clientMutationId": nil}}})

			return
		}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{"pullRequest": map[string]any{"id": "PR_kwABC"}},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	err := client.DisableAutoMerge(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.NotNil(t, mutationVars)
	assert.Equal(t, "PR_kwABC", mutationVars["id"])
}

func TestDisableAutoMerge_GraphQLError_IsReturned(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"errors": []map[string]any{{"message": "Resource not accessible by integration"}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	require.Error(t, client.DisableAutoMerge(t.Context(), "alrayyes", "a", 5))
}

// The same, from the description in the GraphQL list (#1349).
func TestFetch_ReadsWhetherRenovatesRebaseBoxIsTicked(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		body string
		want bool
	}{
		"ticked":   {"- [x] <!-- rebase-check -->If you want to rebase/retry this PR, check this box", true},
		"unticked": {"- [ ] <!-- rebase-check -->If you want to rebase/retry this PR, check this box", false},
		"no box":   {"A person's description", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			node := pullRequestNode("CLEAN")
			prs := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)
			prs[0]["body"] = tc.body
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, reposQueryFixture(node))
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].RenovateRebaseRequested)
		})
	}
}

// The query asks for the description, since that is where the box is.
func TestFetch_TheQueryAsksForThePullRequestBody(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "pullRequests(states: OPEN") {
			query = q
		}
		writeJSON(t, w, reposQueryFixture(pullRequestNode("CLEAN")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	assert.Regexp(t, `(?m)^\s+body\s*$`, query)
}

// The box is read on every path that lists pull requests, not only the full
// fetch (#1349): a webhook's single-repo refresh would otherwise turn the
// blocked button back into a live one.
func TestFetchRepo_ReadsWhetherRenovatesRebaseBoxIsTicked(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "pullRequests(") {
			query = q
		}
		node := pullRequestNode("CLEAN")["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
		node["body"] = "- [x] <!-- rebase-check -->If you want to rebase/retry this PR, check this box"
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"pullRequests": map[string]any{"nodes": []map[string]any{node}},
					"issues":       map[string]any{"nodes": []map[string]any{}},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	prs, _, err := github.NewClient("test-token", "", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.True(t, prs[0].RenovateRebaseRequested)
	assert.Regexp(t, `(?m)^\s+body\s*$`, query, "the single-repo query has to ask for the description")
}

// The unauthenticated REST list reads the description's box too (#1349).
func TestFetch_NoToken_ReadsWhetherRenovatesRebaseBoxIsTicked(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{
				"number": 12, "title": "Update dependency foo", "html_url": "https://github.com/alrayyes/a/pull/12",
				"user":       map[string]string{"login": "renovate[bot]"},
				"body":       "- [x] <!-- rebase-check -->If you want to rebase/retry this PR, check this box",
				"created_at": "2026-09-01T00:00:00Z", "updated_at": "2026-09-02T00:00:00Z",
				"head": map[string]string{"sha": "cafef00d"},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]string{}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.True(t, result.PullRequests[0].RenovateRebaseRequested)
}

func TestUpgradeWebhook_HookLacksAnEvent_PatchesOnceAndNeverPosts(t *testing.T) {
	t.Parallel()

	var patches, lists int
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		lists++
		writeJSON(t, w, []map[string]any{
			{"id": 7, "events": []string{"pull_request", "issues", "status", "check_run"}, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}, "active": true},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		patches++
		writeJSON(t, w, map[string]any{"id": 7})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	assert.Equal(t, 1, lists)
	assert.Equal(t, 1, patches)
}

func TestUpgradeWebhook_HookPredatesReviewThreadEvents_PatchesIt(t *testing.T) {
	t.Parallel()

	var patchBody map[string]any
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"id": 7, "events": []string{"pull_request", "issues", "issue_comment", "pull_request_review", "pull_request_review_comment", "status", "check_run"}, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}, "active": true},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&patchBody))
		writeJSON(t, w, map[string]any{"id": 7})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	assert.Contains(t, patchBody["events"], "pull_request_review_thread")
}

func TestUpgradeWebhook_HookAlreadyHasEveryEvent_WritesNothing(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		writeJSON(t, w, []map[string]any{
			{"id": 7, "events": []string{"check_run", "status", "pull_request_review_thread", "pull_request_review_comment", "pull_request_review", "issue_comment", "issues", "pull_request", "push", "release", "repository", "dependabot_alert", "secret_scanning_alert", "branch_protection_rule", "repository_ruleset", "workflow_run", "milestone", "star", "fork", "sub_issues"}, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}, "active": true},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks/7", func(_ http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected write: %s", r.Method)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	assert.False(t, updated)
}

func TestUpgradeWebhook_NoHookOfOurs_DoesNotCreateOne(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("unexpected write: %s", r.Method)
		}
		writeJSON(t, w, []map[string]any{
			{"id": 3, "events": []string{"push"}, "config": map[string]any{"url": "https://elsewhere.example/hook"}, "active": true},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	assert.False(t, updated)
}

func TestUpgradeWebhook_RateLimited_ClassifiesAsDashboardClientError(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": "API rate limit exceeded"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	_, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorRateLimited, clientErr.Kind)
}

// Workflow runs held for approval finished as action_required and created no
// check runs, so the check-runs list alone leaves them out (#1933).
func TestListChecks_ListsWorkflowRunsHeldForApprovalNextToTheCheckRuns(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "check", "status": "completed", "conclusion": "success", "html_url": "https://github.com/alrayyes/a/runs/1"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "cafef00d", r.URL.Query().Get("head_sha"))
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{
			{"name": "ci", "status": "completed", "conclusion": "action_required", "html_url": "https://github.com/alrayyes/a/actions/runs/9"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 2)
	assert.Equal(t, dashboard.CheckSuccess, checks[0].State)
	assert.Equal(t, dashboard.Check{Name: "ci", State: dashboard.CheckAwaitingApproval, URL: "https://github.com/alrayyes/a/actions/runs/9", Workflow: "ci"}, checks[1])
}

// Most commits hold nothing, so asking Actions on every panel open would be one
// wasted request each. The answer is remembered per head commit, as the pill's is.
func TestListChecks_RemembersThatNothingIsHeldForTheHeadCommit(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "check", "status": "completed", "conclusion": "success"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		lookups.Add(1)
		writeJSON(t, w, map[string]any{"total_count": 0, "workflow_runs": []map[string]any{}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	for range 3 {
		_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)
	}

	assert.Equal(t, int32(1), lookups.Load(), "one Actions request for three panel opens")
}

// A transient error on the Actions lookup must not be remembered as "nothing is
// held": the next panel open asks again and lists the held run (#1966).
func TestListChecks_ATransientHeldLookupErrorIsNotRememberedAsNothingHeld(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "check", "status": "completed", "conclusion": "success"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		if lookups.Add(1) == 1 {
			http.Error(w, `{"message":"Server Error"}`, http.StatusInternalServerError)

			return
		}
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{
			{"conclusion": "action_required", "name": "ci", "workflow_id": 7, "html_url": "https://github.com/alrayyes/a/actions/runs/1"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	first, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)
	require.Len(t, first, 1, "the failed lookup lists no held run")

	second, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)
	require.Len(t, second, 2, "the next open asks again, and the held run is listed")
	assert.Equal(t, dashboard.CheckAwaitingApproval, second[1].State)
}

// A held workflow is named after the workflow, which branch protection never
// lists, so it must not be filed as advisory when it is what blocks the merge.
func TestListChecks_HeldWorkflowIsNotMarkedAdvisory(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"ref": "main"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "test", "status": "completed", "conclusion": "success"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"contexts": []string{"test"}, "checks": []map[string]any{{"context": "test"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{
			{"conclusion": "action_required", "name": "ci", "html_url": "https://github.com/alrayyes/a/actions/runs/9"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 2)
	require.NotNil(t, checks[0].Required)
	assert.True(t, *checks[0].Required)
	assert.Equal(t, dashboard.CheckAwaitingApproval, checks[1].State)
	assert.Nil(t, checks[1].Required, "a held workflow is not advisory; whether it is required stays unknown")
}

// A required check that never reported is what a held workflow is holding
// back, so the held row says it blocks the merge (#1946). When every required
// check reported, nothing is waiting on the held run and it stays unknown.
func TestListChecks_HeldWorkflowIsRequiredWhenARequiredCheckNeverReported(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"ref": "main"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "lint", "status": "completed", "conclusion": "success"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"contexts": []string{"lint", "test"}, "checks": []map[string]any{{"context": "lint"}, {"context": "test"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{
			{"conclusion": "action_required", "name": "ci", "html_url": "https://github.com/alrayyes/a/actions/runs/9"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	checks, err := github.NewClient("test-token", "", srv.URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 3) // lint, the held workflow, and the required "test" that never reported
	assert.Equal(t, dashboard.CheckAwaitingApproval, checks[1].State)
	require.NotNil(t, checks[1].Required)
	assert.True(t, *checks[1].Required)
}

// A first-time contributor's pull request has nothing but held workflows: no
// check run reported at all. A required check that never reported is still why
// the held row blocks the merge (#1946).
func TestListChecks_HeldWorkflowIsRequiredWhenNothingElseReported(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"ref": "main"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"contexts": []string{"test"}, "checks": []map[string]any{{"context": "test"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{
			{"conclusion": "action_required", "name": "ci", "html_url": "https://github.com/alrayyes/a/actions/runs/9"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	checks, err := github.NewClient("test-token", "", srv.URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 2) // the held workflow, and the required check it stands in for
	assert.Equal(t, dashboard.CheckAwaitingApproval, checks[0].State)
	require.NotNil(t, checks[0].Required)
	assert.True(t, *checks[0].Required)
}

// Several held runs of one workflow on a head commit (after a rerun, or the
// pull_request and pull_request_target triggers) are shown once: the newest
// (#1946).
func TestListChecks_HeldRunsOfOneWorkflowAreListedOnce(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 3, "workflow_runs": []map[string]any{
			{"conclusion": "action_required", "id": 12, "workflow_id": 7, "name": "ci", "html_url": "https://github.com/alrayyes/a/actions/runs/12"},
			{"conclusion": "action_required", "id": 11, "workflow_id": 7, "name": "ci", "html_url": "https://github.com/alrayyes/a/actions/runs/11"},
			{"conclusion": "action_required", "id": 10, "workflow_id": 8, "name": "docs", "html_url": "https://github.com/alrayyes/a/actions/runs/10"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	checks, err := github.NewClient("test-token", "", srv.URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 2)
	assert.Equal(t, "ci", checks[0].Name)
	assert.Equal(t, "https://github.com/alrayyes/a/actions/runs/12", checks[0].URL)
	assert.Equal(t, "docs", checks[1].Name)
}

// A token that can't read Actions must not hide the check runs.
func TestListChecks_HeldRunLookupFailureKeepsTheCheckRuns(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "check", "status": "completed", "conclusion": "success"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": "Resource not accessible by integration"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 1)
	assert.Equal(t, dashboard.CheckSuccess, checks[0].State)
}

// A pull request lists the issues GitHub says it will close (closing
// references), from the same query, so there is no extra call. Another repo's
// issue keeps that repo's name.
func TestFetch_MapsTheClosingIssueReferences(t *testing.T) {
	t.Parallel()

	node := pullRequestNode("CLEAN")
	pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
	pr["closingIssuesReferences"] = map[string]any{"nodes": []map[string]any{
		{"number": 12, "url": "https://github.com/alrayyes/a/issues/12", "state": "OPEN", "repository": map[string]any{"nameWithOwner": "alrayyes/a"}},
		{"number": 3, "url": "https://github.com/alrayyes/other/issues/3", "state": "CLOSED", "repository": map[string]any{"nameWithOwner": "alrayyes/other"}},
	}}

	var seenQuery string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; !strings.Contains(q, "compare(") {
			seenQuery = q
		}
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, []dashboard.IssueRef{
		{Repo: "alrayyes/a", Number: 12, URL: "https://github.com/alrayyes/a/issues/12", State: dashboard.IssueStateOpen},
		{Repo: "alrayyes/other", Number: 3, URL: "https://github.com/alrayyes/other/issues/3", State: dashboard.IssueStateClosed},
	}, result.PullRequests[0].ClosesIssues)
	assert.Contains(t, seenQuery, "closingIssuesReferences")
}

func TestFetch_ClosingIssuesAreAnEmptyListWhenThePullRequestClosesNothing(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, reposQueryFixture(pullRequestNode("CLEAN")))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, []dashboard.IssueRef{}, result.PullRequests[0].ClosesIssues, "never null")
}

// #2024: a newest commit whose runs are held for approval has no check runs,
// but it is the commit the row reports, so the panel lists the held workflows
// and does not fall back to an older commit's checks.
func TestListDefaultBranchChecks_NewestCommitHeldForApproval_ListsTheHeldWorkflows(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}, {"sha": "deadbeef"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "cafef00d", r.URL.Query().Get("head_sha"))
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{
			{"conclusion": "action_required", "id": 1, "name": "ci", "workflow_id": 7, "html_url": "https://github.com/alrayyes/a/actions/runs/1"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/deadbeef/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"name": "build", "status": "completed", "conclusion": "success", "html_url": "https://github.com/alrayyes/a/runs/9"},
		}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	checks, err := github.NewClient("test-token", "", srv.URL).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.Check{
		{Name: "ci", State: dashboard.CheckAwaitingApproval, URL: "https://github.com/alrayyes/a/actions/runs/1", Workflow: "ci", WorkflowID: 7},
	}, checks)
}

// branchDeletionServer answers the three reads and the delete that
// DeletePullRequestBranch makes, and records the paths it was asked to delete.
type branchDeletionServer struct {
	pr        map[string]any
	branch    map[string]any
	branchErr int
	deleteErr int
	deleted   []string
	branches  []string
	// recorder, when set, receives the client's request log.
	recorder requestlog.Recorder
	// headUsers and baseUsers are the open pull requests answered to a list
	// filtered by head or by base; listErr fails the list.
	headUsers []map[string]any
	baseUsers []map[string]any
	listErr   int
	// heads and bases are the head and base filters the list was asked for.
	heads []string
	bases []string
	// uris are the request URIs of the branch lookup and the delete, still escaped.
	uris []string
}

func pullRequestFrom(headRepo, head string) map[string]any {
	pr := map[string]any{
		"base": map[string]any{"ref": "main", "repo": map[string]any{"full_name": "alrayyes/a", "default_branch": "main"}},
		"head": map[string]any{"ref": head, "repo": map[string]any{"full_name": headRepo}},
	}
	if headRepo == "" {
		pr["head"] = map[string]any{"ref": head, "repo": nil}
	}

	return pr
}

// listPulls answers the open pull request list: the head users to a list
// filtered by head, the base users to one filtered by base. It records the
// filters it was given.
func (b *branchDeletionServer) listPulls(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "open", r.URL.Query().Get("state"))
		if b.listErr != 0 {
			w.WriteHeader(b.listErr)

			return
		}
		users := []map[string]any{}
		if head := r.URL.Query().Get("head"); head != "" {
			b.heads = append(b.heads, head)
			users = append(users, b.headUsers...)
		}
		if base := r.URL.Query().Get("base"); base != "" {
			b.bases = append(b.bases, base)
			users = append(users, b.baseUsers...)
		}
		writeJSON(t, w, users)
	}
}

func (b *branchDeletionServer) start(t *testing.T) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		if b.pr == nil {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		writeJSON(t, w, b.pr)
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", b.listPulls(t))
	mux.HandleFunc("/repos/alrayyes/a/branches/", func(w http.ResponseWriter, r *http.Request) {
		b.branches = append(b.branches, r.URL.Path)
		b.uris = append(b.uris, r.RequestURI)
		if b.branchErr != 0 {
			w.WriteHeader(b.branchErr)

			return
		}
		writeJSON(t, w, b.branch)
	})
	mux.HandleFunc("/repos/alrayyes/a/git/refs/", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodDelete, r.Method)
		b.deleted = append(b.deleted, r.URL.Path)
		b.uris = append(b.uris, r.RequestURI)
		if b.deleteErr != 0 {
			w.WriteHeader(b.deleteErr)

			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	if b.recorder != nil {
		return github.NewClient("test-token", "", srv.URL, b.recorder)
	}

	return github.NewClient("test-token", "", srv.URL)
}

func TestDeletePullRequestBranch_DeletesTheHeadBranchOfASameRepoPullRequest(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branch: map[string]any{"name": "feat/x", "protected": false}}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}, got)
	assert.Equal(t, []string{"/repos/alrayyes/a/git/refs/heads/feat/x"}, srv.deleted)
}

func TestDeletePullRequestBranch_LeavesAForkBranchAlone(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("someone/a", "feat/x")}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipFork}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_ADeletedForkIsStillAFork(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("", "feat/x")}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipFork}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_LeavesTheDefaultBranchAlone(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "main")}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipDefaultBranch}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_LeavesAProtectedBranchAlone(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "release/1"), branch: map[string]any{"name": "release/1", "protected": true}}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipProtected}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_ABranchTheForgeAlreadyRemovedCountsAsDeleted(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branchErr: http.StatusNotFound}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_ARefGoneBetweenTheLookupAndTheDeleteCountsAsDeleted(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branch: map[string]any{"name": "feat/x"}, deleteErr: http.StatusUnprocessableEntity}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}, got)
}

func TestDeletePullRequestBranch_AnErrorFromTheForgeIsAFailureNotAnError(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branch: map[string]any{"name": "feat/x"}, deleteErr: http.StatusForbidden}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}, got)
}

func TestDeletePullRequestBranch_APullRequestThatCannotBeReadIsAFailure(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_KeepsABranchAnotherOpenPullRequestIsFrom(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), headUsers: []map[string]any{{"number": 6}}}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipInUse}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_KeepsABranchAnotherOpenPullRequestTargets(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), baseUsers: []map[string]any{{"number": 7}}}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipInUse}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_AsksForOpenPullRequestsFromTheBranchInThisRepoOnly(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branch: map[string]any{"name": "feat/x"}}
	client := srv.start(t)

	client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, []string{"alrayyes:feat/x"}, srv.heads, "the owner prefix keeps a fork's branch of the same name out")
}

func TestDeletePullRequestBranch_AsksForOpenPullRequestsThatTargetTheBranch(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branch: map[string]any{"name": "feat/x"}}
	client := srv.start(t)

	client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, []string{"feat/x"}, srv.bases)
}

func TestDeletePullRequestBranch_ABranchItCannotCheckIsLeftAlone(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branch: map[string]any{"name": "feat/x"}, listErr: http.StatusInternalServerError}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}, got)
	assert.Empty(t, srv.deleted)
}

func TestDeletePullRequestBranch_EscapesTheBranchNameInThePaths(t *testing.T) {
	t.Parallel()

	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/a#b?c%d e"), branch: map[string]any{"name": "feat/a#b?c%d e"}}
	client := srv.start(t)

	client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, []string{
		"/repos/alrayyes/a/branches/feat%2Fa%23b%3Fc%25d%20e",
		"/repos/alrayyes/a/git/refs/heads/feat/a%23b%3Fc%25d%20e",
	}, srv.uris)
}

func TestListChecks_UnfinishedCheckHasNoEnd(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			{"id": 1, "name": "running", "status": "in_progress", "html_url": "https://github.com/alrayyes/a/runs/1", "started_at": "2026-10-03T10:00:00Z", "completed_at": nil},
			{"id": 2, "name": "queued", "status": "queued", "html_url": "https://github.com/alrayyes/a/runs/2", "started_at": nil, "completed_at": nil},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	checks, err := github.NewClient("test-token", "", srv.URL).ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	t.Run("a running check has a start and no end", func(t *testing.T) {
		t.Parallel()
		running := checkNamed(t, checks, "running")

		assert.NotNil(t, running.StartedAt)
		assert.Nil(t, running.CompletedAt)
	})

	t.Run("a queued check has neither", func(t *testing.T) {
		t.Parallel()
		queued := checkNamed(t, checks, "queued")

		assert.Nil(t, queued.StartedAt)
		assert.Nil(t, queued.CompletedAt)
	})
}

func TestUpgradeWebhook_HookSwitchedOff_PatchesItActive(t *testing.T) {
	t.Parallel()

	var patches int
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		writeJSON(t, w, []map[string]any{
			{"id": 7, "events": []string{"check_run", "status", "pull_request_review_thread", "pull_request_review_comment", "pull_request_review", "issue_comment", "issues", "pull_request", "push", "release", "repository", "dependabot_alert", "secret_scanning_alert", "branch_protection_rule", "repository_ruleset", "workflow_run", "milestone", "star", "fork", "sub_issues"}, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}, "active": false},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		patches++
		writeJSON(t, w, map[string]any{"id": 7})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)

	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	assert.Equal(t, 1, patches)
}

// A refused branch read has to reach the request log with its status and rate
// limit headers, like every other forge call.
func TestDeletePullRequestBranch_ARefusedBranchReadIsRecordedWithItsStatus(t *testing.T) {
	t.Parallel()

	rec := &fakeRecorder{}
	srv := &branchDeletionServer{pr: pullRequestFrom("alrayyes/a", "feat/x"), branchErr: http.StatusForbidden, recorder: rec}
	client := srv.start(t)

	got := client.DeletePullRequestBranch(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}, got)
	var read []requestlog.Entry
	for _, e := range rec.all() {
		if e.Endpoint == "/repos/alrayyes/a/branches/feat/x" {
			read = append(read, e)
		}
	}
	require.Len(t, read, 1)
	assert.Equal(t, http.StatusForbidden, read[0].StatusCode)
}
