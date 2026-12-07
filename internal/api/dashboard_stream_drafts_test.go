package api_test

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// flippingSource lists one pull request that is a draft until ready is set.
type flippingSource struct {
	calls *atomic.Int64
	ready *atomic.Bool
}

func (s *flippingSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *flippingSource) Fetch(_ context.Context) dashboard.Result {
	s.calls.Add(1)

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, Title: "t", Draft: !s.ready.Load()}},
	}
}

func TestDashboardStream_ADraftFlippingToReadyAndBackFollowsTheConnectionsFilter(t *testing.T) {
	t.Parallel()

	src := &flippingSource{calls: &atomic.Int64{}, ready: &atomic.Bool{}}
	srvURL, sessionCookie := newTestServerWithSource(t, src)
	require.Eventually(t, func() bool { return src.calls.Load() >= 1 }, time.Second, 5*time.Millisecond)
	webhookToken, webhookSecret := webhookCredentials(t, srvURL, sessionCookie)

	// No includeDrafts: the draft is left out of this connection's board.
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)

	nextSubject := func() (removed bool) {
		t.Helper()
		deadline := time.After(pollBudget)
		for {
			select {
			case ev, ok := <-events:
				require.True(t, ok, "stream closed")
				if ev.name != "subject" {
					continue
				}
				var got struct {
					Removed bool `json:"removed"`
					Number  int  `json:"number"`
				}
				require.NoError(t, json.Unmarshal([]byte(ev.data), &got))
				assert.Equal(t, 1, got.Number)

				return got.Removed
			case <-deadline:
				t.Fatal("no subject event")

				return false
			}
		}
	}
	deliver := func() {
		t.Helper()
		body := []byte(`{"action":"edited"}`)
		hook, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+webhookToken, strings.NewReader(string(body)))
		require.NoError(t, err)
		hook.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, webhookSecret))
		hookResp, err := testClient(t).Do(hook)
		require.NoError(t, err)
		_ = hookResp.Body.Close()
	}

	src.ready.Store(true)
	deliver()
	assert.False(t, nextSubject(), "the pull request that turned ready arrives as a subject")

	src.ready.Store(false)
	deliver()
	assert.True(t, nextSubject(), "and leaves again as removed when it is back to draft")
}

// flushHook runs hook before the first flush, which is the one that sends a
// stream's headers.
type flushHook struct {
	http.ResponseWriter
	once sync.Once
	hook func()
}

func (f *flushHook) Flush() {
	f.once.Do(f.hook)
	f.ResponseWriter.(http.Flusher).Flush()
}

// A client may act as soon as it sees the stream open, so the snapshot the
// stream starts from has to be read by then. A change that lands after it is
// owed a subject event, not folded silently into the first snapshot.
func TestDashboardStream_AChangeAfterTheStreamOpensArrivesAsASubject(t *testing.T) {
	t.Parallel()

	src := &flippingSource{calls: &atomic.Int64{}, ready: &atomic.Bool{}}
	var service *dashboard.Service
	wrap := func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/v1/dashboard/stream" {
				w = &flushHook{ResponseWriter: w, hook: func() {
					src.ready.Store(true)
					service.RefreshNow(context.Background())
				}}
			}
			next.ServeHTTP(w, r)
		})
	}
	srvURL, sessionCookie, service := newTestServerWrapped(t, src,
		func(_ time.Duration, f func()) func() bool { return time.AfterFunc(time.Millisecond, f).Stop },
		&api.Drain{}, wrap)
	service.WaitFirstRefresh(t.Context(), pollBudget)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)

	deadline := time.After(pollBudget)
	for {
		select {
		case ev, ok := <-events:
			require.True(t, ok, "stream closed")
			if ev.name == "subject" {
				return
			}
		case <-deadline:
			t.Fatal("no subject event")
		}
	}
}
