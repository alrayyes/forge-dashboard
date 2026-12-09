package github_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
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

func TestListChecks_SecondReadOfTheSameBaseBranch_MakesNoProtectionOrRulesetRequest(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	client := requiredChecksServer(t, ruleSource(t, &reads, &status))

	first, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)
	second, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	assert.Equal(t, map[string]string{"build": "required", "lint": "advisory", "codecov": "advisory"}, requiredOf(first))
	assert.Equal(t, requiredOf(first), requiredOf(second))
	assert.EqualValues(t, 1, reads.protection.Load())
	assert.EqualValues(t, 1, reads.rulesets.Load())
}

func TestListChecks_ABranchRuleDelivery_DropsTheRememberedRequiredChecks(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	client := requiredChecksServer(t, ruleSource(t, &reads, &status))
	_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	client.Forget(dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
	_, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	assert.EqualValues(t, 2, reads.protection.Load())
	assert.EqualValues(t, 2, reads.rulesets.Load())
}

func TestListChecks_AFailedRead_AnswersAsBefore(t *testing.T) {
	t.Parallel()

	var reads ruleReads
	var status atomic.Int32
	status.Store(http.StatusForbidden)
	client := requiredChecksServer(t, ruleSource(t, &reads, &status))

	failed, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	// What a read that never failed gives for an unreadable protection: nothing guessed.
	assert.Equal(t, map[string]string{"build": "unknown", "lint": "unknown", "codecov": "unknown"}, requiredOf(failed))
}
