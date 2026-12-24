package api_test

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type republishFixture struct {
	srv     *httptest.Server
	cookie  *http.Cookie
	service *dashboard.Service
	db      *sql.DB
}

// newRepublishFixture is a server whose schedule never fires during a test, so
// the only thing that can send a stream anything is the change under test.
func newRepublishFixture(t *testing.T) republishFixture {
	t.Helper()
	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &fakeConfiguredSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		prs:    []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, Title: "a change"}},
		repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r", URL: "https://github.com/o/r"}},
	}
	service := dashboard.NewService(time.Hour)
	t.Cleanup(service.Stop)
	srv, _, _, _, db := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	}, false, 0, func(d *api.Deps) { d.Service = service })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool {
		return len(service.Get().PullRequests) == 1
	}, pollBudget, 10*time.Millisecond)
	// Get shows a pass's rows before the pass sends them to the streams, so
	// the first one can still be on its way (#7312). This returns once a pass
	// that started after it has sent, which puts the first one behind us. The
	// wait above comes first: it means the first pass has started.
	require.True(t, service.RefreshNow(t.Context()))

	return republishFixture{srv: srv, cookie: cookie, service: service, db: db}
}

func (f republishFixture) post(t *testing.T, path, body string) int {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, f.srv.URL+path, strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(f.cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

// openStream opens the dashboard stream, reads its first snapshot and returns
// a func that folds the named events that follow into it, the way the page
// does, until the board satisfies done. It fails when none does in time.
func (f republishFixture) openStream(t *testing.T) func(done func(map[string]any) bool) map[string]any {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, f.srv.URL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, http.StatusOK, resp.StatusCode)
	events := make(chan namedEvent, 32)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)

	first := <-events
	require.Empty(t, first.name, "the whole snapshot comes first")
	var held map[string]any
	require.NoError(t, json.Unmarshal([]byte(first.data), &held))

	return func(done func(map[string]any) bool) map[string]any {
		t.Helper()
		deadline := time.After(pollBudget)
		for {
			select {
			case ev, ok := <-events:
				require.True(t, ok, "stream closed")
				require.NotEmpty(t, ev.name, "no whole snapshot follows the first")
				foldEvent(t, held, ev)
				if done(held) {
					return held
				}
			case <-deadline:
				t.Fatal("the stream never brought the change")

				return nil
			}
		}
	}
}

// foldEvent applies a subject or board event to the snapshot held, in place.
func foldEvent(t *testing.T, held map[string]any, ev namedEvent) {
	t.Helper()
	var data map[string]any
	require.NoError(t, json.Unmarshal([]byte(ev.data), &data))
	switch ev.name {
	case "board":
		maps.Copy(held, data)
	case "subject":
		list := map[string]string{"pullRequest": "pullRequests", "issue": "issues"}[data["kind"].(string)]
		rows, _ := held[list].([]any)
		kept := make([]any, 0, len(rows)+1)
		for _, r := range rows {
			row, _ := r.(map[string]any)
			if row["repo"] == data["repo"] && row["number"] == data["number"] {
				continue
			}
			kept = append(kept, r)
		}
		if removed, _ := data["removed"].(bool); !removed {
			kept = append(kept, data[data["kind"].(string)])
		}
		held[list] = kept
	}
}

func firstRow(board map[string]any, list string) map[string]any {
	rows, _ := board[list].([]any)
	if len(rows) == 0 {
		return nil
	}
	row, _ := rows[0].(map[string]any)

	return row
}

const (
	republishRepo = `{"forge":"github","fullName":"o/r"}`
	republishPR   = `{"forge":"github","fullName":"o/r","number":1}`
)

