package github_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func repoImageClient(t *testing.T, handler http.HandlerFunc) (*github.Client, func() *http.Request) {
	t.Helper()
	var mu sync.Mutex
	var last *http.Request
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		last = r
		mu.Unlock()
		handler(w, r)
	}))
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL), func() *http.Request {
		mu.Lock()
		defer mu.Unlock()

		return last
	}
}

func TestReadRepoImage_AsksTheContentsAPIForTheRawFileWithTheToken(t *testing.T) {
	t.Parallel()
	client, last := repoImageClient(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("PNGDATA"))
	})

	got, err := client.ReadRepoImage(t.Context(), "octo", "repo", "abc123", "docs/a b.png", 100)

	require.NoError(t, err)
	assert.Equal(t, []byte("PNGDATA"), got)
	req := last()
	assert.Equal(t, "/repos/octo/repo/contents/docs/a b.png", req.URL.Path)
	assert.Equal(t, "ref=abc123", req.URL.RawQuery)
	assert.Equal(t, "application/vnd.github.raw+json", req.Header.Get("Accept"))
	assert.Equal(t, "Bearer test-token", req.Header.Get("Authorization"))
}

func TestReadRepoImage_RefusesABodyOverTheLimit(t *testing.T) {
	t.Parallel()
	client, _ := repoImageClient(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(make([]byte, 50))
	})

	_, err := client.ReadRepoImage(t.Context(), "octo", "repo", "main", "a.png", 10)

	assert.ErrorIs(t, err, dashboard.ErrRepoFileTooLarge)
}

// stalledAfter sends the head of a response, then holds the stream open until
// the client leaves or the test ends: a reader that tries for more than it
// needs blocks here instead of returning.
func stalledAfter(t *testing.T, head func(http.ResponseWriter)) http.HandlerFunc {
	t.Helper()
	stop := make(chan struct{})
	t.Cleanup(func() { close(stop) })

	return func(w http.ResponseWriter, r *http.Request) {
		head(w)
		w.(http.Flusher).Flush()
		select {
		case <-r.Context().Done():
		case <-stop:
		}
	}
}

// A body that says it is too big is refused from its header, before a byte of
// it is read.
func TestReadRepoImage_RefusesADeclaredSizeOverTheLimitWithoutReadingTheBody(t *testing.T) {
	t.Parallel()
	client, _ := repoImageClient(t, stalledAfter(t, func(w http.ResponseWriter) {
		w.Header().Set("Content-Length", "1048576")
		w.WriteHeader(http.StatusOK)
	}))
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	_, err := client.ReadRepoImage(ctx, "octo", "repo", "main", "a.png", 10)

	assert.ErrorIs(t, err, dashboard.ErrRepoFileTooLarge)
}

// With no length declared, the read stops one byte past the limit instead of
// buffering a stream that never ends.
func TestReadRepoImage_StopsReadingOnePastTheLimitOfAnUndeclaredStream(t *testing.T) {
	t.Parallel()
	client, _ := repoImageClient(t, stalledAfter(t, func(w http.ResponseWriter) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(make([]byte, 64))
	}))
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	_, err := client.ReadRepoImage(ctx, "octo", "repo", "main", "a.png", 10)

	assert.ErrorIs(t, err, dashboard.ErrRepoFileTooLarge)
}

func TestReadRepoImage_DoesNotFollowARedirect(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	elsewhere := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		_, _ = w.Write([]byte("LEAK"))
	}))
	t.Cleanup(elsewhere.Close)
	client, _ := repoImageClient(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL, http.StatusFound)
	})

	_, err := client.ReadRepoImage(t.Context(), "octo", "repo", "main", "a.png", 100)

	require.Error(t, err)
	assert.Zero(t, hits.Load())
}

func TestReadRepoImage_ANotFoundIsClassifiedSoAnotherInstallationIsTried(t *testing.T) {
	t.Parallel()
	client, _ := repoImageClient(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	})

	_, err := client.ReadRepoImage(t.Context(), "octo", "repo", "main", "a.png", 100)

	var ce *dashboard.ClientError
	require.ErrorAs(t, err, &ce)
	assert.Equal(t, dashboard.ForgeErrorNotFound, ce.Kind)
}
