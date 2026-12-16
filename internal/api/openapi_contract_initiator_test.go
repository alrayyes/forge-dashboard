package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The spec's initiator parameter is a repeatable list of exactly what the
// store accepts, so the two can't drift.
func TestContract_ServerEventsInitiatorIsARepeatableEnumOfWhatTheStoreAccepts(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	param := doc.Paths.Find("/api/v1/server-events").Get.Parameters.GetByInAndName("query", "initiator")
	require.NotNil(t, param, "the spec has no initiator parameter")
	schema := param.Schema.Value

	assert.True(t, schema.Type.Is("array"))
	require.NotNil(t, schema.Items)
	var enum []string
	for _, v := range schema.Items.Value.Enum {
		enum = append(enum, v.(string))
	}
	assert.Equal(t, serverevent.InitiatorValues(), enum)
	assert.True(t, *param.Explode)
}
