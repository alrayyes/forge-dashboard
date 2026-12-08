package github_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// truncatedServers answer in full, as far as HTTP can tell, with JSON that
// stops partway through.
func truncatedServers(t *testing.T) map[string]string {
	t.Helper()

	urls := map[string]string{}
	for name, chunked := range map[string]bool{"with its length": false, "chunked": true} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `[{"name":`)
			if chunked {
				w.(http.Flusher).Flush() //nolint:forcetypeassert // httptest's writer flushes
			}
		}))
		t.Cleanup(srv.Close)
		urls[name] = srv.URL
	}

	return urls
}

// brokenServers drop the connection partway through the reply.
func brokenServers(t *testing.T) map[string]string {
	t.Helper()

	urls := map[string]string{}
	for name, head := range map[string]string{
		"short of its length": "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n[{\"name\":",
		"mid-chunk":           "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\n[{\"name\":\r\n",
		// Nothing says where this one ends, so a drop looks like its end.
		"ended by the close alone": "HTTP/1.0 200 OK\r\n\r\n[{\"name\":",
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// An unread request would make the close a reset before the reply.
			_, _ = io.Copy(io.Discard, r.Body)
			conn, buf, err := w.(http.Hijacker).Hijack() //nolint:forcetypeassert // httptest's writer hijacks
			if err != nil {
				return
			}
			_, _ = buf.WriteString(head)
			_ = buf.Flush()
			_ = conn.Close()
		}))
		t.Cleanup(srv.Close)
		urls[name] = srv.URL
	}

	return urls
}

func TestFetch_AWholeRESTBodyWithTruncatedJSONIsUnknown(t *testing.T) {
	t.Parallel()

	for name, url := range truncatedServers(t) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			res := github.NewClient("", "someone", url).Fetch(t.Context())

			require.False(t, res.Health.Reachable)
			assert.Equal(t, dashboard.ForgeErrorUnknown, res.Health.ErrorKind)
		})
	}
}

func TestFetch_ARESTBodyDroppedMidwayStaysAReset(t *testing.T) {
	t.Parallel()

	for name, url := range brokenServers(t) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			res := github.NewClient("", "someone", url).Fetch(t.Context())

			assert.Equal(t, dashboard.ForgeErrorUnreachable, res.Health.ErrorKind)
			require.NotNil(t, res.Failed)
			assert.Equal(t, dashboard.FaultReset, res.Failed.Fault)
		})
	}
}

func TestReopenPullRequest_AWholeReplyWithTruncatedJSONIsNoRefusal(t *testing.T) {
	t.Parallel()

	for name, url := range truncatedServers(t) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			err := github.NewClient("token", "", url).ReopenPullRequest(t.Context(), "o", "r", 1)
			require.Error(t, err)

			got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionReopen, err, nil)

			assert.Equal(t, dashboard.ActionUnknown, got.Code)
			assert.NotContains(t, got.Message, "unexpected EOF")
		})
	}
}

func TestUnreadableReply_AWholeReplyWithTruncatedJSONIsWarnedAboutOnce(t *testing.T) {
	url := truncatedServers(t)["chunked"]
	logs := swapLogger(t)

	require.Error(t, github.NewClient("token", "", url).ClosePullRequest(t.Context(), "o", "r", 1))

	lines := undecodedLines(logs)
	require.Len(t, lines, 1)
	assert.Contains(t, lines[0], "body_length=9")
}

// A client with a token reads the forge over GraphQL.
func TestFetch_AWholeGraphQLBodyWithTruncatedJSONIsUnknown(t *testing.T) {
	t.Parallel()

	for name, url := range truncatedServers(t) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			res := github.NewClient("token", "", url).Fetch(t.Context())

			require.False(t, res.Health.Reachable)
			assert.Equal(t, dashboard.ForgeErrorUnknown, res.Health.ErrorKind)
		})
	}
}

func TestFetch_AGraphQLBodyDroppedMidwayStaysAReset(t *testing.T) {
	t.Parallel()

	for name, url := range brokenServers(t) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			res := github.NewClient("token", "", url).Fetch(t.Context())

			assert.Equal(t, dashboard.ForgeErrorUnreachable, res.Health.ErrorKind)
			require.NotNil(t, res.Failed)
			assert.Equal(t, dashboard.FaultReset, res.Failed.Fault)
		})
	}
}

func TestUnreadableReply_AWholeGraphQLReplyWithTruncatedJSONIsWarnedAboutOnce(t *testing.T) {
	url := truncatedServers(t)["chunked"]
	logs := swapLogger(t)

	github.NewClient("token", "", url).Fetch(t.Context())

	lines := undecodedLines(logs)
	require.Len(t, lines, 1)
	assert.Contains(t, lines[0], "path=/graphql ")
	assert.Contains(t, lines[0], "body_length=9")
}
