package forgejo_test

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type treeEntry struct{ path, mode, sha string }

// mergeForge is a Forgejo whose merge answers mergeStatus, with the pull
// request's files and the trees of its base and head.
type mergeForge struct {
	mergeStatus int
	filesStatus int
	treeStatus  int
	merged      bool
	files       []map[string]any
	// nextFiles are the pages of files after the first.
	nextFiles [][]map[string]any
	// endlessFiles links a next page of files from every page.
	endlessFiles bool
	// total is the X-Total-Count of the files, when it isn't the number
	// listed. Below zero sends none.
	total      int
	base, head []treeEntry
	// endless keeps a tree truncated on every page.
	endless bool
}

// fileCount is what the forge says the pull request changes.
func (f mergeForge) fileCount(pages [][]map[string]any) int {
	total := f.total
	if total == 0 {
		for _, p := range pages {
			total += len(p)
		}
	}

	return total
}

// filesHandler serves the changed files a page at a time, as Forgejo does.
func (f mergeForge) filesHandler(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		if f.filesStatus != 0 {
			w.WriteHeader(f.filesStatus)

			return
		}
		pages := append([][]map[string]any{f.files}, f.nextFiles...)
		page, err := strconv.Atoi(r.URL.Query().Get("page"))
		if err != nil {
			page = 1
		}
		if total := f.fileCount(pages); total >= 0 {
			w.Header().Set("X-Total-Count", strconv.Itoa(total))
		}
		if f.endlessFiles || page < len(pages) {
			w.Header().Set("Link", fmt.Sprintf(`<http://%s%s?page=%d>; rel="next"`, r.Host, r.URL.Path, page+1))
		}
		if f.endlessFiles {
			page = 1
		}
		writeJSON(t, w, pages[page-1])
	}
}

func (f mergeForge) serve(t *testing.T) *forgejo.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"default_merge_style": "squash"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5/merge", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(f.mergeStatus)
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"state": "open", "merged": f.merged,
			"base": map[string]any{"sha": "base1"},
			"head": map[string]any{"sha": "head1"},
		})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5/files", f.filesHandler(t))
	tree := func(entries []treeEntry) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if f.treeStatus != 0 {
				w.WriteHeader(f.treeStatus)

				return
			}
			assert.Equal(t, "1", r.URL.Query().Get("recursive"))
			// One entry a page, so a reader has to follow the pages.
			page, err := strconv.Atoi(r.URL.Query().Get("page"))
			assert.NoError(t, err)
			out := []map[string]any{}
			if page <= len(entries) {
				e := entries[page-1]
				out = append(out, map[string]any{"path": e.path, "mode": e.mode, "sha": e.sha, "type": "blob"})
			}
			writeJSON(t, w, map[string]any{"tree": out, "truncated": f.endless || page < len(entries)})
		}
	}
	mux.HandleFunc("/api/v1/repos/alrayyes/a/git/trees/base1", tree(f.base))
	mux.HandleFunc("/api/v1/repos/alrayyes/a/git/trees/head1", tree(f.head))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token")
}

func changed(names ...string) []map[string]any {
	out := []map[string]any{}
	for _, n := range names {
		out = append(out, map[string]any{"filename": n, "status": "changed"})
	}

	return out
}

func TestMergePullRequest_ServerError_SaysWhetherAnythingIsLeftToMerge(t *testing.T) {
	t.Parallel()

	same := []treeEntry{{"a.txt", "100644", "s1"}, {"b.txt", "100644", "s2"}}
	landed := mergeForge{mergeStatus: http.StatusInternalServerError, files: changed("a.txt", "b.txt"), base: same, head: same}
	with := func(change func(*mergeForge)) mergeForge {
		f := landed
		change(&f)

		return f
	}

	cases := []struct {
		name    string
		forge   mergeForge
		nothing bool
	}{
		{"every changed file is already on the base", landed, true},
		{"files the pull request did not change may differ", with(func(f *mergeForge) {
			f.base = append([]treeEntry{{"other.txt", "100644", "s9"}}, same...)
		}), true},
		{"a deletion the base already has", with(func(f *mergeForge) {
			f.files = append(changed("a.txt"), map[string]any{"filename": "gone.txt", "status": "deleted"})
		}), true},
		{"a file in neither tree that was not deleted", with(func(f *mergeForge) { f.files = changed("a.txt", "gone.txt") }), false},
		{"a rename the base already has", with(func(f *mergeForge) {
			f.files = []map[string]any{{"filename": "b.txt", "previous_filename": "old.txt", "status": "renamed"}}
		}), true},
		{"a rename whose new name is in neither tree", with(func(f *mergeForge) {
			f.files = []map[string]any{{"filename": "new.txt", "previous_filename": "old.txt", "status": "renamed"}}
		}), false},
		{"two pages of files, all on the base", with(func(f *mergeForge) {
			f.files, f.nextFiles = changed("a.txt"), [][]map[string]any{changed("b.txt")}
		}), true},
		{"a file on the second page still differs", with(func(f *mergeForge) {
			f.files, f.nextFiles = changed("a.txt"), [][]map[string]any{changed("b.txt")}
			f.head = []treeEntry{{"a.txt", "100644", "s1"}, {"b.txt", "100644", "new"}}
		}), false},
		{"more pages of files than are read", with(func(f *mergeForge) {
			f.files, f.endlessFiles, f.total = changed("a.txt"), true, 10
		}), false},
		{"fewer files listed than the forge counts", with(func(f *mergeForge) { f.total = 3 }), false},
		{"the forge counts no files", with(func(f *mergeForge) { f.total = -1 }), false},
		{"an empty file list", with(func(f *mergeForge) { f.files = changed() }), false},
		{"a file still differs", with(func(f *mergeForge) {
			f.head = []treeEntry{{"a.txt", "100644", "s1"}, {"b.txt", "100644", "new"}}
		}), false},
		{"only the mode differs", with(func(f *mergeForge) {
			f.head = []treeEntry{{"a.txt", "100755", "s1"}, {"b.txt", "100644", "s2"}}
		}), false},
		{"a new file the base lacks", with(func(f *mergeForge) {
			f.files = changed("new.txt")
			f.head = append([]treeEntry{{"new.txt", "100644", "s3"}}, same...)
		}), false},
		{"a rename whose old name is still on the base", with(func(f *mergeForge) {
			f.files = []map[string]any{{"filename": "b.txt", "previous_filename": "a.txt", "status": "renamed"}}
			f.head = []treeEntry{{"b.txt", "100644", "s2"}}
		}), false},
		{"the files can't be read", with(func(f *mergeForge) { f.filesStatus = http.StatusBadGateway }), false},
		{"a tree can't be read", with(func(f *mergeForge) { f.treeStatus = http.StatusNotFound }), false},
		{"a tree too big to read whole", with(func(f *mergeForge) { f.endless = true }), false},
		{"the pull request has merged after all", with(func(f *mergeForge) { f.merged = true }), false},
		{"another status is not looked into", with(func(f *mergeForge) { f.mergeStatus = http.StatusBadGateway }), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := tc.forge.serve(t).MergePullRequest(t.Context(), "alrayyes", "a", 5, "")

			require.Error(t, err)
			assert.Equal(t, tc.nothing, errors.Is(err, dashboard.ErrNothingToMerge))
			var clientErr *dashboard.ClientError
			require.ErrorAs(t, err, &clientErr)
		})
	}
}
