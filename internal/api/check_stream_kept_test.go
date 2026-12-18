package api_test

import (
	"bufio"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const keptStreamID = "5e1c0a7d-93b4-4c1f-8a52-7d6e0b3f9a11"

const watchKeptPR = `{"streamId":"` + keptStreamID + `","subjects":[{"kind":"pull_request","forge":"github","fullName":"` + keptChecksRepo + `","number":5}]}`

// keptStream is an open dashboard stream next to the kept-checks fixture.
type keptStream struct {
	*keptChecksFixture
	events chan sseEvent
}

func openKeptStream(t *testing.T) *keptStream {
	t.Helper()
	f := newKeptChecksFixture(t)
	req, err := http.NewRequest(http.MethodGet, f.srvURL+"/api/v1/dashboard/stream?sid="+keptStreamID, nil)
	require.NoError(t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, http.StatusOK, resp.StatusCode)
	events := make(chan sseEvent, 16)
	go readNamedEvents(bufio.NewReader(resp.Body), events)

	return &keptStream{keptChecksFixture: f, events: events}
}

// watch posts body and answers the run events of the listing it brings.
func (s *keptStream) watch(t *testing.T, body string) []map[string]any {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, s.srvURL+"/api/v1/dashboard/stream/watch", strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(s.cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	feed := &checkFeed{events: s.events}

	return feed.nextListing(t)
}

func TestCheckStream_WatchingAfterAGoodKeptCopyListsNothingFromTheForge(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)
	s.get(false)

	events := s.watch(t, watchKeptPR)

	require.NotEmpty(t, events)
	assert.Equal(t, "test", events[0]["checks"].([]any)[0].(map[string]any)["name"])
	assert.EqualValues(t, 1, s.source.listed.Load(), "the open must not read the forge again")
}

func TestCheckStream_WatchingAfterADeliveryListsFromTheForge(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)
	s.get(false)
	time.Sleep(2 * time.Millisecond)
	s.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)

	s.watch(t, watchKeptPR)

	assert.EqualValues(t, 2, s.source.listed.Load())
}

func TestCheckStream_ARefreshListsFromTheForgeEvenWithAGoodKeptCopy(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)
	s.get(false)

	s.watch(t, strings.Replace(watchKeptPR, `"subjects"`, `"refresh":true,"subjects"`, 1))

	assert.EqualValues(t, 2, s.source.listed.Load())
}

func TestCheckStream_WatchingWithNoKeptCopyListsFromTheForge(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)

	s.watch(t, watchKeptPR)

	assert.EqualValues(t, 1, s.source.listed.Load())
}
