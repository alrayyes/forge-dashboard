package api_test

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// detailedSource is the targeted source that also reads pull request details.
type detailedSource struct{ *targetedSource }

func (s detailedSource) GetPullRequestDetails(context.Context, string, string, int) (dashboard.PullRequestDetails, error) {
	return sampleDetails(), nil
}

// deliverEvent posts a signed GitHub delivery of event with body.
func deliverEvent(t *testing.T, srvURL, token, secret, event, body string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	req.Header.Set("X-GitHub-Event", event)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
}

// currentAfter reads pull request 1's details live, posts one delivery, and
// says whether the kept read is then called current.
func currentAfter(t *testing.T, event, body string) bool {
	t.Helper()
	source := detailedSource{&targetedSource{repoCountingSource: &repoCountingSource{fetchCalls: &atomic.Int64{}}}}
	srvURL, cookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, cookie)
	q := url.Values{"forge": {"github"}, "fullName": {targetedRepo}, "number": {"1"}}
	get := func(extra string) map[string]any {
		req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/pull-requests/details?"+q.Encode()+extra, nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()

		return decodeBody(t, resp)
	}
	get("")

	deliverEvent(t, srvURL, token, secret, event, body)

	return get("&cached=true")["current"] == true
}

const targetedRepoJSON = `"repository":{"full_name":"` + targetedRepo + `","name":"tempus-fugit","owner":{"login":"alrayyes"}}`

func TestGitHubWebhook_CommentOnThePullRequest_MakesItsKeptReadNotCurrent(t *testing.T) {
	t.Parallel()

	got := currentAfter(t, "issue_comment", `{"action":"created","issue":{"number":1,"pull_request":{}},"comment":{},`+targetedRepoJSON+`}`)

	assert.False(t, got)
}

func TestGitHubWebhook_ReviewOnThePullRequest_MakesItsKeptReadNotCurrent(t *testing.T) {
	t.Parallel()

	got := currentAfter(t, "pull_request_review", `{"action":"submitted","review":{"state":"approved"},"pull_request":{"number":1},`+targetedRepoJSON+`}`)

	assert.False(t, got)
}

func TestGitHubWebhook_EventNothingDeclares_MakesItsKeptReadNotCurrent(t *testing.T) {
	t.Parallel()

	got := currentAfter(t, "some_new_event", `{"action":"created",`+targetedRepoJSON+`}`)

	assert.False(t, got)
}

func TestGitHubWebhook_CommentOnAnotherPullRequest_LeavesItsKeptReadCurrent(t *testing.T) {
	t.Parallel()

	got := currentAfter(t, "issue_comment", `{"action":"created","issue":{"number":2,"pull_request":{}},"comment":{},`+targetedRepoJSON+`}`)

	assert.True(t, got)
}
