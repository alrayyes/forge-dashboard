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

const targetedRepo = "alrayyes/tempus-fugit"

// targetedSource holds pull request 1 on the board and answers questions about
// single pull requests, counting them apart from whole-repository fetches.
type targetedSource struct {
	*repoCountingSource

	asked atomic.Int64
}

func (s *targetedSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.repoCountingSource.Fetch(ctx)
	res.Repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: targetedRepo, HasWebhook: true}}
	res.PullRequests = []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: targetedRepo, Number: 1}}

	return res
}

func (s *targetedSource) RefreshPending(_ context.Context, refs []dashboard.PullRequestRef) (dashboard.PendingResult, error) {
	s.asked.Add(1)
	var out dashboard.PendingResult
	for _, ref := range refs {
		out.Pulls = append(out.Pulls, dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: ref.FullName, Number: ref.Number})
	}

	return out, nil
}

// deliverReview posts a GitHub review delivery for pull request number.
func deliverReview(t *testing.T, srvURL, token, secret string, number string) {
	t.Helper()

	body := []byte(`{"action":"submitted","review":{"state":"approved"},"pull_request":{"number":` + number + `},"repository":{"full_name":"` + targetedRepo + `","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	req.Header.Set("X-GitHub-Event", "pull_request_review")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func newTargetedServer(t *testing.T) (*targetedSource, string, string, string) {
	t.Helper()

	source := &targetedSource{repoCountingSource: &repoCountingSource{fetchCalls: &atomic.Int64{}}}
	srvURL, sessionCookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, time.Second, 5*time.Millisecond, "the board holds the pull request")
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	return source, srvURL, token, secret
}

func TestGitHubWebhook_ReviewOfAPullRequestOnTheBoard_AsksAboutThatPullRequestFirst(t *testing.T) {
	t.Parallel()
	source, srvURL, token, secret := newTargetedServer(t)

	deliverReview(t, srvURL, token, secret, "1")

	require.Eventually(t, func() bool { return source.asked.Load() >= 1 }, time.Second, 10*time.Millisecond)
	assert.Zero(t, source.repoFetchCallCount(targetedRepo), "the whole repository is not fetched")
}

func TestGitHubWebhook_ReviewOfAPullRequestNotOnTheBoard_FallsBackToTheWholeRepository(t *testing.T) {
	t.Parallel()
	source, srvURL, token, secret := newTargetedServer(t)

	deliverReview(t, srvURL, token, secret, "99")

	require.Eventually(t, func() bool { return source.repoFetchCallCount(targetedRepo) >= 1 }, time.Second, 10*time.Millisecond)
	assert.Zero(t, source.asked.Load(), "nothing was asked about the pull request alone")
}

func TestGitHubWebhook_ReopenedIssue_FetchesItsRepository(t *testing.T) {
	t.Parallel()
	source, srvURL, token, secret := newTargetedServer(t)
	body := []byte(`{"action":"reopened","issue":{"number":7},"repository":{"full_name":"` + targetedRepo + `","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	req.Header.Set("X-GitHub-Event", "issues")

	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()

	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	require.Eventually(t, func() bool { return source.repoFetchCallCount(targetedRepo) >= 1 }, time.Second, 10*time.Millisecond)
}
