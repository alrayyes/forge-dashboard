package github_test

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func swapLogger(t *testing.T) *bytes.Buffer {
	t.Helper()

	logs := &bytes.Buffer{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	return logs
}

func undecodedLines(logs *bytes.Buffer) []string {
	var lines []string
	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "forge reply could not be decoded") {
			lines = append(lines, line)
		}
	}

	return lines
}

// bigHTMLServer answers in chunks, with a body longer than a decoder reads
// before it gives up.
func bigHTMLServer(t *testing.T) string {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, "<html>secret-body")
		_ = http.NewResponseController(w).Flush()
		_, _ = io.WriteString(w, strings.Repeat("x", 100_000-len("<html>secret-body")))
	}))
	t.Cleanup(srv.Close)

	return srv.URL
}

func assertOneWarning(t *testing.T, logs *bytes.Buffer, method, path string) {
	t.Helper()

	lines := undecodedLines(logs)
	require.Len(t, lines, 1, "%s", logs)
	for _, want := range []string{
		"level=WARN", "forge=github", "method=" + method, "path=" + path + " ",
		"status=200", "content_type=text/html", "body_length=100000",
	} {
		assert.Contains(t, lines[0], want)
	}
	for _, secret := range []string{"secret-token", "secret-body", "invalid character", "?"} {
		assert.NotContains(t, lines[0], secret)
	}
}

// Not parallel: these swap the process's logger.
func TestUnreadableReply_RESTRefreshIsWarnedAbout(t *testing.T) {
	url := bigHTMLServer(t)
	logs := swapLogger(t)

	github.NewClient("", "someone", url).Fetch(t.Context())

	assertOneWarning(t, logs, "GET", "/users/someone/repos")
}

func TestUnreadableReply_RESTActionIsWarnedAbout(t *testing.T) {
	url := bigHTMLServer(t)
	logs := swapLogger(t)

	require.Error(t, github.NewClient("secret-token", "", url).ClosePullRequest(t.Context(), "o", "r", 1))

	assertOneWarning(t, logs, "PATCH", "/repos/o/r/pulls/1")
}

func TestUnreadableReply_GraphQLRefreshIsWarnedAbout(t *testing.T) {
	url := bigHTMLServer(t)
	logs := swapLogger(t)

	github.NewClient("secret-token", "", url).Fetch(t.Context())

	assertOneWarning(t, logs, "POST", "/graphql")
}

func TestUnreadableReply_ACutOffReplyOrNoneIsNotWarnedAbout(t *testing.T) {
	cutOff := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "100")
		_, _ = io.WriteString(w, `{"a":`)
	}))
	t.Cleanup(cutOff.Close)
	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()
	logs := swapLogger(t)

	for _, url := range []string{cutOff.URL, gone.URL} {
		github.NewClient("", "someone", url).Fetch(t.Context())
		github.NewClient("token", "", url).Fetch(t.Context())
	}

	assert.Empty(t, undecodedLines(logs))
}

// Each constructor builds its own transport, and the length comes from it.
func TestUnreadableReply_ASignedInClientSaysHowLongTheReplyWas(t *testing.T) {
	url := bigHTMLServer(t)
	logs := swapLogger(t)
	client := github.NewBearerClient(func() (string, error) { return "secret-token", nil }, "octocat", url)

	require.Error(t, client.ClosePullRequest(t.Context(), "o", "r", 1))

	assertOneWarning(t, logs, "PATCH", "/repos/o/r/pulls/1")
}

func TestUnreadableReply_AnAppClientSaysHowLongTheReplyWas(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/access_tokens") {
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"token":"secret-token","expires_at":"2099-01-01T00:00:00Z"}`)

			return
		}
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, "<html>secret-body")
		_ = http.NewResponseController(w).Flush()
		_, _ = io.WriteString(w, strings.Repeat("x", 100_000-len("<html>secret-body")))
	}))
	t.Cleanup(srv.Close)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)
	logs := swapLogger(t)

	require.Error(t, client.ClosePullRequest(t.Context(), "o", "r", 1))

	assertOneWarning(t, logs, "PATCH", "/repos/o/r/pulls/1")
}

// Comments can go out through a client of their own, as a person.
func TestUnreadableReply_ACommentSentAsAPersonSaysHowLongTheReplyWas(t *testing.T) {
	url := bigHTMLServer(t)

	for name, as := range map[string]func(*github.Client){
		"with a comment token": func(c *github.Client) { c.SetCommentToken("secret-token") },
		"as the linked user": func(c *github.Client) {
			c.SetCommandBearer(func() (string, error) { return "secret-token", nil })
		},
	} {
		t.Run(name, func(t *testing.T) {
			client := github.NewBearerClient(func() (string, error) { return "secret-token", nil }, "octocat", url)
			as(client)
			logs := swapLogger(t)

			require.Error(t, client.CommentPullRequest(t.Context(), "o", "r", 1, "@dependabot rebase"))

			assertOneWarning(t, logs, "POST", "/repos/o/r/issues/1/comments")
		})
	}
}
