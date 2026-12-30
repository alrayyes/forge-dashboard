package api_test

import (
	"bufio"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// quietWait is how long a stream is watched for an event that must not come.
const quietWait = 500 * time.Millisecond

type needsYouStream struct {
	t      *testing.T
	events chan namedEvent
}

// openNeedsYouStream opens the dashboard stream and reads past the whole
// snapshot and whatever the first background reads have to say.
func openNeedsYouStream(t *testing.T, srvURL string, cookie *http.Cookie) *needsYouStream {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	s := &needsYouStream{t: t, events: make(chan namedEvent, 64)}
	go streamNamedEvents(bufio.NewReader(resp.Body), s.events)
	select {
	case <-s.events:
	case <-time.After(pollBudget):
		t.Fatal("no snapshot")
	}
	s.said()

	return s
}

// said reports whether a needsYou event arrives before the stream goes quiet.
func (s *needsYouStream) said() bool {
	s.t.Helper()

	return s.saidNamed("needsYou")
}

// saidNamed reports whether an event of this name arrives before the stream
// goes quiet.
func (s *needsYouStream) saidNamed(name string) bool {
	s.t.Helper()
	said := false
	for {
		select {
		case ev, ok := <-s.events:
			require.True(s.t, ok, "stream closed")
			said = said || ev.name == name
		case <-time.After(quietWait):
			return said
		}
	}
}

func refreshNeedsYou(t *testing.T, srvURL string, cookie *http.Cookie) {
	t.Helper()
	status, _, body := doMirrors(t, http.MethodPost, srvURL, "/api/v1/needs-you/refresh", cookie, "", "")
	require.Equal(t, http.StatusNoContent, status, body)
}

func TestDashboardStream_APushMirrorFailureSaysNeedsYouOnceEachWay(t *testing.T) {
	t.Parallel()
	src := newMirrorSource()
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src)
	refreshNeedsYou(t, srvURL, cookie)
	stream := openNeedsYouStream(t, srvURL, cookie)
	set := func(states ...dashboard.PushMirrorState) {
		src.mu.Lock()
		defer src.mu.Unlock()
		src.states = states
	}

	set(failingMirror())
	refreshNeedsYou(t, srvURL, cookie)
	assert.True(t, stream.said(), "a new failure")

	refreshNeedsYou(t, srvURL, cookie)
	assert.False(t, stream.said(), "a read that found nothing new")
	status, _, _ := doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	require.Equal(t, http.StatusOK, status)
	assert.False(t, stream.said(), "the client reading the list again")

	set()
	refreshNeedsYou(t, srvURL, cookie)
	assert.True(t, stream.said(), "a resolved failure")
}

func TestDashboardStream_AVulnerabilityReportSaysNeedsYouAsItComesAndGoes(t *testing.T) {
	t.Parallel()
	source := &needsYouSource{forge: dashboard.ForgeGitHub}
	source.set(true, nil)
	s := newNeedsYouServerOver(t, source)
	refreshNeedsYou(t, s.url, s.cookie)
	stream := openNeedsYouStream(t, s.url, s.cookie)

	source.set(false, nil)
	refreshNeedsYou(t, s.url, s.cookie)
	assert.True(t, stream.said(), "a new report")

	source.set(true, nil)
	refreshNeedsYou(t, s.url, s.cookie)
	assert.True(t, stream.said(), "a report that went")
}

func TestDashboardStream_AStoredAccessChangeSaysNeedsYouAsItComesAndGoes(t *testing.T) {
	t.Parallel()
	var store *settings.Store
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, newMirrorSource(),
		func(d *api.Deps) { store = d.SettingsStore })
	refreshNeedsYou(t, srvURL, cookie)
	stream := openNeedsYouStream(t, srvURL, cookie)
	change := dashboard.AccessChange{
		ID: "demo-change", Forge: dashboard.ForgeForgejo, Repo: "o/r", Kind: dashboard.AccessDeployKey,
		Subject: "demo key", At: time.Now(), URL: "https://git.example/o/r/settings/keys",
	}

	require.NoError(t, store.RecordAccessChange(t.Context(), change))
	refreshNeedsYou(t, srvURL, cookie)
	assert.True(t, stream.said(), "a new change")

	refreshNeedsYou(t, srvURL, cookie)
	assert.False(t, stream.said(), "nothing new")

	require.NoError(t, store.RemoveAccessChange(t.Context(), change.ID))
	refreshNeedsYou(t, srvURL, cookie)
	assert.True(t, stream.said(), "a change that went")
}
