package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo's issue list says nothing about dependencies (#8047), so the open
// blockers of an issue are read from its own dependency list: once per change
// for an issue with none, and on every read for one with any, since closing a
// blocker leaves the blocked issue's update time alone.

// dependencyForge serves repo alrayyes/a with the issues the test gives and a
// dependency list per issue number, one page of depPageSize at a time.
type dependencyForge struct {
	mu       sync.Mutex
	issues   []map[string]any
	deps     map[int][]map[string]any
	status   int // answers every dependency read with this status when set
	pageSize int
	reads    int
}

func (f *dependencyForge) set(change func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change()
}

func (f *dependencyForge) readCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.reads
}

func (f *dependencyForge) serve(t *testing.T) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		w.Header().Set("X-Total-Count", strconv.Itoa(len(f.issues)))
		writeJSON(t, w, f.issues)
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/issues/{index}", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 1, "state": "open"})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/issues/{index}/dependencies", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.reads++
		if f.status != 0 {
			http.Error(w, "no", f.status)

			return
		}
		index, _ := strconv.Atoi(r.PathValue("index"))
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		size := f.pageSize
		if size == 0 {
			size = 50
		}
		all := f.deps[index]
		from := min((max(page, 1)-1)*size, len(all))
		writeJSON(t, w, append([]map[string]any{}, all[from:min(from+size, len(all))]...))
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/milestones/42", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"id": 42, "title": "v2.0", "state": "open"})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token")
}

func blocker(repo string, number int, state string) map[string]any {
	return map[string]any{
		"number": number, "title": "Blocker " + strconv.Itoa(number), "state": state,
		"repository": map[string]any{"full_name": repo},
	}
}

func openIssue(number int, updated string) map[string]any {
	return map[string]any{"number": number, "state": "open", "updated_at": updated}
}

const (
	firstUpdate  = "2026-12-01T00:00:00Z"
	secondUpdate = "2026-12-02T00:00:00Z"
)

func listIssues(t *testing.T, client *forgejo.Client) []dashboard.Issue {
	t.Helper()
	issues, err := client.ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	return issues
}

func TestListOpenIssues_NamesTheOpenBlockers(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{
		issues:   []map[string]any{openIssue(1, firstUpdate)},
		pageSize: 2,
		deps: map[int][]map[string]any{1: {
			blocker("alrayyes/a", 2, "open"), blocker("alrayyes/a", 3, "closed"),
			blocker("alrayyes/other", 4, "open"), blocker("alrayyes/a", 5, "open"), blocker("alrayyes/a", 6, "open"),
		}},
	}

	issues := listIssues(t, forge.serve(t))

	require.Len(t, issues, 1)
	assert.Equal(t, &dashboard.BlockedBy{Open: 4, Blockers: []dashboard.Blocker{
		{Repo: "alrayyes/a", Number: 2}, {Repo: "alrayyes/other", Number: 4}, {Repo: "alrayyes/a", Number: 5},
	}}, issues[0].BlockedBy)
}

// Forgejo stands a blank entry in for a blocker the token may not see, with
// nothing to say whether it is still open.
func TestListOpenIssues_ClosedAndHiddenBlockersBlockNothing(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{
		issues: []map[string]any{openIssue(1, firstUpdate)},
		deps:   map[int][]map[string]any{1: {blocker("alrayyes/a", 2, "closed"), {"title": "HIDDEN"}}},
	}

	assert.Nil(t, listIssues(t, forge.serve(t))[0].BlockedBy)
}

func TestListOpenIssues_AnIssueWithoutDependenciesIsReadOncePerChange(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{issues: []map[string]any{openIssue(1, firstUpdate)}}
	client := forge.serve(t)

	listIssues(t, client)
	after := forge.readCount()
	listIssues(t, client)
	assert.Equal(t, after, forge.readCount())

	forge.set(func() {
		forge.issues = []map[string]any{openIssue(1, secondUpdate)}
		forge.deps = map[int][]map[string]any{1: {blocker("alrayyes/a", 2, "open")}}
	})

	assert.NotNil(t, listIssues(t, client)[0].BlockedBy)
}

