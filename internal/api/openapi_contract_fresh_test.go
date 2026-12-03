package api_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ForgeHealth.staleRepoCount and freshestReadAt say how much of a stale forge
// is old and when anything of it last read fine (#4977). The spec and the Go
// values must agree.
func TestContract_ForgeFreshnessIsInTheSpec(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	health := doc.Components.Schemas["ForgeHealth"].Value
	require.NotNil(t, health.Properties["staleRepoCount"], "ForgeHealth has a staleRepoCount")
	require.NotNil(t, health.Properties["freshestReadAt"], "ForgeHealth has a freshestReadAt")
	assert.NotContains(t, health.Required, "staleRepoCount")
	assert.NotContains(t, health.Required, "freshestReadAt")
	assert.True(t, health.Properties["staleRepoCount"].Value.Type.Is("integer"))
	assert.Equal(t, "date-time", health.Properties["freshestReadAt"].Value.Format)

	readAt := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	b, err := json.Marshal(dashboard.ForgeHealth{StaleRepoCount: 2, FreshestReadAt: &readAt})
	require.NoError(t, err)
	var sent map[string]any
	require.NoError(t, json.Unmarshal(b, &sent))
	assert.InDelta(t, 2, sent["staleRepoCount"], 0)
	assert.Equal(t, "2026-01-02T03:04:05Z", sent["freshestReadAt"])
}

func TestContract_ForgeFreshnessIsOmittedWhenThereIsNone(t *testing.T) {
	t.Parallel()

	b, err := json.Marshal(dashboard.ForgeHealth{})
	require.NoError(t, err)
	assert.NotContains(t, string(b), `"staleRepoCount"`)
	assert.NotContains(t, string(b), `"freshestReadAt"`)
}
