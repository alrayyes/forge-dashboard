package github_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExpireCached_TheNextFetchReadsTheAdvisoriesAgain(t *testing.T) {
	t.Parallel()
	var hits, open atomic.Int32
	open.Store(1)
	client := advisoryFetchServer(t, &hits, func(w http.ResponseWriter, _ *http.Request) {
		alerts := []map[string]any{}
		if open.Load() == 1 {
			alerts = append(alerts, alert("low"))
		}
		writeJSON(t, w, alerts)
	})
	require.Equal(t, 1, advisoriesOf(t, client).Count)
	open.Store(0)

	client.ExpireCached()

	assert.Zero(t, advisoriesOf(t, client).Count)
}

func TestExpireCached_TheNextReadAsksForTheBranchRulesAgain(t *testing.T) {
	t.Parallel()
	var reads ruleReads
	var status atomic.Int32
	client := requiredChecksServer(t, ruleSource(t, &reads, &status))
	_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	client.ExpireCached()
	_, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	assert.EqualValues(t, 2, reads.protection.Load())
	assert.EqualValues(t, 2, reads.rulesets.Load())
}
