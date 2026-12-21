package api_test

import (
	"io"
	"maps"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func repoEvent(subject, repo, number string) serverevent.Event {
	e := forgeEvent(subject, serverevent.SeverityInfo)
	e.Attrs = map[string]string{"forge": "github", "repo": repo}
	if number != "" {
		e.Attrs["number"] = number
	}

	return e
}

func repoEvents() []serverevent.Event {
	return []serverevent.Event{
		repoEvent("merge", "acme/widgets", "7"),
		repoEvent("close", "acme/widgets", "8"),
		repoEvent("reopen", "acme/gadgets", "7"),
		{Type: serverevent.TypeSystem, Subject: "server", Code: "starting"},
	}
}

func TestServerEventLog_FiltersByRepositoryAndPullRequest(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, repoEvents()...)

	for query, want := range map[string][]string{
		"":                                  {"merge", "close", "reopen", "server"},
		"?repo=acme/widgets":                {"merge", "close"},
		"?repo=ACME%2FWidgets":              {"merge", "close"},
		"?repo=acme/widgets&number=8":       {"close"},
		"?repo=acme/widgets&type=webhook":   {},
		"?repo=acme/widgets&subject=close":  {"close"},
		"?repo=acme/unheard-of&number=7000": {},
	} {
		assert.Equal(t, want, readEventLog(t, srv, cookie, query).subjects(), query)
	}
}

func TestServerEventLog_RefusesARepositoryOrNumberItCannotUse(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t)

	for _, query := range []string{
		"?repo=widgets", "?repo=acme/widgets/extra", "?repo=acme/..", "?repo=acme/wid%25",
		"?number=7", "?repo=acme/widgets&number=0", "?repo=acme/widgets&number=seven",
	} {
		_, got := record(t, http.MethodGet, srv+eventLogPath+query, cookie)

		assert.Equal(t, http.StatusBadRequest, got.status, query)
	}
}

func TestServerEventLog_TheMCPToolFiltersByRepository(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, repoEvents()...)

	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "get_server_events", Arguments: map[string]any{"repo": "acme/widgets", "number": 7},
	})

	require.NoError(t, err)
	require.False(t, result.IsError)
	body, _ := plainStructured(t, result).(map[string]any)
	events, _ := body["events"].([]any)
	require.Len(t, events, 1)
	assert.Equal(t, "merge", events[0].(map[string]any)["subject"])
}

func TestServerEvents_ARequestNamesTheRepositoryItIsAbout(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		method, path, body string
		signedOut          bool
		want               map[string]string
	}{
		"in the query": {
			method: http.MethodGet, path: "/api/v1/pull-requests/details?forge=github&fullName=acme/widgets&number=7",
			want: map[string]string{"forge": "github", "repo": "acme/widgets", "number": "7", "cached": "false"},
		},
		"in the body": {
			method: http.MethodPost, path: "/api/v1/pull-requests/merge",
			body: `{"forge":"forgejo","fullName":"acme/widgets","number":7}`,
			want: map[string]string{"forge": "forgejo", "repo": "acme/widgets", "number": "7"},
		},
		"with no pull request": {
			method: http.MethodPost, path: "/api/v1/repos/ignore",
			body: `{"forge":"github","fullName":"acme/widgets","number":7}`,
			want: map[string]string{"forge": "github", "repo": "acme/widgets"},
		},
		"in the path, where the number is a milestone's": {
			method: http.MethodGet, path: "/api/v1/milestones/github/acme/widgets/3/issues",
			want: map[string]string{"forge": "github", "repo": "acme/widgets"},
		},
		"a name that isn't a repository's": {
			method: http.MethodGet, path: "/api/v1/pull-requests/details?forge=github&fullName=someone@example.com/x&number=7",
			want: map[string]string{"cached": "false"},
		},
		"an unknown forge is left out": {
			method: http.MethodGet, path: "/api/v1/pull-requests/details?forge=a-secret&fullName=acme/widgets&number=7",
			want: map[string]string{"repo": "acme/widgets", "number": "7", "cached": "false"},
		},
		"nobody signed in": {
			method: http.MethodGet, path: "/api/v1/pull-requests/details?forge=github&fullName=acme/widgets&number=7",
			signedOut: true,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv, cookie, store := eventLog(t)

			var body io.Reader
			if tc.body != "" {
				body = strings.NewReader(tc.body)
			}
			req, err := http.NewRequestWithContext(t.Context(), tc.method, srv+tc.path, body)
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			if !tc.signedOut {
				req.AddCookie(cookie)
			}
			resp, err := testClient(t).Do(req)
			require.NoError(t, err)
			_ = resp.Body.Close()

			var got []serverevent.Event
			require.Eventually(t, func() bool {
				page, err := store.Read(t.Context(), serverevent.Query{Type: serverevent.TypeRequest})
				got = page.Events

				return err == nil && len(got) == 1
			}, pollBudget, 10*time.Millisecond)
			// The reason a refusal gave is covered in server_event_response_test.go.
			attrs := maps.Clone(got[0].Attrs)
			maps.DeleteFunc(attrs, func(k, _ string) bool { return strings.HasPrefix(k, "response_") })
			if len(attrs) == 0 {
				attrs = nil
			}
			assert.Equal(t, tc.want, attrs)
		})
	}
}

