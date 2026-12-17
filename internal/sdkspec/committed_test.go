package sdkspec

import (
	"os"
	"strings"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.yaml.in/yaml/v3"
)

func TestCommittedSDKSpecIsWhatTheFullSpecFilters(t *testing.T) {
	full, err := os.ReadFile("../../api/openapi.yaml")
	require.NoError(t, err)
	committed, err := os.ReadFile("../../api/openapi.sdk.yaml")
	require.NoError(t, err)

	want, err := Filter(full)
	require.NoError(t, err)

	// The formatter rewrites layout (flow-style spacing) in the committed
	// file, so compare what the YAML says, not its bytes.
	var wantDoc, gotDoc any
	require.NoError(t, yaml.Unmarshal(want, &wantDoc))
	require.NoError(t, yaml.Unmarshal(committed, &gotDoc))

	assert.Equal(t, wantDoc, gotDoc,
		"api/openapi.sdk.yaml is stale: run `go run ./cmd/sdkspec api/openapi.yaml api/openapi.sdk.yaml`, then `bunx biome format --write api/openapi.sdk.yaml`")
}

// An operation a personal API token can't call, a stream and a webhook
// receiver are no use to an SDK caller, so each needs the marker.
func TestBrowserOnlyOperationsCarryTheMarker(t *testing.T) {
	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	for path, item := range doc.Paths.Map() {
		for method, op := range item.Operations() {
			reason, _ := op.Extensions["x-mcp-excluded"].(string)
			browserOnly := strings.HasPrefix(reason, "Cookie-session only") ||
				strings.HasPrefix(path, "/api/webhooks/") ||
				strings.HasSuffix(path, "/stream")
			if !browserOnly {
				continue
			}
			_, marked := op.Extensions[Marker]
			assert.True(t, marked, "%s %s needs %s with a reason", method, path, Marker)
		}
	}
}
