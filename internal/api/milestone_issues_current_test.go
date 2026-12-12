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

// keptMilestone serves a GitHub source listing alrayyes/a with repos, reads one
// milestone's issues live, delivers what deliver sends, and answers the kept read.
func keptMilestone(t *testing.T, repos []dashboard.Repo, deliver func(srvURL string, token, secret string)) (map[string]any, *fakeMilestoneSource) {
	t.Helper()
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(), repos: repos}
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	require.Eventually(t, func() bool { return svc.Running() && len(svc.Get().Repos) == len(repos) }, 2*time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, cookie)
	get := func(query url.Values) map[string]any {
		resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", query)
		defer func() { _ = resp.Body.Close() }()

		return decodeBody(t, resp)
	}
	get(url.Values{})
	if deliver != nil {
		deliver(srvURL, token, secret)
	}

	return get(url.Values{"cached": {"true"}}), source
}

func deliveryOf(t *testing.T, event, body string) func(string, string, string) {
	t.Helper()

	return func(srvURL, token, secret string) {
		deliverEvent(t, srvURL, token, secret, event, body)
	}
}

const keptRepoJSON = `"repository":{"full_name":"` + keptDetailsRepo + `","name":"a","owner":{"login":"alrayyes"}}`

func TestMilestoneIssues_KeptReadIsCurrentUntilSomethingIsDelivered(t *testing.T) {
	t.Parallel()

	body, source := keptMilestone(t, hookedKeptRepo(), nil)

	assert.Equal(t, true, body["current"])
	assert.Equal(t, 1, source.reads, "the kept answer asks the forge nothing")
}

func TestMilestoneIssues_KeptReadOfARepoWithoutAWebhookIsNotCurrent(t *testing.T) {
	t.Parallel()

	body, _ := keptMilestone(t, []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: keptDetailsRepo}}, nil)

	assert.NotContains(t, body, "current")
}

func TestMilestoneIssues_KeptReadIsNotCurrentAfterADelivery(t *testing.T) {
	t.Parallel()

	for name, delivery := range map[string][2]string{
		"an issue opened":    {"issues", `{"action":"opened","issue":{"number":99},` + keptRepoJSON + `}`},
		"an issue closed":    {"issues", `{"action":"closed","issue":{"number":1},` + keptRepoJSON + `}`},
		"a milestone edited": {"milestone", `{"action":"edited","milestone":{"number":3},` + keptRepoJSON + `}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			body, _ := keptMilestone(t, hookedKeptRepo(), deliveryOf(t, delivery[0], delivery[1]))

			assert.NotContains(t, body, "current")
		})
	}
}

func TestContract_MilestoneIssuesCurrent(t *testing.T) {
	t.Parallel()
	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(), repos: hookedKeptRepo()}
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	waitForRepos(t, svc)
	resp := getMilestoneIssues(t, srvURL, cookie, "github", "3", url.Values{})
	require.NoError(t, resp.Body.Close())

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/milestones/github/alrayyes/a/3/issues?cached=true", cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Contains(t, string(got.body), `"current":true`)
	validateAgainstSpec(t, req, got)
}
