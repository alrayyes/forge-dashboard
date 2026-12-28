package api_test

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// titledSource lists one pull request whose title is the number of the fetch,
// so each webhook-triggered refresh changes exactly that subject.
type titledSource struct{ calls *atomic.Int64 }

func (s *titledSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *titledSource) Fetch(_ context.Context) dashboard.Result {
	n := s.calls.Add(1)
	title := "fetch " + strconv.FormatInt(n, 10)

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, Title: title}},
	}
}

type namedEvent struct{ name, data string }

func streamNamedEvents(r *bufio.Reader, out chan<- namedEvent) {
	defer close(out)
	var ev namedEvent
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			out <- ev
			ev = namedEvent{}

			continue
		}
		if after, ok := strings.CutPrefix(line, "event: "); ok {
			ev.name = after
		}
		if after, ok := strings.CutPrefix(line, "data: "); ok {
			ev.data += after
		}
	}
}

func TestDashboardStream_SendsTheWholeSnapshotOnlyFirstThenOneMessagePerChangedSubject(t *testing.T) {
	t.Parallel()

	calls := &atomic.Int64{}
	srvURL, sessionCookie := newTestServerWithSource(t, &titledSource{calls: calls})
	require.Eventually(t, func() bool { return calls.Load() >= 1 }, pollBudget, 5*time.Millisecond)
	webhookToken, webhookSecret := webhookCredentials(t, srvURL, sessionCookie)
	// A read of the dashboard holds until the first refresh is in, so the
	// stream's first snapshot has the pull request.
	// It also waits for the Needs you count, which would otherwise arrive on
	// the stream as a board message of its own.
	require.Eventually(t, func() bool {
		_, counted := needsYouOf(fetchDashboardWith(t, srvURL, sessionCookie, ""))

		return counted
	}, pollBudget, 10*time.Millisecond)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)

	next := func() namedEvent {
		t.Helper()
		select {
		case ev, ok := <-events:
			require.True(t, ok, "stream closed")

			return ev
		case <-time.After(pollBudget):
			t.Fatal("no event")

			return namedEvent{}
		}
	}

	first := next()
	assert.Empty(t, first.name, "the whole snapshot comes first, as a default message")
	var snap struct {
		PullRequests []struct{ Title string } `json:"pullRequests"`
	}
	require.NoError(t, json.Unmarshal([]byte(first.data), &snap))
	require.Len(t, snap.PullRequests, 1)

	body := []byte(`{"action":"opened"}`)
	hook, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+webhookToken, strings.NewReader(string(body)))
	require.NoError(t, err)
	hook.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, webhookSecret))
	hookResp, err := testClient(t).Do(hook)
	require.NoError(t, err)
	_ = hookResp.Body.Close()

	// No whole snapshot follows the first: the next thing on the stream is the
	// changed subject.
	subject := next()
	require.Equal(t, "subject", subject.name)
	var got struct {
		Kind        string `json:"kind"`
		Repo        string `json:"repo"`
		Number      int    `json:"number"`
		Removed     bool   `json:"removed"`
		PullRequest struct {
			Title string `json:"title"`
		} `json:"pullRequest"`
	}
	require.NoError(t, json.Unmarshal([]byte(subject.data), &got))
	assert.Equal(t, "pullRequest", got.Kind)
	assert.Equal(t, "o/r", got.Repo)
	assert.Equal(t, 1, got.Number)
	assert.False(t, got.Removed)
	assert.NotEqual(t, snap.PullRequests[0].Title, got.PullRequest.Title)
}
