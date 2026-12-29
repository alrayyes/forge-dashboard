package github

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// refusingForge answers deployment reads, refusing as too costly any that
// refuse says yes to.
func refusingForge(t *testing.T, refuse func(names []string) bool) *Client {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Variables map[string]any `json:"variables"`
		}
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
		var names []string
		data := map[string]any{"rateLimit": map[string]any{"cost": 1}}
		for i := 0; ; i++ {
			name, ok := body.Variables[fmt.Sprintf("name%d", i)].(string)
			if !ok {
				break
			}
			names = append(names, name)
			data[fmt.Sprintf("r%d", i)] = map[string]any{"url": "https://github.com/o/" + name}
		}
		w.Header().Set("Content-Type", "application/json")
		if refuse(names) {
			assert.NoError(t, json.NewEncoder(w).Encode(map[string]any{"errors": []map[string]any{{"type": "RESOURCE_LIMITS_EXCEEDED", "message": "too much"}}}))

			return
		}
		assert.NoError(t, json.NewEncoder(w).Encode(map[string]any{"data": data}))
	}))
	t.Cleanup(srv.Close)

	return NewClient("token", srv.URL)
}

func eightRepos() []graphqlRepo {
	repos := make([]graphqlRepo, 8)
	for i := range repos {
		repos[i].Name = fmt.Sprintf("r%d", i)
		repos[i].Owner.Login = "o"
	}

	return repos
}

func TestClient_DeploymentsForAll_HalvesUntilAQueryPasses(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		refuse func([]string) bool
		unread []string
	}{
		"the halves pass":           {refuse: func(n []string) bool { return len(n) > 4 }},
		"only quarters pass":        {refuse: func(n []string) bool { return len(n) > 2 }},
		"one repository never does": {refuse: func(n []string) bool { return slices.Contains(n, "r5") }, unread: []string{"r5"}},
		"nothing passes":            {refuse: func([]string) bool { return true }, unread: []string{"r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7"}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var queries atomic.Int32
			c := refusingForge(t, func(n []string) bool {
				queries.Add(1)

				return tc.refuse(n)
			})

			c.deploymentsForAll(t.Context(), eightRepos())

			for _, r := range eightRepos() {
				entry, held := c.keptEntry("o/" + r.Name)
				require.True(t, held, "%s says nothing", r.Name)
				assert.Equal(t, slices.Contains(tc.unread, r.Name), entry.failed, r.Name)
			}
			assert.LessOrEqual(t, queries.Load(), int32(15))
		})
	}
}

func TestClient_KeptDeployments_AnOlderReadDoesNotReplaceANewerOne(t *testing.T) {
	t.Parallel()
	c := NewClient("token", "")
	forget := func() {
		c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "o/r"})
	}

	older := c.deploymentsGeneration("o/r")
	forget()
	c.storeDeployments("o/r", c.deploymentsGeneration("o/r"), deploymentsEntry{answered: true})
	c.keepUnread("o/r", older)
	c.storeDeployments("o/r", older, deploymentsEntry{})

	entry, _ := c.keptEntry("o/r")
	assert.True(t, entry.answered)
	assert.False(t, entry.failed)
	assert.False(t, entry.dropped)
}

func TestClient_KeepUnread_ADeliveryDuringTheReadStaysNoted(t *testing.T) {
	t.Parallel()
	c := NewClient("token", "")
	c.storeDeployments("o/r", 0, deploymentsEntry{answered: true})

	began := c.deploymentsGeneration("o/r")
	c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "o/r"})
	c.keepUnread("o/r", began)

	assert.True(t, c.deploymentsDropped("o/r"))
}

func TestClient_AskForReview_ASweepStoppedByTheRateLimitAsksNothing(t *testing.T) {
	t.Parallel()
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { requests.Add(1) }))
	t.Cleanup(srv.Close)
	var stop atomic.Bool
	stop.Store(true)
	env := dashboard.Environment{Name: "production", Attempt: &dashboard.DeploymentAttempt{
		State: dashboard.AttemptWaiting, RunID: 9,
	}}

	NewClient("token", srv.URL).askForReview(t.Context(), "o", "r", &env, &stop)

	assert.Zero(t, requests.Load())
	assert.Equal(t, dashboard.AttemptWaiting, env.Attempt.State)
}