func TestDashboardStream_SendsALocalSettingChangeAtOnce(t *testing.T) {
	t.Parallel()

	rows := func(n int) func(map[string]any) bool {
		return func(board map[string]any) bool {
			list, _ := board["pullRequests"].([]any)
			nav, _ := board["navCounts"].(map[string]any)
			prs, _ := nav["pullRequests"].(map[string]any)

			return len(list) == n && prs["total"] == float64(n)
		}
	}
	repoFlag := func(field string, want bool) func(map[string]any) bool {
		return func(board map[string]any) bool {
			return firstRow(board, "repos")[field] == want
		}
	}
	prAutoUpdate := func(want bool) func(map[string]any) bool {
		return func(board map[string]any) bool {
			state, _ := firstRow(board, "pullRequests")["autoUpdate"].(map[string]any)

			return state["enabled"] == want
		}
	}

	type call struct{ path, body string }
	hide := call{"/api/v1/pull-requests/hide", republishPR}
	ignore := call{"/api/v1/repos/ignore", `{"forge":"github","fullName":"o/r","prs":true}`}
	autoOn := call{"/api/v1/repos/auto-update-branch/enable", republishRepo}
	rebaseOn := call{"/api/v1/repos/rebase-bots/enable", republishRepo}

	for name, tc := range map[string]struct {
		before []call
		change call
		check  func(map[string]any) bool
	}{
		"hide":                {change: hide, check: rows(0)},
		"unhide":              {before: []call{hide}, change: call{"/api/v1/pull-requests/unhide", republishPR}, check: rows(1)},
		"ignore":              {change: ignore, check: rows(0)},
		"unignore":            {before: []call{ignore}, change: call{"/api/v1/repos/unignore", republishRepo}, check: rows(1)},
		"repo auto-update on": {change: autoOn, check: repoFlag("autoUpdateBranch", true)},
		"repo auto-update off": {
			before: []call{autoOn},
			change: call{"/api/v1/repos/auto-update-branch/disable", republishRepo},
			check:  repoFlag("autoUpdateBranch", false),
		},
		"rebase bots on": {change: rebaseOn, check: repoFlag("rebaseBots", true)},
		"rebase bots off": {
			before: []call{rebaseOn},
			change: call{"/api/v1/repos/rebase-bots/disable", republishRepo},
			check:  repoFlag("rebaseBots", false),
		},
		"pull request auto-update": {
			change: call{"/api/v1/pull-requests/auto-update", `{"forge":"github","fullName":"o/r","number":1,"enabled":true}`},
			check:  prAutoUpdate(true),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newRepublishFixture(t)
			for _, c := range tc.before {
				require.Equal(t, http.StatusNoContent, f.post(t, c.path, c.body))
			}
			next := f.openStream(t)

			require.Equal(t, http.StatusNoContent, f.post(t, tc.change.path, tc.change.body))

			next(tc.check)
		})
	}
}

func TestDashboardStream_SendsAnMCPAutoUpdateChangeAtOnce(t *testing.T) {
	t.Parallel()
	f := newRepublishFixture(t)
	session := connectMCP(t, f.srv.URL, createAPIToken(t, f.srv.URL, f.cookie))
	next := f.openStream(t)

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "set_pull_request_auto_update",
		Arguments: map[string]any{"forge": "github", "fullName": "o/r", "number": 1, "enabled": true},
	})
	require.NoError(t, err)
	require.False(t, result.IsError)

	board := next(func(b map[string]any) bool {
		state, _ := firstRow(b, "pullRequests")["autoUpdate"].(map[string]any)

		return state["enabled"] == true
	})
	assert.NotNil(t, board)
}

func TestLocalSettingChange_SendsNothingWhenTheWriteFails(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ table, path, body string }{
		"hide":                     {"hidden_pull_requests", "/api/v1/pull-requests/hide", republishPR},
		"unhide":                   {"hidden_pull_requests", "/api/v1/pull-requests/unhide", republishPR},
		"needs you hide":           {"hidden_needs_you", "/api/v1/needs-you/hide", `{"items":[{"kind":"secretAlert","forge":"github","fullName":"o/r","id":"3"}]}`},
		"needs you unhide":         {"hidden_needs_you", "/api/v1/needs-you/unhide", `{"items":[{"kind":"secretAlert","forge":"github","fullName":"o/r","id":"3"}]}`},
		"ignore":                   {"ignored_repos", "/api/v1/repos/ignore", `{"forge":"github","fullName":"o/r","prs":true}`},
		"unignore":                 {"ignored_repos", "/api/v1/repos/unignore", republishRepo},
		"pull request auto-update": {"pull_request_auto_update", "/api/v1/pull-requests/auto-update", `{"forge":"github","fullName":"o/r","number":1,"enabled":true}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newRepublishFixture(t)
			// What a stream hears: Republish hands it over before the response.
			heard, unsubscribe, ok := f.service.Subscribe()
			require.True(t, ok)
			defer unsubscribe()
			_, err := f.db.ExecContext(t.Context(), "DROP TABLE "+tc.table) // #nosec G202 -- table names from this test
			require.NoError(t, err)

			require.Equal(t, http.StatusInternalServerError, f.post(t, tc.path, tc.body))

			assert.Empty(t, heard)
		})
	}
}