func TestListOpenIssues_ClosingTheLastBlockerRemovesTheMark(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{
		issues: []map[string]any{openIssue(1, firstUpdate)},
		deps:   map[int][]map[string]any{1: {blocker("alrayyes/a", 2, "open")}},
	}
	client := forge.serve(t)
	require.NotNil(t, listIssues(t, client)[0].BlockedBy)

	forge.set(func() { forge.deps[1] = []map[string]any{blocker("alrayyes/a", 2, "closed")} })

	assert.Nil(t, listIssues(t, client)[0].BlockedBy)
}

// A repository with dependencies turned off answers 404.
func TestListOpenIssues_ARepositoryWithoutDependenciesIsNoError(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{issues: []map[string]any{openIssue(1, firstUpdate)}, status: http.StatusNotFound}
	client := forge.serve(t)

	assert.Nil(t, listIssues(t, client)[0].BlockedBy)
	assert.Nil(t, listIssues(t, client)[0].BlockedBy)
	assert.Equal(t, 1, forge.readCount())
}

func TestListOpenIssues_AFailedDependencyReadKeepsTheLastAnswer(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{
		issues: []map[string]any{openIssue(1, firstUpdate)},
		deps:   map[int][]map[string]any{1: {blocker("alrayyes/a", 2, "open")}},
	}
	client := forge.serve(t)
	want := listIssues(t, client)[0].BlockedBy
	require.NotNil(t, want)

	forge.set(func() { forge.status = http.StatusInternalServerError })

	assert.Equal(t, want, listIssues(t, client)[0].BlockedBy)
}

func TestListOpenIssues_ReadsOnlySoManyNewIssuesPerRefresh(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{}
	for number := 1; number <= 60; number++ {
		forge.issues = append(forge.issues, openIssue(number, firstUpdate))
	}
	client := forge.serve(t)

	listIssues(t, client)
	assert.Equal(t, 50, forge.readCount())
	listIssues(t, client)
	assert.Equal(t, 60, forge.readCount())
}

func TestGetMilestoneIssues_AnOpenIssueCarriesItsBlockers(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{
		issues: []map[string]any{openIssue(1, firstUpdate), {"number": 7, "state": "closed"}},
		deps:   map[int][]map[string]any{1: {blocker("alrayyes/a", 2, "open")}, 7: {blocker("alrayyes/a", 2, "open")}},
	}

	read, err := forge.serve(t).
		GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.Len(t, read.Items, 2)
	require.NotNil(t, read.Items[0].BlockedBy)
	assert.Equal(t, 1, read.Items[0].BlockedBy.Open)
	assert.Nil(t, read.Items[1].BlockedBy)
}

func TestGetIssueDetails_ListsTheOpenBlockers(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{deps: map[int][]map[string]any{1: {
		blocker("alrayyes/other", 4, "open"), blocker("alrayyes/a", 3, "closed"), {"title": "HIDDEN"},
	}}}

	details, err := forge.serve(t).GetIssueDetails(t.Context(), "alrayyes", "a", 1)

	require.NoError(t, err)
	assert.Equal(t, []dashboard.IssueLink{
		{Repo: "alrayyes/other", Number: 4, Title: "Blocker 4", State: dashboard.IssueStateOpen},
	}, details.Blockers)
}

func TestGetIssueDetails_AFailedDependencyReadStillShowsTheIssue(t *testing.T) {
	t.Parallel()

	forge := &dependencyForge{status: http.StatusInternalServerError}

	details, err := forge.serve(t).GetIssueDetails(t.Context(), "alrayyes", "a", 1)

	require.NoError(t, err)
	assert.Empty(t, details.Blockers)
}
