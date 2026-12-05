package api_test

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const schemaRefPrefix = "#/components/schemas/"

// schemaAt follows a JSON pointer below #/components/schemas/ (percent-encoded
// and with ~0 and ~1 escapes, as the spec writes them) and returns the schema it
// lands on, as written: a $ref there stays a $ref.
func schemaAt(doc *openapi3.T, ref string) (*openapi3.SchemaRef, error) {
	rest, ok := strings.CutPrefix(ref, schemaRefPrefix)
	if !ok {
		return nil, fmt.Errorf("%s is not under %s", ref, schemaRefPrefix)
	}
	parts := strings.Split(rest, "/")
	for i, p := range parts {
		unescaped, err := url.PathUnescape(p)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", ref, err)
		}
		parts[i] = strings.ReplaceAll(strings.ReplaceAll(unescaped, "~1", "/"), "~0", "~")
	}
	cur := doc.Components.Schemas[parts[0]]
	for i := 1; cur != nil && i < len(parts); {
		if cur.Value == nil {
			return nil, fmt.Errorf("%s: %s has no schema", ref, parts[i-1])
		}
		var err error
		cur, i, err = stepInto(cur.Value, parts, i)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", ref, err)
		}
	}
	if cur == nil {
		return nil, fmt.Errorf("%s points at nothing", ref)
	}

	return cur, nil
}

// stepInto follows the pointer segment at parts[i] below s and returns the
// schema it reaches and the index of the next segment.
func stepInto(s *openapi3.Schema, parts []string, i int) (*openapi3.SchemaRef, int, error) {
	switch {
	case parts[i] == "items":
		return s.Items, i + 1, nil
	case parts[i] == "properties" && i+1 < len(parts):
		return s.Properties[parts[i+1]], i + 2, nil
	case parts[i] == "allOf" && i+1 < len(parts):
		n, err := strconv.Atoi(parts[i+1])
		if err != nil || n < 0 || n >= len(s.AllOf) {
			return nil, 0, fmt.Errorf("no allOf item %s", parts[i+1])
		}

		return s.AllOf[n], i + 2, nil
	default:
		return nil, 0, fmt.Errorf("cannot follow %q", parts[i])
	}
}

// A $ref to another schema's property must land on a schema that is written out,
// not on a property that is itself a $ref, and not on an allOf wrapper around a
// $ref. openapi-generator names the model after the property then, and the SDKs
// lose the real model (NavCounts, SharedFailure) the parent still references.
func TestContract_PropertyRefsDoNotChainThroughRefs(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	checked := 0
	for name, schema := range doc.Components.Schemas {
		for prop, ref := range schema.Value.Properties {
			if rest, ok := strings.CutPrefix(ref.Ref, schemaRefPrefix); !ok || !strings.Contains(rest, "/") {
				continue
			}
			checked++
			target, err := schemaAt(doc, ref.Ref)
			require.NoError(t, err, "%s.%s", name, prop)
			assert.Empty(t, target.Ref,
				"%s.%s refs %s, which is itself a $ref to %s: ref that schema directly", name, prop, ref.Ref, target.Ref)
			if target.Value != nil && len(target.Value.AllOf) == 1 && target.Value.AllOf[0].Ref != "" {
				assert.Failf(t, "allOf wrapper", "%s.%s refs %s, an allOf wrapper around %s: ref that schema directly",
					name, prop, ref.Ref, target.Value.AllOf[0].Ref)
			}
		}
	}
	assert.Positive(t, checked)
}

func TestSchemaAt_DecodesEscapedAndNestedPaths(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromData([]byte(`
openapi: 3.1.0
info: {title: t, version: "1"}
paths: {}
components:
  schemas:
    Leaf: {type: string}
    Parent:
      type: object
      properties:
        "a/b":
          type: object
          properties:
            list:
              type: array
              items:
                $ref: "#/components/schemas/Leaf"
`))
	require.NoError(t, err)

	for name, ref := range map[string]string{
		"a tilde escape":     schemaRefPrefix + "Parent/properties/a~1b/properties/list",
		"a percent escape":   schemaRefPrefix + "Parent/properties/a%2Fb/properties/list",
		"a path below items": schemaRefPrefix + "Parent/properties/a~1b/properties/list/items",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := schemaAt(doc, ref)
			require.NoError(t, err)
			assert.NotNil(t, got)
		})
	}
}
