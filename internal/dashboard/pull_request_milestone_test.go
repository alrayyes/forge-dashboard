package dashboard_test

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPullRequestMilestone_LeavesUnknownCountsOutOfTheJSON(t *testing.T) {
	t.Parallel()

	raw, err := json.Marshal(dashboard.PullRequestMilestone{Number: 3, Title: "v2.0"})

	require.NoError(t, err)
	assert.JSONEq(t, `{"number":3,"title":"v2.0"}`, string(raw))
}
