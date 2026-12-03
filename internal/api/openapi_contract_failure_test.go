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

// ForgeHealth.failure says how the last refresh of a forge failed (#4977). The
// spec and the Go values must agree.
func TestContract_ForgeFailureIsInTheSpec(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	health := doc.Components.Schemas["ForgeHealth"].Value
	require.NotNil(t, health.Properties["failure"], "ForgeHealth has a failure")
	assert.NotContains(t, health.Required, "failure")

	schema := health.Properties["failure"].Value
	if len(schema.AllOf) > 0 {
		schema = schema.AllOf[0].Value
	}
	assert.ElementsMatch(t, []string{"path", "at", "consecutive", "request"}, schema.Required)
	require.NotNil(t, schema.Properties["path"])
	assert.ElementsMatch(t, []any{
		string(dashboard.FetchPathError),
		string(dashboard.FetchPathDeadline),
		string(dashboard.FetchPathSkipped),
	}, schema.Properties["path"].Value.Enum)

	require.NotNil(t, schema.Properties["request"])
	assert.ElementsMatch(t, []any{
		string(dashboard.FailedRequestListing),
		string(dashboard.FailedRequestQuerying),
		string(dashboard.FailedRequestRefresh),
	}, schema.Properties["request"].Value.Enum)
	require.NotNil(t, schema.Properties["fault"])
	assert.NotContains(t, schema.Required, "fault")
	assert.ElementsMatch(t, []any{
		string(dashboard.FaultTimeout),
		string(dashboard.FaultDNS),
		string(dashboard.FaultRefused),
		string(dashboard.FaultReset),
		string(dashboard.FaultTLS),
		string(dashboard.FaultResources),
	}, schema.Properties["fault"].Value.Enum)

	readAt := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	b, err := json.Marshal(dashboard.ForgeFailure{Path: dashboard.FetchPathError, At: readAt, Consecutive: 1, LastReadAt: &readAt, Request: dashboard.FailedRequestListing, Fault: dashboard.FaultDNS})
	require.NoError(t, err)
	var sent map[string]any
	require.NoError(t, json.Unmarshal(b, &sent))
	for name := range sent {
		assert.Contains(t, schema.Properties, name)
	}
	assert.Len(t, sent, len(schema.Properties))
}

func TestContract_ForgeFailureIsOmittedWhenThereIsNone(t *testing.T) {
	t.Parallel()

	b, err := json.Marshal(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true})
	require.NoError(t, err)
	assert.NotContains(t, string(b), `"failure"`)
}

func TestContract_ForgeFailureOmitsAFaultItDoesNotKnow(t *testing.T) {
	t.Parallel()

	b, err := json.Marshal(dashboard.ForgeFailure{Path: dashboard.FetchPathDeadline, Consecutive: 1, Request: dashboard.FailedRequestRefresh})
	require.NoError(t, err)
	assert.NotContains(t, string(b), `"fault"`)
	assert.Contains(t, string(b), `"request":"refresh"`)
}
