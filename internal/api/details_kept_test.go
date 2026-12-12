package api_test

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const keptDetailsRepo = "alrayyes/a"

type keptDetailsFixture struct {
	url    string
	cookie *http.Cookie
	svc    *dashboard.Service
	source *fakeDetailerSource
	issues *fakeIssueDetailerSource
	t      *testing.T
}

// hookedKeptRepo is the fixtures' repository with a working webhook, which a
// kept read needs to be called current.
func hookedKeptRepo() []dashboard.Repo {
	return []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: keptDetailsRepo, HasWebhook: true}}
}

// waitForRepos waits for the first fetch, which is what says a repo has a hook.
func waitForRepos(t *testing.T, svc *dashboard.Service) {
	t.Helper()
	require.Eventually(t, func() bool { return svc.Running() && len(svc.Get().Repos) > 0 }, 2*time.Second, 5*time.Millisecond)
}

// newKeptDetailsFixture serves a GitHub source that reads pull request details.
func newKeptDetailsFixture(t *testing.T) *keptDetailsFixture {
	t.Helper()
	f := &keptDetailsFixture{
		source: &fakeDetailerSource{forge: dashboard.ForgeGitHub, details: sampleDetails(), repos: hookedKeptRepo()},
		t:      t,
	}
	f.url, f.cookie, f.svc = newTestServerWithService(t, f.source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	waitForRepos(t, f.svc)

	return f
}

func (f *keptDetailsFixture) get(path string, cached bool) (int, map[string]any) {
	f.t.Helper()
	q := url.Values{"forge": {"github"}, "fullName": {keptDetailsRepo}, "number": {"7"}}
	if cached {
		q.Set("cached", "true")
	}
	req, err := http.NewRequest(http.MethodGet, f.url+path+"?"+q.Encode(), nil)
	require.NoError(f.t, err)
	req.AddCookie(f.cookie)
	resp, err := testClient(f.t).Do(req)
	require.NoError(f.t, err)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode, decodeBody(f.t, resp)
}

func commentFact(number int) dashboard.RepoChange {
	return dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: keptDetailsRepo, Facts: []dashboard.Fact{
		{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: keptDetailsRepo, Number: number},
	}}
}

const prDetailsPath = "/api/v1/pull-requests/details"

func TestPullRequestDetails_CachedAfterALiveReadIsCurrent(t *testing.T) {
	t.Parallel()
	f := newKeptDetailsFixture(t)
	f.get(prDetailsPath, false)

	_, body := f.get(prDetailsPath, true)

	assert.Equal(t, true, body["current"])
}

func TestPullRequestDetails_CachedAfterACommentDeliveryIsNotCurrent(t *testing.T) {
	t.Parallel()
	f := newKeptDetailsFixture(t)
	f.get(prDetailsPath, false)
	f.svc.Delivered(commentFact(7))

	_, body := f.get(prDetailsPath, true)

	assert.NotContains(t, body, "current")
}

func TestPullRequestDetails_CachedAfterACommentDeliveryStillAnswersTheSavedRead(t *testing.T) {
	t.Parallel()
	f := newKeptDetailsFixture(t)
	f.get(prDetailsPath, false)
	f.svc.Delivered(commentFact(7))

	status, _ := f.get(prDetailsPath, true)

	assert.Equal(t, http.StatusOK, status)
}

func TestPullRequestDetails_CachedBeforeAnyReadIsAMiss(t *testing.T) {
	t.Parallel()
	f := newKeptDetailsFixture(t)

	status, _ := f.get(prDetailsPath, true)

	assert.Equal(t, http.StatusNotFound, status)
}

func TestPullRequestDetails_ALiveReadIsNeverMarkedCurrent(t *testing.T) {
	t.Parallel()
	f := newKeptDetailsFixture(t)

	_, body := f.get(prDetailsPath, false)

	assert.NotContains(t, body, "current")
}

// The forge can lag behind its own delivery, so a read begun straight after one
// isn't vouched for.
func TestPullRequestDetails_CachedAfterADeliveryAndAnImmediateReadIsNotCurrent(t *testing.T) {
	t.Parallel()
	f := newKeptDetailsFixture(t)
	f.get(prDetailsPath, false)
	f.svc.Delivered(commentFact(7))
	f.get(prDetailsPath, false)

	_, body := f.get(prDetailsPath, true)

	assert.NotContains(t, body, "current")
}
