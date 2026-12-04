package api_test

import (
	"strings"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A $ref to another schema's property must not land on a property that is
// itself a $ref. openapi-generator names the model after the property then,
// and the SDKs lose the real model (NavCounts) the parent still references.
func TestContract_PropertyRefsDoNotChainThroughRefs(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	const prefix = "#/components/schemas/"
	checked := 0
	for name, schema := range doc.Components.Schemas {
		for prop, ref := range schema.Value.Properties {
			rest, ok := strings.CutPrefix(ref.Ref, prefix)
			if !ok {
				continue
			}
			parts := strings.Split(rest, "/")
			if len(parts) != 3 || parts[1] != "properties" {
				continue
			}
			checked++
			target := doc.Components.Schemas[parts[0]].Value.Properties[parts[2]]
			require.NotNil(t, target, "%s.%s points at a missing property", name, prop)
			assert.Empty(t, target.Ref,
				"%s.%s refs %s, which is itself a $ref to %s: ref that schema directly", name, prop, ref.Ref, target.Ref)
		}
	}
	assert.Positive(t, checked)
}
