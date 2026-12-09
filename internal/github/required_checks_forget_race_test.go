package github

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// slowProtection is a forge whose protection read waits until release is
// closed, and counts how often it was asked.
type slowProtection struct {
	asked   atomic.Int32
	started chan struct{}
	release chan struct{}
	// fail makes the protection read answer 500, so the answer is partial.
	fail bool
	// runs, when set, is the check-runs read: it waits on runsStarted/release.
	runsStarted chan struct{}
	runsRelease chan struct{}
}

func startSlowProtection(t *testing.T) (*Client, *slowProtection) {
	t.Helper()

	return startSlowForge(t, false)
}

func startSlowForge(t *testing.T, fail bool) (*Client, *slowProtection) {
	t.Helper()
	s := &slowProtection{
		started: make(chan struct{}, 8), release: make(chan struct{}), fail: fail,
		runsStarted: make(chan struct{}, 8), runsRelease: make(chan struct{}),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/o/r/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
		s.asked.Add(1)
		s.started <- struct{}{}
		<-s.release
		if s.fail {
			http.Error(w, "boom", http.StatusInternalServerError)

			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"strict":true,"contexts":["ci"]}`))
	})
	mux.HandleFunc("/repos/o/r/commits/abc/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		s.runsStarted <- struct{}{}
		<-s.runsRelease
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"check_runs":[{"name":"ci","status":"completed"}]}`))
	})
	mux.HandleFunc("/repos/o/r/commits/abc/status", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"state":"success","total_count":0,"statuses":[]}`))
	})
	mux.HandleFunc("/repos/o/r/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[]`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return NewClient("token", "", srv.URL), s
}

// readWhile starts a read of o/r@main, waits until the forge is mid-answer,
// runs during, then lets the read finish.
func readWhile(t *testing.T, c *Client, s *slowProtection, during func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		c.requiredContextSet(t.Context(), "o", "r", "main")
	}()
	<-s.started
	during()
	close(s.release)
	<-done
}

func TestRequiredContextSet_RuleDeliveryDuringRead_IsNotHiddenByTheOldAnswer(t *testing.T) {
	t.Parallel()
	c, s := startSlowProtection(t)

	readWhile(t, c, s, func() {
		c.Forget(dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: dashboard.ForgeGitHub, Repo: "o/r"})
	})
	c.requiredContextSet(t.Context(), "o", "r", "main")

	assert.EqualValues(t, 2, s.asked.Load())
}

func TestRequiredContextSet_NoDeliveryDuringRead_StoresTheAnswer(t *testing.T) {
	t.Parallel()
	c, s := startSlowProtection(t)

	readWhile(t, c, s, func() {})
	c.requiredContextSet(t.Context(), "o", "r", "main")

	assert.EqualValues(t, 1, s.asked.Load())
}

func TestRequiredContextSet_RuleDeliveryDuringRead_StillReturnsTheReadAnswer(t *testing.T) {
	t.Parallel()
	c, s := startSlowProtection(t)
	var names map[string]bool

	done := make(chan struct{})
	go func() {
		defer close(done)
		names, _ = c.requiredContextSet(t.Context(), "o", "r", "main")
	}()
	<-s.started
	c.Forget(dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: dashboard.ForgeGitHub, Repo: "o/r"})
	close(s.release)
	<-done

	require.NotNil(t, names)
	assert.True(t, names["ci"])
}

func TestRequiredContextSet_RuleDeliveryDuringFailedRead_IsNotHiddenByTheOldAnswer(t *testing.T) {
	t.Parallel()
	c, s := startSlowForge(t, true)

	readWhile(t, c, s, func() {
		c.Forget(dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: dashboard.ForgeGitHub, Repo: "o/r"})
	})
	c.requiredContextSet(t.Context(), "o", "r", "main")

	assert.EqualValues(t, 2, s.asked.Load())
}

func TestSettleUnreportedRequiredChecks_RuleDeliveryDuringReportedRead_DoesNotMarkComplete(t *testing.T) {
	t.Parallel()
	c, s := startSlowProtection(t)
	close(s.release)
	prs := []dashboard.PullRequest{{}}
	cands := []missingRequiredCheck{{owner: "o", name: "r", base: "main", headOid: "abc"}}

	done := make(chan struct{})
	go func() {
		defer close(done)
		c.settleUnreportedRequiredChecks(t.Context(), prs, cands)
	}()
	<-s.runsStarted
	c.Forget(dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: dashboard.ForgeGitHub, Repo: "o/r"})
	close(s.runsRelease)
	<-done

	assert.False(t, c.requiredChecks.isComplete("abc"))
}
