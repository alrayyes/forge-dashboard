package forgejo

import (
	"bytes"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Not parallel: it swaps the process's logger.
func TestUnreadableReply_IsWarnedAboutOnce(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, "<html>secret-body")
		_ = http.NewResponseController(w).Flush()
		_, _ = io.WriteString(w, strings.Repeat("x", 100_000-len("<html>secret-body")))
	}))
	t.Cleanup(srv.Close)
	repo := dashboard.RepoRef{Owner: "o", Name: "r", FullName: "o/r", DefaultBranch: "main"}
	failed := errors.New("failed")

	for name, tc := range map[string]struct {
		call func(*Client) error
		path string
	}{
		"refresh through the SDK": {
			call: func(c *Client) error {
				_, err := c.ListRepos(t.Context())

				return err
			},
			path: "/user/repos",
		},
		"action through the SDK": {
			call: func(c *Client) error { return c.ClosePullRequest(t.Context(), "o", "r", 1) },
			path: "/repos/o/r/pulls/1",
		},
		"the head after a refused merge": {
			call: func(c *Client) error {
				c.headMovedSince(t.Context(), "o", "r", 1, "abc")

				return failed
			},
			path: "/repos/o/r/pulls/1",
		},
		"scheduled merge": {
			call: func(c *Client) error {
				_, _, err := c.scheduledMerge(t.Context(), "o", "r", 1)

				return err
			},
			path: "/repos/o/r/issues/1/timeline",
		},
		"issue timeline": {
			call: func(c *Client) error {
				_, err := c.timelineReferences(t.Context(), "o", "r", 1)

				return err
			},
			path: "/repos/o/r/issues/1/timeline",
		},
		"branch runs": {
			call: func(c *Client) error {
				_, err := c.branchRunsList(t.Context(), repo, false)

				return err
			},
			path: "/repos/o/r/actions/runs",
		},
		"runs for a commit": {
			call: func(c *Client) error {
				_, _, err := c.listRunsForSHA(t.Context(), "o", "r", "abc")

				return err
			},
			path: "/repos/o/r/actions/runs",
		},
		"a caller of the commit's runs": {
			call: func(c *Client) error {
				c.commitRuns(t.Context(), "o", "r", "abc")

				return failed
			},
			path: "/repos/o/r/actions/runs",
		},
		"a commit's checks": {
			call: func(c *Client) error {
				_, _, err := c.listChecksForSHA(t.Context(), "o", "r", "abc")

				return err
			},
			path: "/repos/o/r/actions/runs",
		},
		"a commit's failed runs": {
			call: func(c *Client) error {
				_, err := c.failedRunsOfCommit(t.Context(), "o", "r", "abc")

				return err
			},
			path: "/repos/o/r/actions/runs",
		},
		"jobs of a run": {
			call: func(c *Client) error {
				_, _, err := c.fetchActionRunJobsPage(t.Context(), "o", "r", 7, 1)

				return err
			},
			path: "/repos/o/r/actions/runs/7/jobs",
		},
		"one job": {
			call: func(c *Client) error {
				_, _, err := c.readOneJob(t.Context(), "o", "r", 7)

				return err
			},
			path: "/repos/o/r/actions/jobs/7",
		},
		"one run": {
			call: func(c *Client) error {
				_, err := c.runStop(t.Context(), repo, 7)

				return err
			},
			path: "/repos/o/r/actions/runs/7",
		},
		"commit statuses": {
			call: func(c *Client) error {
				_, _, err := c.combinedStatusPage(t.Context(), "o", "r", "abc", 1)

				return err
			},
			path: "/repos/o/r/commits/abc/status",
		},
		"branch": {
			call: func(c *Client) error {
				_, err := c.treeRef(t.Context(), "o", "r", "release/1")

				return err
			},
			path: "/repos/o/r/branches/release/1",
		},
		"tree": {
			call: func(c *Client) error {
				_, err := c.treePage(t.Context(), "/repos/o/r/git/trees/main?page=1")

				return err
			},
			path: "/repos/o/r/git/trees/main",
		},
		"server version": {
			call: func(c *Client) error {
				c.readVersion(t.Context())

				return failed
			},
			path: "/version",
		},
	} {
		t.Run(name, func(t *testing.T) {
			logs := &bytes.Buffer{}
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			require.Error(t, tc.call(NewClient(srv.URL, "secret-token", "")))

			var lines []string
			for line := range strings.Lines(logs.String()) {
				if strings.Contains(line, "forge reply could not be decoded") {
					lines = append(lines, line)
				}
			}
			require.Len(t, lines, 1, "%s", logs)
			for _, want := range []string{
				"level=WARN", "forge=forgejo", "method=", "path=" + tc.path + " ",
				"status=200", "content_type=text/html", "body_length=100000",
			} {
				assert.Contains(t, lines[0], want)
			}
			for _, secret := range []string{"secret-token", "secret-body", "invalid character", "?"} {
				assert.NotContains(t, lines[0], secret)
			}
		})
	}
}

// A body over the read's cap is refused for its declared length, so closing it
// must not go on to download it.
func TestRawRequestMax_ARefusedBodyIsNotDownloaded(t *testing.T) {
	t.Parallel()

	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "1000000")
		_, _ = io.WriteString(w, "{")
		_ = http.NewResponseController(w).Flush()
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })

	done := make(chan error, 1)
	go func() {
		_, _, err := NewClient(srv.URL, "", "").rawRequestMax(t.Context(), http.MethodGet, "/x", nil, 100)
		done <- err
	}()

	select {
	case err := <-done:
		require.Error(t, err)
	case <-time.After(5 * time.Second):
		t.Fatal("still reading the refused body")
	}
}
