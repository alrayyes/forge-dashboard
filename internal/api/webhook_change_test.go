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

// shownRepoCountingSource is a repoCountingSource whose full read puts one
// repository on the board, so a delivery about it can be judged.
type shownRepoCountingSource struct{ repoCountingSource }

func (s *shownRepoCountingSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.repoCountingSource.Fetch(ctx)
	res.MainBranches = []dashboard.MainBranch{{Forge: s.forgeOrGitHub(), FullName: "alrayyes/tempus-fugit", Branch: "main"}}

	return res
}

func TestWebhook_NewEvents_RefetchTheRepoOnlyWhenSomethingShownCanMove(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","default_branch":"main","owner":{"login":"alrayyes"}}`
	for name, tc := range map[string]struct {
		forge   dashboard.Forge
		body    string
		fetches int64
	}{
		"push":              {dashboard.ForgeGitHub, `{"ref":"refs/heads/main","before":"1","after":"2",` + repo + `}`, 1},
		"push nothing uses": {dashboard.ForgeGitHub, `{"ref":"refs/heads/scratch","before":"1","after":"2",` + repo + `}`, 0},
		"release":           {dashboard.ForgeGitHub, `{"action":"published","release":{"tag_name":"v1"},` + repo + `}`, 1},
		"dependabot alert":  {dashboard.ForgeGitHub, `{"action":"created","alert":{"security_advisory":{}},` + repo + `}`, 1},
		"protection rule":   {dashboard.ForgeGitHub, `{"action":"created","rule":{"name":"main"},` + repo + `}`, 1},
		"ruleset":           {dashboard.ForgeGitHub, `{"action":"created","repository_ruleset":{"target":"branch"},` + repo + `}`, 1},
		"tag ruleset":       {dashboard.ForgeGitHub, `{"action":"created","repository_ruleset":{"target":"tag"},` + repo + `}`, 0},
		"held run":          {dashboard.ForgeGitHub, `{"action":"completed","workflow_run":{"status":"completed","conclusion":"action_required","head_sha":"aaaaaaa","head_branch":"main","head_repository":{"full_name":"alrayyes/tempus-fugit"}},` + repo + `}`, 1},
		"forgejo release":   {dashboard.ForgeForgejo, `{"action":"published","release":{"tag_name":"v1"},` + repo + `}`, 0},
		"forgejo push":      {dashboard.ForgeForgejo, `{"ref":"refs/heads/main","before":"1","after":"2",` + repo + `}`, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			timers := &heldTimers{}
			source := &shownRepoCountingSource{repoCountingSource{fetchCalls: &atomic.Int64{}, forge: tc.forge}}
			srvURL, sessionCookie := newTestServerWithDebounceTimer(t, source, timers.After)
			require.Eventually(t, func() bool { return len(dashboardRepos(t, srvURL, sessionCookie)) == 1 }, time.Second, 5*time.Millisecond)
			token, secret := webhookCredentials(t, srvURL, sessionCookie)

			header, prefix := "X-Hub-Signature-256", "sha256="
			if tc.forge == dashboard.ForgeForgejo {
				header, prefix = "X-Forgejo-Signature", ""
			}
			req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/"+string(tc.forge)+"/"+token, strings.NewReader(tc.body))
			require.NoError(t, err)
			req.Header.Set(header, prefix+hexHMAC([]byte(tc.body), secret))
			resp, err := testClient(t).Do(req)
			require.NoError(t, err)
			_ = resp.Body.Close()
			require.Equal(t, http.StatusNoContent, resp.StatusCode)

			// The refresh is queued after the answer, and held until the window closes.
			fetched := func() bool {
				timers.fireAll()

				return source.repoFetchCallCount("alrayyes/tempus-fugit") > 0
			}
			if tc.fetches == 0 {
				assert.Never(t, fetched, 200*time.Millisecond, 10*time.Millisecond)

				return
			}
			assert.Eventually(t, fetched, time.Second, 5*time.Millisecond)
			assert.Equal(t, tc.fetches, source.repoFetchCallCount("alrayyes/tempus-fugit"))
		})
	}
}

// A scoped refresh can't take a repository off the board, so one that was
// renamed or archived refreshes everything, held back like other deliveries.
func TestWebhook_RepositoryRenamed_RefreshesEveryRepoOnceTheBurstEnds(t *testing.T) {
	t.Parallel()

	timers := &heldTimers{}
	source := &shownRepoCountingSource{repoCountingSource{fetchCalls: &atomic.Int64{}}}
	srvURL, sessionCookie := newTestServerWithDebounceTimer(t, source, timers.After)
	require.Eventually(t, func() bool { return len(dashboardRepos(t, srvURL, sessionCookie)) == 1 }, time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	before := source.fetchCalls.Load()
	body := `{"action":"renamed","repository":{"full_name":"alrayyes/new-name","name":"new-name","owner":{"login":"alrayyes"}}}`

	for range 2 {
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}

	assert.Equal(t, before, source.fetchCalls.Load(), "held until the window closes")
	assert.Eventually(t, func() bool {
		timers.fireAll()

		return source.fetchCalls.Load() > before
	}, time.Second, 5*time.Millisecond)
	assert.Zero(t, source.repoFetchCallCount("alrayyes/new-name"))
}
