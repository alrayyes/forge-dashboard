package api_test

import (
	"encoding/json"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
)

// plainStructured is a tool result's structured content as the HTTP endpoint's
// JSON decodes: numbers as float64. The SDK keeps them as json.Number since
// v1.9.0, so each comparison with an HTTP body would otherwise differ in type
// alone.
func plainStructured(t *testing.T, result *mcp.CallToolResult) any {
	t.Helper()

	raw, err := json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	var plain any
	require.NoError(t, json.Unmarshal(raw, &plain))

	return plain
}
