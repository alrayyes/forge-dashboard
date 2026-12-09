package api_test

import (
	"bufio"
	"database/sql"
	"encoding/json"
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
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.GitHubToken != token {
			return nil
		}

		return []dashboard.Source{src}
	}, false, 0, func(d *api.Deps) { d.Service = service })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"githubToken":"`+token+`"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool {
		return len(service.Get().PullRequests) == 1
	}, pollBudget, 10*time.Millisecond)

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
// a func giving the next whole snapshot.
func (f republishFixture) openStream(t *testing.T) func() map[string]any {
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

	next := func() map[string]any {
		t.Helper()
		deadline := time.After(pollBudget)
		for {
			select {
			case ev, ok := <-events:
				require.True(t, ok, "stream closed")
				if ev.name != "" {
					continue
				}
				var board map[string]any
				require.NoError(t, json.Unmarshal([]byte(ev.data), &board))

				return board
			case <-deadline:
				t.Fatal("no snapshot on the stream")

				return nil
			}
		}
	}
	next()

	return next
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

	rows := func(n int) func(*testing.T, map[string]any) {
		return func(t *testing.T, board map[string]any) {
			t.Helper()
			assert.Len(t, board["pullRequests"], n)
			nav, _ := board["navCounts"].(map[string]any)
			prs, _ := nav["pullRequests"].(map[string]any)
			assert.InDelta(t, n, prs["total"], 0)
		}
	}
	repoFlag := func(field string, want bool) func(*testing.T, map[string]any) {
		return func(t *testing.T, board map[string]any) {
			t.Helper()
			assert.Equal(t, want, firstRow(board, "repos")[field])
		}
	}
	prAutoUpdate := func(want bool) func(*testing.T, map[string]any) {
		return func(t *testing.T, board map[string]any) {
			t.Helper()
			state, _ := firstRow(board, "pullRequests")["autoUpdate"].(map[string]any)
			assert.Equal(t, want, state["enabled"])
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
		check  func(*testing.T, map[string]any)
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

			tc.check(t, next())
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

	state, _ := firstRow(next(), "pullRequests")["autoUpdate"].(map[string]any)
	assert.Equal(t, true, state["enabled"])
}

// settle drains what a refresh pass still running from the fixture's setup
// publishes, until the stream has been quiet for a moment. What arrives after
// that is down to the change under test. It is a bounded settle, not a
// guarantee: a pass slower than the quiet window on a loaded runner can still
// leak one snapshot, and a real fix needs a pass-finished signal from the
// aggregator.
func settle(heard <-chan dashboard.Snapshot) {
	for {
		select {
		case <-heard:
		case <-time.After(300 * time.Millisecond):
			return
		}
	}
}

func TestLocalSettingChange_SendsNothingWhenTheWriteFails(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ table, path, body string }{
		"hide":                     {"hidden_pull_requests", "/api/v1/pull-requests/hide", republishPR},
		"unhide":                   {"hidden_pull_requests", "/api/v1/pull-requests/unhide", republishPR},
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
			settle(heard)
			_, err := f.db.ExecContext(t.Context(), "DROP TABLE "+tc.table) // #nosec G202 -- table names from this test
			require.NoError(t, err)

			require.Equal(t, http.StatusInternalServerError, f.post(t, tc.path, tc.body))

			assert.Empty(t, heard)
		})
	}
}
