package api_test

import (
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"go.yaml.in/yaml/v3"
)

// yaml11Booleans are the plain scalars a YAML 1.1 parser reads as booleans.
// The spec is YAML 1.2, where only true and false are, but the SDK generators
// use 1.1 readers, so an unquoted `yes` becomes `true` there.
var yaml11Booleans = map[string]bool{
	"y": true, "n": true, "yes": true, "no": true,
	"on": true, "off": true, "true": true, "false": true,
}

// mappingValue is the scalar under key in a mapping node, or "".
func mappingValue(node *yaml.Node, key string) string {
	for i := 0; i+1 < len(node.Content); i += 2 {
		if node.Content[i].Value == key {
			return node.Content[i+1].Value
		}
	}

	return ""
}

// isEnumKey says whether a mapping key holds a list of allowed values.
func isEnumKey(key string) bool {
	return key == "enum" || key == "x-extensible-enum"
}

// plainBooleanMembers returns the members of an enum list that are plain
// scalars a YAML 1.1 parser reads as a boolean, as "path: member".
func plainBooleanMembers(list *yaml.Node, path string) []string {
	var found []string

	for _, member := range list.Content {
		if member.Kind == yaml.ScalarNode && member.Style == 0 &&
			yaml11Booleans[strings.ToLower(member.Value)] {
			found = append(found, path+": "+member.Value)
		}
	}

	return found
}

// unquotedBooleanEnumMembers returns the path of every enum member written as
// a plain scalar that YAML 1.1 reads as a boolean. A schema of `type: boolean`
// is skipped: `enum: [false]` there is meant as a boolean.
func unquotedBooleanEnumMembers(node *yaml.Node, path string) []string {
	var found []string

	if node.Kind != yaml.MappingNode {
		for _, child := range node.Content {
			found = append(found, unquotedBooleanEnumMembers(child, path)...)
		}

		return found
	}

	booleanSchema := mappingValue(node, "type") == "boolean"

	for i := 0; i+1 < len(node.Content); i += 2 {
		key, value := node.Content[i], node.Content[i+1]
		childPath := path + "/" + key.Value

		if !booleanSchema && isEnumKey(key.Value) {
			found = append(found, plainBooleanMembers(value, childPath)...)
		}

		found = append(found, unquotedBooleanEnumMembers(value, childPath)...)
	}

	return found
}

// TestOpenAPIEnumsQuoteBooleanLookingValues pins that no enum member reads as
// a boolean in a YAML 1.1 parser: `enum: [yes, no]` becomes [true, false] in
// the generated SDKs and their contract tests reject `yes`.
func TestOpenAPIEnumsQuoteBooleanLookingValues(t *testing.T) {
	raw, err := os.ReadFile("../../api/openapi.yaml")
	require.NoError(t, err)

	var doc yaml.Node
	require.NoError(t, yaml.Unmarshal(raw, &doc))

	require.Empty(t, unquotedBooleanEnumMembers(&doc, ""),
		"quote these enum members so YAML 1.1 readers keep them strings")
}
