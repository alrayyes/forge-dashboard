package api_test

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDashboardStream_RequiresASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp, err := testClient(t).Get(srv.URL + "/api/v1/dashboard/stream")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestDashboardStream_NoBackgroundRefreshYet_Returns404(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

// streamSSEEvents reads r until it errs (the response body closing, most
// often) and sends the concatenated "data:" lines of each event — one per
// blank-line-delimited block — to out, closing out when done. Runs in its
// own goroutine, so it deliberately never touches *testing.T: require's
// t.FailNow() only works correctly from the test's own goroutine.
func streamSSEEvents(r *bufio.Reader, out chan<- string) {
	defer close(out)
	var data strings.Builder
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			select {
			case out <- data.String():
			default:
			}
			data.Reset()

			continue
		}
		if after, ok := strings.CutPrefix(line, "data: "); ok {
			data.WriteString(after)
		}
	}
}

func TestDashboardStream_PushesASnapshotWhenAWebhookTriggersARefresh(t *testing.T) {
	t.Parallel()

	srvURL, _, sessionCookie := newTestServerWithCountingSource(t)
	webhookToken, webhookSecret := webhookCredentials(t, srvURL, sessionCookie)

	streamReq, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	streamReq.AddCookie(sessionCookie)
	streamResp, err := testClient(t).Do(streamReq)
	require.NoError(t, err)
	t.Cleanup(func() { _ = streamResp.Body.Close() })
	require.Equal(t, http.StatusOK, streamResp.StatusCode)
	assert.Equal(t, "text/event-stream", streamResp.Header.Get("Content-Type"))

	// countingSource reports how many fetches it has done as RepoCount, which
	// tells the first refresh's snapshot apart from the webhook's.
	stream := bufio.NewReader(streamResp.Body)
	// The first answer is the whole snapshot; each later one is a board event.
	awaitFetch := func(n int, next func() string) {
		for {
			var snap servedBoard
			require.NoError(t, json.Unmarshal([]byte(next()), &snap))
			if len(snap.Forges) == 1 && snap.Forges[0].RepoCount >= n {
				assert.Equal(t, dashboard.ForgeGitHub, snap.Forges[0].Forge)

				return
			}
		}
	}
	awaitFetch(1, func() string { return awaitSnapshot(t, stream) })

	body := []byte(`{"action":"opened"}`)
	webhookReq, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+webhookToken, strings.NewReader(string(body)))
	require.NoError(t, err)
	webhookReq.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, webhookSecret))
	webhookResp, err := testClient(t).Do(webhookReq)
	require.NoError(t, err)
	defer func() { _ = webhookResp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, webhookResp.StatusCode)

	awaitFetch(2, func() string { return awaitNamed(t, stream, "board") })
}

func TestDashboardStream_ClosesWhenTheClientDisconnects(t *testing.T) {
	t.Parallel()

	srvURL, _, sessionCookie := newTestServerWithCountingSource(t)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode)

	// The real assertion here is that closing the body doesn't hang or
	// panic the handler's goroutine — there's nothing further to observe
	// black-box, since the handler's own cleanup happens server-side.
	assert.NoError(t, resp.Body.Close())
}

// awaitNamed reads the stream up to the end of its next event named name,
// returns its data, and fails if that takes longer than pollBudget.
func awaitNamed(t *testing.T, r *bufio.Reader, name string) string {
	t.Helper()

	got := make(chan error, 1)
	var data strings.Builder
	go func() {
		var event string
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				got <- err

				return
			}
			line = strings.TrimRight(line, "\r\n")
			switch {
			case line == "" && event == name:
				got <- nil

				return
			case line == "":
				event = ""
				data.Reset()
			case strings.HasPrefix(line, "event: "):
				event = strings.TrimPrefix(line, "event: ")
			case strings.HasPrefix(line, "data: "):
				data.WriteString(strings.TrimPrefix(line, "data: "))
			}
		}
	}()
	select {
	case err := <-got:
		require.NoError(t, err, "the stream ended before the awaited event")
	case <-time.After(pollBudget):
		t.Fatalf("the stream sent no %s event", name)
	}

	return data.String()
}

