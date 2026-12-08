package oauth

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Not parallel: it swaps the process's logger.
func TestUnreadableReply_ASignInReadWarnsOnce(t *testing.T) {
	html := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, "<html>secret-body")
		_ = http.NewResponseController(w).Flush()
		_, _ = io.WriteString(w, strings.Repeat("x", 100_000-len("<html>secret-body")))
	}))
	t.Cleanup(html.Close)
	cutOff := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "100")
		_, _ = io.WriteString(w, "<html>")
	}))
	t.Cleanup(cutOff.Close)
	github := func(url string) *GitHub { return &GitHub{urls: GitHubURLs{API: url}} }

	for name, tc := range map[string]struct {
		read  func(ctx context.Context, url string) error
		forge string
		path  string
	}{
		"github account": {
			read: func(ctx context.Context, url string) error {
				_, err := github(url).readAccount(ctx, "secret-token")

				return err
			},
			forge: "github", path: "/user",
		},
		"github installations": {
			read: func(ctx context.Context, url string) error {
				_, err := github(url).installationsPage(ctx, "secret-token", 1)

				return err
			},
			forge: "github", path: "/user/installations",
		},
		"github installation repositories": {
			read: func(ctx context.Context, url string) error {
				_, err := github(url).installationReposPage(ctx, "secret-token", 42, 1)

				return err
			},
			forge: "github", path: "/user/installations/42/repositories",
		},
		"forgejo account": {
			read: func(ctx context.Context, url string) error {
				_, err := readAccount(ctx, url, "secret-token")

				return err
			},
			forge: "forgejo", path: "/api/v1/user",
		},
		"forgejo version": {
			read: func(ctx context.Context, url string) error {
				_, err := CheckForgejoInstance(ctx, url)

				return err
			},
			forge: "forgejo", path: "/api/v1/version",
		},
	} {
		t.Run(name, func(t *testing.T) {
			logs := &bytes.Buffer{}
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			require.Error(t, tc.read(t.Context(), cutOff.URL))
			assert.NotContains(t, logs.String(), "could not be decoded")

			require.Error(t, tc.read(t.Context(), html.URL))

			assert.Equal(t, 1, strings.Count(logs.String(), "forge reply could not be decoded"), "%s", logs)
			for _, want := range []string{
				"forge=" + tc.forge, "method=GET", "path=" + tc.path + " ", "status=200",
				"content_type=text/html", "body_length=100000",
			} {
				assert.Contains(t, logs.String(), want)
			}
			assert.NotContains(t, logs.String(), "secret")
		})
	}
}