func TestServerEvents_AWebhookDeliveryNamesItsPullRequest(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srvURL, token, secret, _, _ := deliveryServer(t, sink)
	const body = `{"action":"synchronize","pull_request":{"number":7},"repository":{"full_name":"acme/widgets",` +
		`"name":"widgets","owner":{"login":"acme"}}}`

	require.Equal(t, http.StatusNoContent, deliver(t, srvURL, token, secret, body, map[string]string{"X-GitHub-Event": "pull_request"}))

	got := deliveryEvents(t, sink)
	require.Len(t, got, 1)
	assert.Equal(t, "7", got[0].Attrs["number"])
}

func initiatorEvent(subject, initiator string) serverevent.Event {
	e := serverevent.Event{Type: serverevent.TypeForgeCall, Subject: subject}
	if initiator != "" {
		e.Attrs = map[string]string{"initiator": initiator}
	}

	return e
}

func TestServerEventLog_FiltersByInitiator(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		initiatorEvent("by_user", "user"), initiatorEvent("by_merge", "auto_merge"),
		initiatorEvent("by_stack", "merge_stack"), initiatorEvent("by_nobody", ""))

	for query, want := range map[string][]string{
		"?initiator=user":                       {"by_user"},
		"?initiator=user&initiator=merge_stack": {"by_user", "by_stack"},
		"?initiator=none":                       {"by_nobody"},
		"?initiator=none&initiator=auto_merge":  {"by_merge", "by_nobody"},
	} {
		assert.Equal(t, want, readEventLog(t, srv, cookie, query).subjects(), query)
	}
}

func TestServerEventLog_RefusesAnInitiatorItCannotUse(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t)

	for _, query := range []string{
		"?initiator=robot", "?initiator=", "?initiator=user&initiator=robot", "?initiator=User",
		"?type=request&initiator=user",
	} {
		_, got := record(t, http.MethodGet, srv+eventLogPath+query, cookie)

		assert.Equal(t, http.StatusBadRequest, got.status, query)
	}
}

func TestServerEventLog_TheMCPToolFiltersByInitiator(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, initiatorEvent("by_user", "user"), initiatorEvent("by_merge", "auto_merge"))

	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "get_server_events", Arguments: map[string]any{"initiator": []string{"auto_merge"}},
	})

	require.NoError(t, err)
	require.False(t, result.IsError)
	body, _ := plainStructured(t, result).(map[string]any)
	events, _ := body["events"].([]any)
	require.Len(t, events, 1)
	assert.Equal(t, "by_merge", events[0].(map[string]any)["subject"])
}

func TestServerEventLog_InitiatorCombinesWithTheOtherFiltersByAnd(t *testing.T) {
	t.Parallel()

	at := time.Now().Add(-time.Minute).Truncate(time.Millisecond)
	mk := func(subject, repo, initiator string, typ serverevent.Type, ago time.Duration) serverevent.Event {
		e := serverevent.Event{Type: typ, Subject: subject, At: at.Add(-ago), Attrs: map[string]string{"repo": repo}}
		if initiator != "" {
			e.Attrs["initiator"] = initiator
		}

		return e
	}
	srv, cookie, store := eventLog(t)
	for _, e := range []serverevent.Event{
		mk("old_user", "acme/widgets", "user", serverevent.TypeForgeCall, time.Hour),
		mk("new_user", "acme/widgets", "user", serverevent.TypeForgeCall, 0),
		mk("other_repo", "acme/gadgets", "user", serverevent.TypeForgeCall, 0),
		mk("other_initiator", "acme/widgets", "auto_merge", serverevent.TypeForgeCall, 0),
		mk("other_type", "acme/widgets", "user", serverevent.TypeAutomation, 0),
		mk("no_initiator", "acme/widgets", "", serverevent.TypeForgeCall, 0),
	} {
		require.NoError(t, store.Record(t.Context(), e))
	}
	since := url.QueryEscape(at.Add(-time.Minute).Format(time.RFC3339))

	for query, want := range map[string][]string{
		"?initiator=user&repo=acme/widgets":                                     {"old_user", "new_user", "other_type"},
		"?initiator=user&repo=acme/widgets&type=forge_call":                     {"old_user", "new_user"},
		"?initiator=user&repo=acme/widgets&type=forge_call&since=" + since:      {"new_user"},
		"?initiator=none&repo=acme/widgets&type=forge_call":                     {"no_initiator"},
		"?initiator=none&initiator=auto_merge&repo=acme/widgets&since=" + since: {"other_initiator", "no_initiator"},
	} {
		got := readEventLog(t, srv, cookie, query).subjects()

		assert.ElementsMatch(t, want, got, query)
	}
}

