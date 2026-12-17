// Package sdkspec builds the OpenAPI document the SDKs are generated from: the
// full spec minus the operations only a browser can use.
package sdkspec

import (
	"bytes"
	"errors"
	"fmt"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"
)

// Marker is the operation extension that keeps an operation out of the SDKs.
// Its value is the reason, as x-mcp-excluded's is.
const Marker = "x-sdk-excluded"

// ErrNoReason is returned for a marker that carries no reason string.
var ErrNoReason = errors.New("x-sdk-excluded needs a reason string")

// ErrNotMapping is returned for a document whose top level isn't a mapping.
var ErrNotMapping = errors.New("spec is not a mapping")

var methods = []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"}

// Filter returns spec without every operation marked x-sdk-excluded, and
// without the components and tags that nothing left refers to.
func Filter(spec []byte) ([]byte, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal(spec, &doc); err != nil {
		return nil, fmt.Errorf("parse spec: %w", err)
	}
	if doc.Kind != yaml.DocumentNode || len(doc.Content) != 1 || doc.Content[0].Kind != yaml.MappingNode {
		return nil, fmt.Errorf("parse spec: %w", ErrNotMapping)
	}
	root := doc.Content[0]

	if paths := get(root, "paths"); paths != nil {
		if err := dropExcluded(paths); err != nil {
			return nil, err
		}
	}
	pruneComponents(root)
	pruneTags(root)

	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(&doc); err != nil {
		return nil, fmt.Errorf("write spec: %w", err)
	}
	if err := enc.Close(); err != nil {
		return nil, fmt.Errorf("write spec: %w", err)
	}

	return buf.Bytes(), nil
}

// get returns the value under key in a mapping node, or nil.
func get(m *yaml.Node, key string) *yaml.Node {
	if m == nil || m.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(m.Content); i += 2 {
		if m.Content[i].Value == key {
			return m.Content[i+1]
		}
	}

	return nil
}

func remove(m *yaml.Node, key string) {
	for i := 0; i+1 < len(m.Content); i += 2 {
		if m.Content[i].Value == key {
			m.Content = slices.Delete(m.Content, i, i+2)

			return
		}
	}
}

func dropExcluded(paths *yaml.Node) error {
	var keptPaths []*yaml.Node
	for i := 0; i+1 < len(paths.Content); i += 2 {
		key, item := paths.Content[i], paths.Content[i+1]
		left, err := dropExcludedOperations(key.Value, item)
		if err != nil {
			return err
		}
		if left > 0 {
			keptPaths = append(keptPaths, key, item)
		}
	}
	paths.Content = keptPaths

	return nil
}

// dropExcludedOperations removes the marked operations of one path item and
// returns how many operations it still has.
func dropExcludedOperations(path string, item *yaml.Node) (int, error) {
	left := 0
	for _, method := range methods {
		op := get(item, method)
		if op == nil {
			continue
		}
		marker := get(op, Marker)
		if marker == nil {
			left++

			continue
		}
		if marker.Kind != yaml.ScalarNode || marker.Tag != "!!str" || strings.TrimSpace(marker.Value) == "" {
			id := ""
			if v := get(op, "operationId"); v != nil {
				id = v.Value
			}

			return 0, fmt.Errorf("%w: %s %s (%s)", ErrNoReason, strings.ToUpper(method), path, id)
		}
		remove(item, method)
	}

	return left, nil
}

// refs collects every local $ref target under n.
func refs(n *yaml.Node, into map[string]bool) {
	if n == nil {
		return
	}
	if n.Kind == yaml.MappingNode {
		for i := 0; i+1 < len(n.Content); i += 2 {
			if n.Content[i].Value == "$ref" && n.Content[i+1].Kind == yaml.ScalarNode {
				into[n.Content[i+1].Value] = true
			}
		}
	}
	for _, c := range n.Content {
		refs(c, into)
	}
}

// pruneComponents drops each component no kept part of the document reaches,
// following references through the components themselves. Security schemes
// are named by a `security` list, not a $ref, so they stay.
func pruneComponents(root *yaml.Node) {
	comps := get(root, "components")
	if comps == nil {
		return
	}

	used := map[string]bool{}
	for i := 0; i+1 < len(root.Content); i += 2 {
		if root.Content[i].Value != "components" {
			refs(root.Content[i+1], used)
		}
	}
	followRefs(comps, used)

	var keptKinds []*yaml.Node
	for i := 0; i+1 < len(comps.Content); i += 2 {
		kind, group := comps.Content[i], comps.Content[i+1]
		if kind.Value != "securitySchemes" {
			keepUsed(kind.Value, group, used)
			if len(group.Content) == 0 {
				continue
			}
		}
		keptKinds = append(keptKinds, kind, group)
	}
	comps.Content = keptKinds
}

// followRefs adds to used whatever the used components themselves refer to,
// until nothing new turns up.
func followRefs(comps *yaml.Node, used map[string]bool) {
	for changed := true; changed; {
		changed = false
		for i := 0; i+1 < len(comps.Content); i += 2 {
			kind, group := comps.Content[i].Value, comps.Content[i+1]
			for j := 0; j+1 < len(group.Content); j += 2 {
				if !used["#/components/"+kind+"/"+group.Content[j].Value] {
					continue
				}
				before := len(used)
				refs(group.Content[j+1], used)
				changed = changed || len(used) != before
			}
		}
	}
}

// keepUsed leaves only the entries of one component group that are used.
func keepUsed(kind string, group *yaml.Node, used map[string]bool) {
	var kept []*yaml.Node
	for j := 0; j+1 < len(group.Content); j += 2 {
		if used["#/components/"+kind+"/"+group.Content[j].Value] {
			kept = append(kept, group.Content[j], group.Content[j+1])
		}
	}
	group.Content = kept
}

// pruneTags drops each top-level tag no remaining operation carries.
func pruneTags(root *yaml.Node) {
	tags := get(root, "tags")
	if tags == nil || tags.Kind != yaml.SequenceNode {
		return
	}

	used := usedTags(get(root, "paths"))
	var kept []*yaml.Node
	for _, tag := range tags.Content {
		if name := get(tag, "name"); name != nil && used[name.Value] {
			kept = append(kept, tag)
		}
	}
	tags.Content = kept
}

// usedTags is every tag name an operation under paths carries.
func usedTags(paths *yaml.Node) map[string]bool {
	used := map[string]bool{}
	if paths == nil {
		return used
	}
	for i := 1; i < len(paths.Content); i += 2 {
		for _, method := range methods {
			list := get(get(paths.Content[i], method), "tags")
			if list == nil {
				continue
			}
			for _, t := range list.Content {
				used[t.Value] = true
			}
		}
	}

	return used
}
