package github

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// remembering is a client holding one fresh answer of each kind a delivery can
// make stale, for o/r and for a neighbour.
func remembering(t *testing.T) *Client {
	t.Helper()
	c := NewClient("token", "")
	for _, repo := range []string{"r", "other"} {
		key := c.advisoryKey("o", repo)
		c.advisories.putAnswer(key, dashboard.Advisories{State: dashboard.AdvisoriesKnown})
		c.advisories.lists.Put(key, dashboard.AdvisoryList{State: dashboard.AdvisoriesKnown}, advisorycache.TTL)
		c.requiredChecks.storeContexts("o/"+repo+"@main", map[string]bool{"ci": true}, true, c.requiredChecks.epoch())
		c.upToDate.Store("o/"+repo+"@main", new(true))
	}
	c.requiredChecks.markComplete("abc", "o/r@main", c.requiredChecks.epoch())
	c.requiredChecks.storeRuns("abc", nil, nil, nil, time.Now())

	return c
}

type stillRemembered struct{ advisories, list, contexts, upToDate, complete, held bool }

func rememberedFor(c *Client, repo string) stillRemembered {
	var got stillRemembered
	_, got.advisories, _ = c.advisories.get(c.advisoryKey("o", repo))
	_, got.list, _ = c.advisories.lists.Get(c.advisoryKey("o", repo))
	_, _, got.contexts = c.requiredChecks.cachedContexts("o/" + repo + "@main")
	_, got.upToDate = c.upToDate.Cached("o/" + repo + "@main")
	got.complete = c.requiredChecks.isComplete("abc")
	_, got.held = c.requiredChecks.cachedHeld("abc")

	return got
}

func TestClient_Forget_DropsOnlyWhatTheFactMakesStale(t *testing.T) {
	t.Parallel()

	all := stillRemembered{true, true, true, true, true, true}
	for kind, want := range map[dashboard.FactKind]stillRemembered{
		dashboard.FactAdvisory:   {contexts: true, upToDate: true, complete: true, held: true},
		dashboard.FactBranchRule: {advisories: true, list: true, held: true},
		dashboard.FactCheck:      {advisories: true, list: true, contexts: true, upToDate: true, complete: true},
		dashboard.FactPush:       all,
	} {
		t.Run(string(kind), func(t *testing.T) {
			t.Parallel()
			c := remembering(t)

			NewMulti([]Member{{Source: c}}).Forget(dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "abc"})

			assert.Equal(t, want, rememberedFor(c, "r"))
			neighbour := rememberedFor(c, "other")
			assert.True(t, neighbour.advisories && neighbour.list && neighbour.contexts && neighbour.upToDate, "another repository keeps its answers")
		})
	}
}