func TestServerEventLog_AnEmptyInitiatorListIsNoFilterButAnEmptyValueIsRefused(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, initiatorEvent("by_user", "user"), initiatorEvent("by_nobody", ""))

	_, got := record(t, http.MethodGet, srv+eventLogPath+"?initiator=", cookie)
	assert.Equal(t, http.StatusBadRequest, got.status)

	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))
	for name, args := range map[string]map[string]any{
		"empty": {"initiator": []string{}, "type": "forge_call"}, "null": {"initiator": nil, "type": "forge_call"},
		"absent": {"type": "forge_call"},
	} {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_server_events", Arguments: args})

		require.NoError(t, err, name)
		require.False(t, result.IsError, name)
		body, _ := plainStructured(t, result).(map[string]any)
		events, _ := body["events"].([]any)
		assert.Len(t, events, 2, name)
	}
}

func TestServerEventLog_TheMCPToolRefusesABadInitiator(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, initiatorEvent("by_user", "user"))
	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))

	for name, args := range map[string]map[string]any{
		"an unknown value":       {"initiator": []string{"robot"}},
		"one bad among good":     {"initiator": []string{"user", "robot"}},
		"an empty value":         {"initiator": []string{""}},
		"with type request":      {"initiator": []string{"user"}, "type": "request"},
		"none with type request": {"initiator": []string{"none"}, "type": "request"},
	} {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_server_events", Arguments: args})

		require.NoError(t, err, name)
		assert.True(t, result.IsError, name)
	}
}

func TestServerEventLog_TheMCPDescriptionNamesEveryInitiator(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t)
	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))

	tools, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	for _, tool := range tools.Tools {
		if tool.Name != "get_server_events" {
			continue
		}
		for _, v := range serverevent.InitiatorValues() {
			assert.Contains(t, tool.Description, v)
		}
	}
}

func branchEvent(subject, repo, branch string) serverevent.Event {
	e := repoEvent(subject, repo, "")
	e.Attrs["branch"] = branch

	return e
}

func TestServerEventLog_FiltersByBranchOfARepository(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		branchEvent("main-a", "acme/widgets", "main"),
		branchEvent("release-a", "acme/widgets", "release"),
		branchEvent("main-b", "acme/gadgets", "main"),
	)

	for query, want := range map[string][]string{
		"?repo=acme/widgets&branch=main":    {"main-a"},
		"?repo=acme/widgets&branch=release": {"release-a"},
		"?repo=acme/widgets&branch=nope":    {},
		"?repo=acme/widgets":                {"main-a", "release-a"},
	} {
		assert.Equal(t, want, readEventLog(t, srv, cookie, query).subjects(), query)
	}
}

func TestServerEventLog_RefusesABranchWithNoRepository(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t)

	_, got := record(t, http.MethodGet, srv+eventLogPath+"?branch=main", cookie)

	assert.Equal(t, http.StatusBadRequest, got.status)
}

func TestServerEventLog_TheMCPToolFiltersByBranch(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		branchEvent("main-a", "acme/widgets", "main"),
		branchEvent("release-a", "acme/widgets", "release"),
	)

	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "get_server_events", Arguments: map[string]any{"repo": "acme/widgets", "branch": "release"},
	})

	require.NoError(t, err)
	require.False(t, result.IsError)
	body, _ := plainStructured(t, result).(map[string]any)
	events, _ := body["events"].([]any)
	require.Len(t, events, 1)
	assert.Equal(t, "release-a", events[0].(map[string]any)["subject"])
}
