package github_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ruleReads counts the protection and ruleset requests a client makes.
type ruleReads struct{ protection, rulesets atomic.Int32 }

// ruleSource serves a base branch whose protection requires "build" and whose
// rulesets require nothing, counting both reads. protectionStatus is the status
// the protection read answers with while it is not 200.
func ruleSource(t *testing.T, reads *ruleReads, protectionStatus *atomic.Int32) func(*http.ServeMux) {
	t.Helper()

	return func(mux *http.ServeMux) {
		mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
			reads.protection.Add(1)
			if status := protectionStatus.Load(); status != 0 {
				w.WriteHeader(int(status))
				writeJSON(t, w, map[string]string{"message": "unreadable"})

				return
			}
			writeJSON(t, w, map[string]any{"strict": true, "contexts": []string{"build"}})
		})
		mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
			reads.rulesets.Add(1)
			writeJSON(t, w, []map[string]any{})
		})
	}
}

// listTwice reads the same pull request twice, forgetting the branch rules in
// between when forget is set, and returns both answers.
func listTwice(t *testing.T, client *github.Client, forget bool) (first, second []dashboard.Check) {
	t.Helper()
	first, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)
	if forget {
		client.Forget(dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
	}
	second, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	return first, second
}

func TestListChecks_SecondReadOfTheSameBaseBranch_MakesNoProtectionRequest(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), false)

	assert.EqualValues(t, 1, reads.protection.Load())
}

func TestListChecks_SecondReadOfTheSameBaseBranch_MakesNoRulesetRequest(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), false)

	assert.EqualValues(t, 1, reads.rulesets.Load())
}

func TestListChecks_SecondReadOfTheSameBaseBranch_AnswersAsTheFirstDid(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	first, second := listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), false)

	assert.Equal(t, requiredOf(first), requiredOf(second))
}

func TestListChecks_ABranchRuleDelivery_MakesTheNextReadAskForProtectionAgain(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), true)

	assert.EqualValues(t, 2, reads.protection.Load())
}

func TestListChecks_ABranchRuleDelivery_MakesTheNextReadAskForRulesetsAgain(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), true)

	assert.EqualValues(t, 2, reads.rulesets.Load())
}

func TestListChecks_AFailedProtectionRead_AnswersAsBefore(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	status.Store(http.StatusForbidden)
	first, _ := listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), false)

	// What a read that never failed gives for an unreadable protection: nothing guessed.
	assert.Equal(t, map[string]string{"build": "unknown", "lint": "unknown", "codecov": "unknown"}, requiredOf(first))
}

// A failed answer is kept for the short window only, so it is reused within it
// and never promoted to the full one.
func TestListChecks_AFailedProtectionRead_IsReusedWithinTheShortWindow(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	status.Store(http.StatusForbidden)
	listTwice(t, requiredChecksServer(t, ruleSource(t, &reads, &status)), false)

	assert.EqualValues(t, 1, reads.protection.Load())
}
