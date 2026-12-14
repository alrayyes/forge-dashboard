package forgejo_test

import (
	"cmp"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// closedIssuesServer answers the closed-issues listing of repo alrayyes/a with
// one closed issue, and keeps the query of the last request in got.
func closedIssuesServer(t *testing.T, got *map[string][]string) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		*got = r.URL.Query()
		writeJSON(t, w, []map[string]any{{
			"number": 7, "title": "a fixed bug", "html_url": "https://x/7", "state": "closed",
			"user":       map[string]any{"login": "u", "avatar_url": "https://x/a.png"},
			"labels":     []map[string]string{{"name": "bug", "color": "d73a4a"}},
			"created_at": "2026-12-01T10:00:00Z", "closed_at": "2026-12-10T10:00:00Z",
		}})
	})

	return httptest.NewServer(mux)
}

func readClosed(t *testing.T) ([]dashboard.ClosedIssue, map[string][]string) {
	t.Helper()

	var query map[string][]string
	srv := closedIssuesServer(t, &query)
	t.Cleanup(srv.Close)
	since := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)

	issues, err := forgejo.NewClient(srv.URL, "test-token", "").ReadClosedIssues(t.Context(), []string{"alrayyes/a"}, since)
	require.NoError(t, err)

	return issues, query
}

func closedIssue(t *testing.T) dashboard.ClosedIssue {
	t.Helper()

	issues, _ := readClosed(t)
	require.Len(t, issues, 1)

	return issues[0]
}

func TestReadClosedIssues_CarriesTheForge(t *testing.T) {
	t.Parallel()

	assert.Equal(t, dashboard.ForgeForgejo, closedIssue(t).Forge)
}

func TestReadClosedIssues_CarriesTheRepo(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "alrayyes/a", closedIssue(t).Repo)
}

func TestReadClosedIssues_CarriesTheNumber(t *testing.T) {
	t.Parallel()

	assert.Equal(t, 7, closedIssue(t).Number)
}

func TestReadClosedIssues_CarriesTheCloseTime(t *testing.T) {
	t.Parallel()

	assert.Equal(t, time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC), closedIssue(t).ClosedAt)
}

func TestReadClosedIssues_CarriesTheCreatedTime(t *testing.T) {
	t.Parallel()

	assert.Equal(t, time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC), closedIssue(t).CreatedAt)
}

func TestReadClosedIssues_TheForgeCannotSayNotPlanned(t *testing.T) {
	t.Parallel()

	assert.Equal(t, dashboard.CloseUnknown, closedIssue(t).CloseReason)
}

func TestReadClosedIssues_CarriesTheAuthor(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "u", closedIssue(t).Author)
}

func TestReadClosedIssues_CarriesTheLabels(t *testing.T) {
	t.Parallel()

	assert.Equal(t, []dashboard.Label{{Name: "bug", Color: "d73a4a"}}, closedIssue(t).Labels)
}

// readFrom reads alrayyes/a and alrayyes/b from a server built from mux.
func readFrom(t *testing.T, mux *http.ServeMux) ([]dashboard.ClosedIssue, error) {
	t.Helper()

	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	issues, err := forgejo.NewClient(srv.URL, "test-token", "").ReadClosedIssues(t.Context(), []string{"alrayyes/a", "alrayyes/b"}, time.Now().Add(-time.Hour))
	if err != nil {
		return nil, fmt.Errorf("read closed issues: %w", err)
	}

	return issues, nil
}

func listing(t *testing.T, pages map[string][]map[string]any) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		page := cmp.Or(r.URL.Query().Get("page"), "1")
		n, err := strconv.Atoi(page)
		if err != nil {
			http.Error(w, "bad page", http.StatusBadRequest)

			return
		}
		if _, more := pages[strconv.Itoa(n+1)]; more {
			w.Header().Set("Link", fmt.Sprintf(`<http://%s%s?page=%d>; rel="next"`, r.Host, r.URL.Path, n+1))
		}
		rows := pages[page]
		if rows == nil {
			rows = []map[string]any{}
		}
		writeJSON(t, w, rows)
	}
}

func closedRow(number int, closedAt any) map[string]any {
	return map[string]any{"number": number, "title": "t", "html_url": "https://x", "state": "closed", "user": map[string]any{"login": "u"}, "created_at": "2026-12-01T10:00:00Z", "closed_at": closedAt}
}

func TestReadClosedIssues_AFailedListingFailsTheRead(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	})

	_, err := readFrom(t, mux)

	assert.Error(t, err)
}

func TestReadClosedIssues_ARepoFailingAfterAnotherReadLeavesNoIssues(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", listing(t, map[string][]map[string]any{"1": {closedRow(1, "2026-12-10T10:00:00Z")}}))
	mux.HandleFunc("/api/v1/repos/alrayyes/b/issues", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	})

	issues, _ := readFrom(t, mux)

	assert.Empty(t, issues)
}

func TestReadClosedIssues_FollowsEveryPage(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", listing(t, map[string][]map[string]any{
		"1": {closedRow(1, "2026-12-10T10:00:00Z")},
		"2": {closedRow(2, "2026-12-11T10:00:00Z")},
	}))
	mux.HandleFunc("/api/v1/repos/alrayyes/b/issues", listing(t, nil))

	issues, err := readFrom(t, mux)

	require.NoError(t, err)
	assert.Len(t, issues, 2)
}

func TestReadClosedIssues_AnIssueOnTwoPagesIsReadOnce(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", listing(t, map[string][]map[string]any{
		"1": {closedRow(1, "2026-12-10T10:00:00Z")},
		"2": {closedRow(1, "2026-12-10T10:00:00Z")},
	}))
	mux.HandleFunc("/api/v1/repos/alrayyes/b/issues", listing(t, nil))

	issues, _ := readFrom(t, mux)

	assert.Len(t, issues, 1)
}

func TestReadClosedIssues_AnIssueWithNoCloseTimeIsLeftOut(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", listing(t, map[string][]map[string]any{"1": {closedRow(1, nil)}}))
	mux.HandleFunc("/api/v1/repos/alrayyes/b/issues", listing(t, nil))

	issues, _ := readFrom(t, mux)

	assert.Empty(t, issues)
}

func TestReadClosedIssues_AsksForClosedIssuesOnly(t *testing.T) {
	t.Parallel()

	_, query := readClosed(t)

	assert.Equal(t, []string{"closed"}, query["state"])
}

func TestReadClosedIssues_AsksForIssuesNotPullRequests(t *testing.T) {
	t.Parallel()

	_, query := readClosed(t)

	assert.Equal(t, []string{"issues"}, query["type"])
}

func TestReadClosedIssues_AsksOnlyForWhatChangedSince(t *testing.T) {
	t.Parallel()

	_, query := readClosed(t)

	assert.Equal(t, []string{"2026-12-05T00:00:00Z"}, query["since"])
}
