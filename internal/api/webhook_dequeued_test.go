package api_test

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// queuedPullSource is shownRepoCountingSource with o/r#7 waiting in the queue.
type queuedPullSource struct{ shownRepoCountingSource }

func (s *queuedPullSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.shownRepoCountingSource.Fetch(ctx)
	res.PullRequests = []dashboard.PullRequest{{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 7, HeadSHA: "aaa", MergeQueue: true,
		MergeQueuePlace: &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 1},
	}}

	return res
}

func queuePlaces(t *testing.T, srvURL string, sessionCookie *http.Cookie) []*dashboard.MergeQueuePlace {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	var body struct {
		PullRequests []dashboard.PullRequest `json:"pullRequests"`
	}
	require.NoError(t, readJSON(resp, &body))

	var places []*dashboard.MergeQueuePlace
	for _, pr := range body.PullRequests {
		places = append(places, pr.MergeQueuePlace)
	}

	return places
}

func TestGitHubWebhook_ASignedDequeuedDelivery_SaysWhyThePullRequestLeft(t *testing.T) {
	t.Parallel()

	timers := &heldTimers{}
	source := &queuedPullSource{shownRepoCountingSource{repoCountingSource{fetchCalls: &atomic.Int64{}}}}
	srvURL, sessionCookie := newTestServerWithDebounceTimer(t, source, timers.After)
	require.Eventually(t, func() bool { return len(queuePlaces(t, srvURL, sessionCookie)) == 1 }, pollBudget, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	body := `{"action":"dequeued","reason":"CI_FAILURE","sender":{"login":"hubot"},` +
		`"pull_request":{"number":7,"head":{"sha":"aaa"}},` +
		`"repository":{"full_name":"o/r","name":"r","default_branch":"main","owner":{"login":"o"}}}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-GitHub-Event", "pull_request")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	want := (&dashboard.MergeQueuePlace{State: dashboard.MergeQueueDropped, Reason: dashboard.MergeQueueChecksFailed}).Explained()
	assert.EventuallyWithT(t, func(c *assert.CollectT) {
		assert.Equal(c, []*dashboard.MergeQueuePlace{want}, queuePlaces(t, srvURL, sessionCookie))
	}, pollBudget, 5*time.Millisecond)
}