// awaitSnapshot reads the stream up to the end of its next snapshot, the one
// event without a name, returns its data, and fails if that takes longer than pollBudget. The
// caller must close the body in a cleanup, or the read outlives the failure.
func awaitSnapshot(t *testing.T, r *bufio.Reader) string {
	t.Helper()

	got := make(chan error, 1)
	var snapshot strings.Builder
	go func() {
		named, data := false, false
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				got <- err

				return
			}
			line = strings.TrimRight(line, "\r\n")
			switch {
			case line == "" && data && !named:
				got <- nil

				return
			case line == "":
				named, data = false, false
				snapshot.Reset()
			case strings.HasPrefix(line, "event: "):
				named = true
			case strings.HasPrefix(line, "data: "):
				data = true
				snapshot.WriteString(strings.TrimPrefix(line, "data: "))
			}
		}
	}()
	select {
	case err := <-got:
		require.NoError(t, err, "the stream ended before the awaited snapshot")
	case <-time.After(pollBudget):
		t.Fatal("the stream sent no snapshot")
	}

	return snapshot.String()
}

// Shutdown waits for in-flight requests, and an open stream never ends on its
// own, so stopping the streams has to end it for real, with a stream that was
// already open and with one that opens afterwards.
func TestDashboardStream_EndsWhenTheDrainStopsStreams(t *testing.T) {
	t.Parallel()

	drain := &api.Drain{}
	srvURL, sessionCookie, _ := newTestServerWithDrain(t, &countingSource{calls: &atomic.Int64{}}, func(_ time.Duration, f func()) func() bool { return time.AfterFunc(time.Millisecond, f).Stop }, drain)
	// open starts a stream and reads its first snapshot.
	open := func() *bufio.Reader {
		req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
		require.NoError(t, err)
		req.AddCookie(sessionCookie)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		t.Cleanup(func() { _ = resp.Body.Close() })
		require.Equal(t, http.StatusOK, resp.StatusCode)
		body := bufio.NewReader(resp.Body)
		awaitSnapshot(t, body)

		return body
	}
	// ended returns a channel that yields once the stream ends.
	ended := func(body *bufio.Reader) <-chan error {
		done := make(chan error, 1)
		go func() {
			_, err := io.Copy(io.Discard, body)
			done <- err
		}()

		return done
	}

	stream := open()
	// A board event, from a refresh made after the first one arrived, shows
	// the stream stays open until the drain stops it.
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	payload := `{"action":"opened"}`
	hook, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(payload))
	require.NoError(t, err)
	hook.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(payload), secret))
	hookResp, err := testClient(t).Do(hook)
	require.NoError(t, err)
	require.NoError(t, hookResp.Body.Close())
	require.Equal(t, http.StatusNoContent, hookResp.StatusCode)
	awaitNamed(t, stream, "board")
	before := ended(stream)

	drain.StopStreams()

	select {
	case err := <-before:
		require.NoError(t, err)
	case <-time.After(pollBudget):
		t.Fatal("an open stream outlived StopStreams")
	}
	select {
	case err := <-ended(open()):
		require.NoError(t, err)
	case <-time.After(pollBudget):
		t.Fatal("a stream opened after StopStreams was not ended at once")
	}
}

// The page says "restarting" at once instead of a lost connection, so a stream
// the drain stops gets one named restarting event, and then ends.
func TestDashboardStream_TellsAnOpenStreamItIsRestartingBeforeItEnds(t *testing.T) {
	t.Parallel()

	drain := &api.Drain{}
	srvURL, sessionCookie, _ := newTestServerWithDrain(t, &countingSource{calls: &atomic.Int64{}}, func(_ time.Duration, f func()) func() bool { return time.AfterFunc(time.Millisecond, f).Stop }, drain)
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, http.StatusOK, resp.StatusCode)

	type outcome struct {
		body string
		err  error
	}
	body := bufio.NewReader(resp.Body)
	awaitSnapshot(t, body)
	read := make(chan outcome, 1)
	go func() {
		b, err := io.ReadAll(body)
		read <- outcome{string(b), err}
	}()
	drain.StopStreams()

	select {
	case o := <-read:
		require.NoError(t, o.err)
		assert.True(t, strings.HasSuffix(o.body, "event: restarting\ndata: {\"restarting\":true}\n\n"), o.body)
	case <-time.After(pollBudget):
		t.Fatal("the stream did not end after StopStreams")
	}
}
