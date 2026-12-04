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

// Dashboard.sharedFailure says whether every forge failing at once looks like
// this server's own fault (#4977). The spec and the Go values must agree.
func TestContract_SharedFailureIsInTheSpec(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	dash := doc.Components.Schemas["Dashboard"].Value
	require.NotNil(t, dash.Properties["sharedFailure"], "Dashboard has a sharedFailure")
	assert.NotContains(t, dash.Required, "sharedFailure")

	schema := doc.Components.Schemas["SharedFailure"].Value
	assert.ElementsMatch(t, []string{"looksLocal", "signals"}, schema.Required)
	assert.ElementsMatch(t, []any{
		string(dashboard.SignalDeadline),
		string(dashboard.SignalTimeout),
		string(dashboard.SignalDNS),
		string(dashboard.SignalResources),
	}, schema.Properties["signals"].Value.Items.Value.Enum)

	now := time.Now()
	noSignal := dashboard.ForgeHealth{Failure: &dashboard.ForgeFailure{Path: dashboard.FetchPathError, At: now, Request: dashboard.FailedRequestRefresh}}
	shared := dashboard.SharedFailureOf([]dashboard.ForgeHealth{noSignal, noSignal})
	require.NotNil(t, shared)
	b, err := json.Marshal(shared)
	require.NoError(t, err)
	var sent map[string]any
	require.NoError(t, json.Unmarshal(b, &sent))
	assert.Len(t, sent, len(schema.Properties))
	for name := range sent {
		assert.Contains(t, schema.Properties, name)
	}
	assert.JSONEq(t, `{"looksLocal":false,"signals":[]}`, string(b), "signals is an array even when empty")
}
