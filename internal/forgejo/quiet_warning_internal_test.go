package forgejo

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Not parallel: it swaps the process's logger.
func TestUnreadableReply_AQuietReadWarnsOnce(t *testing.T) {
	html := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, "<html>secret-body")
	}))
	t.Cleanup(html.Close)
	cutOff := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "100")
		_, _ = io.WriteString(w, "<html>")
	}))
	t.Cleanup(cutOff.Close)
	// Nothing serves port 1, and no test server can be given it (#8538).
	const gone = "http://127.0.0.1:1"
	repo := dashboard.RepoRef{Owner: "o", Name: "r", FullName: "o/r", DefaultBranch: "main"}

	for name, tc := range map[string]struct {
		read func(ctx context.Context, c *Client) any
		path string
	}{
		"required checks": {
			read: func(ctx context.Context, c *Client) any {
				checks := []dashboard.Check{{Name: "build"}}
				c.markRequired(ctx, "o", "r", "main", checks, nil)

				return checks
			},
			path: "/repos/o/r/branch_protections",
		},
		"required contexts": {
			read: func(ctx context.Context, c *Client) any { return c.requiredContexts(ctx, "o", "r", "main") },
			path: "/repos/o/r/branch_protections",
		},
		"up-to-date rule": {
			read: func(ctx context.Context, c *Client) any { return c.requiresUpToDate(ctx, "o", "r", "main") },
			path: "/repos/o/r/branch_protections",
		},
		"default branch commit": {
			read: func(ctx context.Context, c *Client) any {
				return c.branchCommit(ctx, repo, &branchRun{CommitSHA: "abc", Title: "t"})
			},
			path: "/repos/o/r/git/commits/abc",
		},
	} {
		t.Run(name, func(t *testing.T) {
			read := func(url string) (any, []string) {
				logs := &bytes.Buffer{}
				previous := slog.Default()
				slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
				defer slog.SetDefault(previous)
				got := tc.read(t.Context(), NewClient(url, "secret-token"))
				assert.NotContains(t, logs.String(), "secret")

				return got, undecodedWarnings(logs.String())
			}

			got, lines := read(html.URL)
			require.Len(t, lines, 1)
			for _, field := range []string{
				"forge=forgejo", "method=GET", "path=" + tc.path + " ", "status=200",
				"content_type=text/html", "body_length=17",
			} {
				assert.Contains(t, lines[0], field)
			}

			for _, url := range []string{cutOff.URL, gone} {
				without, none := read(url)
				assert.Empty(t, none)
				assert.Equal(t, without, got)
			}
		})
	}
}

func undecodedWarnings(logs string) []string {
	var lines []string
	for line := range strings.Lines(logs) {
		if strings.Contains(line, "forge reply could not be decoded") {
			lines = append(lines, line)
		}
	}

	return lines
}
