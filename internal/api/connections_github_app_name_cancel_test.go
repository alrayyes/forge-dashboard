package api_test

import (
	"context"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// cancelWait is the fixed fallback wait in midCallVerifier.Verify. The handler
// passes a detached context (context.WithoutCancel), so ctx.Done never fires
// and the full duration always elapses. It is not a window for a cancel to
// arrive.
const cancelWait = time.Second

// midCallVerifier holds GET /app open until released, then records whether the
// context it was handed had been cancelled by then.
type midCallVerifier struct {
	started chan struct{}
	release chan struct{}
	calls   atomic.Int32
	ctxErr  atomic.Pointer[error]
}

func (m *midCallVerifier) Verify(ctx context.Context, appID int64, _ string) (api.GitHubAppIdentity, error) {
	if m.calls.Add(1) == 1 {
		close(m.started)
	}

	<-m.release

	// The server learns of the client's disconnect through its background
	// read, so wait for the cancellation (or the fixed wait, when the context
	// is detached and never fires) before reading the error.
	select {
	case <-ctx.Done():
	case <-time.After(cancelWait):
	}

	err := ctx.Err()
	m.ctxErr.Store(&err)

	return api.GitHubAppIdentity{ID: appID, Name: "Server App"}, nil
}

func TestGitHubApp_ServerAppName_WhenTheRequestIsCancelledMidLookup_IsStillRecorded(t *testing.T) {
	t.Parallel()

	verifier := &midCallVerifier{started: make(chan struct{}), release: make(chan struct{})}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, serverAppWithKey(verifier))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	ctx, cancel := context.WithCancel(t.Context())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+appURL, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)

	done := make(chan struct{})

	go func() {
		defer close(done)

		resp, doErr := http.DefaultClient.Do(req)
		if doErr == nil {
			_ = resp.Body.Close()
		}
	}()

	<-verifier.started
	cancel()
	<-done
	close(verifier.release)

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, "Server App", got.App.Name, "the answer was kept, not recorded as a failure")
	assert.EqualValues(t, 1, verifier.calls.Load())
	require.NotNil(t, verifier.ctxErr.Load())
	assert.NoError(t, *verifier.ctxErr.Load(), "the lookup outlives its request")
}
