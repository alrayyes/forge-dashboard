package github

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	ghsdk "github.com/google/go-github/v75/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// quietReads are the reads that fall back without handing their error to
// anyone who would warn about it. Each reports what it fell back to.
func quietReads(t *testing.T) map[string]struct {
	read func(ctx context.Context, url string) any
	path string
} {
	t.Helper()

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	keyPEM := string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))
	client := func(url string) *Client { return NewClient("secret-token", url) }
	run := &ghsdk.WorkflowRun{ID: new(int64(7))}

	return map[string]struct {
		read func(ctx context.Context, url string) any
		path string
	}{
		"the pull request before a merge": {
			read: func(ctx context.Context, url string) any { return client(url).readPullRequest(ctx, "o", "r", 1) },
			path: "/repos/o/r/pulls/1",
		},
		"pull requests that use a branch": {
			read: func(ctx context.Context, url string) any { return client(url).branchUseSkip(ctx, "o", "r", "topic") },
			path: "/repos/o/r/pulls",
		},
		"changed files after a refusal": {
			read: func(ctx context.Context, url string) any { return client(url).changesWorkflowFiles(ctx, "o", "r", 1) },
			path: "/repos/o/r/pulls/1/files",
		},
		"required status checks": {
			read: func(ctx context.Context, url string) any {
				known, _ := client(url).protectionContexts(ctx, "o", "r", "main", map[string]bool{})

				return known
			},
			path: "/repos/o/r/branches/main/protection/required_status_checks",
		},
		"up-to-date rule": {
			read: func(ctx context.Context, url string) any {
				strict, _ := client(url).classicUpToDate(ctx, "o", "r", "main")

				return strict
			},
			path: "/repos/o/r/branches/main/protection/required_status_checks",
		},
		"rulesets": {
			read: func(ctx context.Context, url string) any {
				known, _ := client(url).rulesetContexts(ctx, "o", "r", "main", map[string]bool{})

				return known
			},
			path: "/repos/o/r/rules/branches/main",
		},
		"completed runs": {
			read: func(ctx context.Context, url string) any { return client(url).completedRuns(ctx, "o", "r", "abc") },
			path: "/repos/o/r/actions/runs",
		},
		"run jobs": {
			read: func(ctx context.Context, url string) any { return client(url).runJobs(ctx, "o", "r", run) },
			path: "/repos/o/r/actions/runs/7/jobs",
		},
		"failed step": {
			read: func(ctx context.Context, url string) any {
				step, ok := client(url).failedStep(ctx, "o", "r", 7)

				return []any{step, ok}
			},
			path: "/repos/o/r/actions/jobs/7",
		},
		"a job's run": {
			read: func(ctx context.Context, url string) any {
				id, ok := client(url).workflowRunOf(ctx, "o", "r", 7)

				return []any{id, ok}
			},
			path: "/repos/o/r/actions/jobs/7",
		},
		"dependabot alerts": {
			read: func(ctx context.Context, url string) any {
				alerts, after, err := client(url).readAlertPage(ctx, "o", "r", "")

				return []any{alerts, after, err == nil}
			},
			path: "/repos/o/r/dependabot/alerts",
		},
		"app identity": {
			read: func(ctx context.Context, url string) any {
				_, err := NewAppVerifier(url).Verify(ctx, 1, keyPEM)

				return assert.ErrorIs(t, err, ErrAppUnreachable)
			},
			path: "/app",
		},
		"app manifest": {
			read: func(ctx context.Context, url string) any {
				_, err := NewAppManifests(url).Convert(ctx, "secret-code")

				return assert.ErrorIs(t, err, ErrManifestUnreachable)
			},
			// The code is a credential, so it is not logged.
			path: "/app-manifests/{code}/conversions",
		},
	}
}

func warnings(t *testing.T, read func()) []string {
	t.Helper()

	logs := &bytes.Buffer{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	defer slog.SetDefault(previous)
	read()
	assert.NotContains(t, logs.String(), "secret")

	var found []string
	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "forge reply could not be decoded") {
			found = append(found, line)
		}
	}

	return found
}

func htmlReply(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html")
	_, _ = io.WriteString(w, "<html>secret-body")
	_ = http.NewResponseController(w).Flush()
	_, _ = io.WriteString(w, strings.Repeat("x", 10_000-len("<html>secret-body")))
}

