package api_test

import (
	"bytes"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A started creation is held in memory, so the number held is bounded: the
// oldest is dropped to make room, and its owner starts again.
func TestGitHubAppManifest_Start_HoldsAtMostThirtyTwoPendingStates(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)

	var states []string
	for range 33 {
		states = append(states, stateOf(t, f.start(t, `{"webhook":false}`).PostURL))
	}

	oldest := f.created(t, f.cookie, "code=c&state="+states[0])  //nolint:bodyclose // the helper closes the body in t.Cleanup
	newest := f.created(t, f.cookie, "code=c&state="+states[32]) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup?error=invalid_state", oldest.Header.Get("Location"))
	assert.Equal(t, "/setup", newest.Header.Get("Location"))
}

// The App is stored and Apply failed: it may already be in effect, so the
// answer must not tell the owner to delete it and start again.
func TestGitHubAppManifest_Created_AFailureToApplyKeepsTheSavedAppAndSaysSo(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	f.runtime.mu.Lock()
	f.runtime.err = errors.New("apply failed")
	f.runtime.mu.Unlock()
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup?error=apply_failed", resp.Header.Get("Location"))

	app, found := f.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(333), app.ID)
}

func TestGitHubAppManifest_Created_AFailureToApplyOnTheSettingsPageReturnsThere(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	f.runtime.mu.Lock()
	f.runtime.err = errors.New("apply failed")
	f.runtime.mu.Unlock()
	state := stateOf(t, f.start(t, `{"webhook":false,"returnTo":"settings"}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/settings.html?error=apply_failed&forge=github#connections", resp.Header.Get("Location"))
}

// The App exists on GitHub and the board could not store it: nothing is saved
// and nothing is applied, which is the one case where starting again is right.
func TestGitHubAppManifest_Created_AFailureToSaveStoresAndAppliesNothing(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	_, err := f.db.ExecContext(t.Context(), `DROP TABLE github_app`)
	require.NoError(t, err)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup?error=save_failed", resp.Header.Get("Location"))
	assert.Equal(t, 0, f.runtime.callCount())
}

// Many replays of one state at once: exactly one gets through.
func TestGitHubAppManifest_Created_ConcurrentReplaysOfAStateExchangeOnce(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, f.srv+createdURL+"?code=c&state="+state, nil)
			if !assert.NoError(t, err) {
				return
			}
			req.AddCookie(f.cookie)
			client := testClient(t)
			client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

			resp, err := client.Do(req)
			if assert.NoError(t, err) {
				_ = resp.Body.Close()
			}
		})
	}
	wg.Wait()

	assert.Len(t, f.creator.convertCalls(), 1)
}

// logBuffer collects what the process logs while a test runs.
type logBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *logBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	n, err := l.buf.Write(p)
	if err != nil {
		return n, fmt.Errorf("buffer log: %w", err)
	}

	return n, nil
}

func (l *logBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()

	return l.buf.String()
}

// Not parallel on purpose: it swaps the process-wide default logger, and a
// parallel test would log into the buffer or lose its own output. Tests that
// call t.Parallel wait until the serial ones finish, so nothing else runs.
func TestGitHubAppManifest_Created_NeverLogsACodeASecretOrAState(t *testing.T) {
	cases := []struct {
		name  string
		start string
		prep  func(f manifestFixture)
	}{
		{"it worked", `{"webhook":true}`, func(manifestFixture) {}},
		{"the exchange failed", `{"webhook":false}`, func(f manifestFixture) {
			f.creator.convertErr = errors.New("GitHub said no to THE-CODE")
		}},
		{"the webhook could not be set", `{"webhook":true}`, func(f manifestFixture) {
			f.creator.hookErr = errors.New("refused for MADE-PRIVATE-KEY")
		}},
		{"the save failed", `{"webhook":true}`, func(f manifestFixture) {
			_, err := f.db.ExecContext(t.Context(), `DROP TABLE github_app`)
			require.NoError(t, err)
		}},
		{"the apply failed", `{"webhook":true}`, func(f manifestFixture) {
			f.runtime.mu.Lock()
			f.runtime.err = errors.New("apply failed")
			f.runtime.mu.Unlock()
		}},
	}

	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			logs := &logBuffer{}
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
			t.Cleanup(func() { slog.SetDefault(previous) })

			f := newManifestFixture(t, boardOrigin)
			tc.prep(f)
			state := stateOf(t, f.start(t, tc.start).PostURL)
			code := "THE-CODE-" + strconv.Itoa(i)

			resp := f.created(t, f.cookie, "code="+code+"&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup
			require.Equal(t, http.StatusSeeOther, resp.StatusCode)

			_, boardSecret := storedWebhookCredentials(t, f.srv)

			out := logs.String()
			for _, secret := range []string{code, "THE-CODE", state, "MADE-CLIENT-SECRET", "MADE-PRIVATE-KEY", "GITHUB-MADE-HOOK-SECRET", boardSecret} {
				assert.NotContains(t, out, secret)
			}
		})
	}
}