func cutOffReply(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Length", "100")
	_, _ = io.WriteString(w, "<html>")
}

// Not parallel: it swaps the process's logger.
func TestUnreadableReply_AQuietReadWarnsOnce(t *testing.T) {
	html := httptest.NewServer(http.HandlerFunc(htmlReply))
	t.Cleanup(html.Close)
	cutOff := httptest.NewServer(http.HandlerFunc(cutOffReply))
	t.Cleanup(cutOff.Close)
	// Nothing serves port 1, and no test server can be given it (#8538).
	const gone = "http://127.0.0.1:1"

	for name, tc := range quietReads(t) {
		t.Run(name, func(t *testing.T) {
			var got any
			lines := warnings(t, func() { got = tc.read(t.Context(), html.URL) })

			require.Len(t, lines, 1)
			method := "GET"
			if name == "app manifest" {
				method = "POST"
			}
			for _, field := range []string{
				"forge=github", "method=" + method, "path=" + tc.path + " ", "status=200",
				"content_type=text/html", "body_length=10000",
			} {
				assert.Contains(t, strings.ReplaceAll(lines[0], `"`, ""), field)
			}

			// What it falls back to is what a missing reply gives.
			var without any
			for _, url := range []string{cutOff.URL, gone} {
				assert.Empty(t, warnings(t, func() { without = tc.read(t.Context(), url) }))
			}
			assert.Equal(t, without, got)
		})
	}
}

// unfinishedRuns asks once per status, so each reply gets its own warning.
func TestUnreadableReply_EachStatusOfTheUnfinishedRunsIsWarnedAbout(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(htmlReply))
	t.Cleanup(srv.Close)

	lines := warnings(t, func() {
		assert.Empty(t, NewClient("secret-token", srv.URL).unfinishedRuns(t.Context(), "o", "r", "abc"))
	})

	assert.Len(t, lines, 2)
}

// The linear history read is the protection rule, then the rulesets.
func TestUnreadableReply_LinearHistoryWarnsForBothReads(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(htmlReply))
	t.Cleanup(srv.Close)

	lines := warnings(t, func() {
		assert.False(t, NewClient("secret-token", srv.URL).linearHistoryRequired(t.Context(), "o", "r", "main"))
	})

	require.Len(t, lines, 2)
	assert.Contains(t, lines[0], "path=/repos/o/r/branches/main/protection ")
	assert.Contains(t, lines[1], "path=/repos/o/r/rules/branches/main ")
}

// GraphQL data that is JSON, of the wrong shape for the second decode.
func TestUnreadableReply_GraphQLDataOfTheWrongShapeWarnsOnce(t *testing.T) {
	repos := []*ghsdk.Repository{{Name: new("r"), Owner: &ghsdk.User{Login: new("o")}}}

	for name, tc := range map[string]struct {
		data string
		read func(ctx context.Context, c *Client) error
	}{
		"token probe": {
			data: `{"viewer":{"repositories":{"nodes":["secret"]}}}`,
			read: func(ctx context.Context, c *Client) error {
				_, _, err := c.probeTokenRepos(ctx)

				return err
			},
		},
		"app probe batch": {
			data: `{"r0":"secret"}`,
			read: func(ctx context.Context, c *Client) error {
				_, _, err := c.probeBatch(ctx, repos)

				return err
			},
		},
		"app probe envelope": {
			data: `["secret"]`,
			read: func(ctx context.Context, c *Client) error {
				_, _, err := c.probeBatch(ctx, repos)

				return err
			},
		},
		"repository batch": {
			data: `{"r0":"secret"}`,
			read: func(ctx context.Context, c *Client) error {
				_, _, err := c.fetchRepoBatches(ctx, repos, nil)

				return err
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			body := `{"data":` + tc.data + `}`
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, body)
			}))
			t.Cleanup(srv.Close)

			lines := warnings(t, func() {
				require.Error(t, tc.read(t.Context(), NewClient("secret-token", srv.URL)))
			})

			require.Len(t, lines, 1)
			assert.Contains(t, lines[0], "method=POST path=/graphql status=200")
		})
	}
}
