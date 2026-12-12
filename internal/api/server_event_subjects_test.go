package api_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Every subject the server records a forge call under is in the spec's
// ForgeCallSubject enum. The subjects are read from the source, so a new one
// fails here without anything having to record it first.
func TestForgeCallSubject_ListsEverySubjectTheServerRecords(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)
	schema := doc.Components.Schemas["ForgeCallSubject"]
	require.NotNil(t, schema)
	listed := []string{}
	for _, v := range schema.Value.Enum {
		s, _ := v.(string)
		listed = append(listed, s)
	}

	recorded := recordedSubjects(t, "..", "../../cmd")

	require.Contains(t, recorded, "image", "the scan found nothing it should have")
	for _, subject := range recorded {
		assert.True(t, slices.Contains(listed, subject), "%q is recorded but not in ForgeCallSubject", subject)
	}
}

func recordedSubjects(t *testing.T, roots ...string) []string {
	t.Helper()

	var out []string
	add := func(e ast.Expr) {
		if lit, ok := e.(*ast.BasicLit); ok && lit.Kind == token.STRING {
			s, err := strconv.Unquote(lit.Value)
			require.NoError(t, err)
			out = append(out, s)
		}
	}
	for _, root := range roots {
		require.NoError(t, filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return err
			}
			file, err := parser.ParseFile(token.NewFileSet(), path, nil, 0)
			if err != nil {
				return fmt.Errorf("parse %s: %w", path, err)
			}
			ast.Inspect(file, func(n ast.Node) bool {
				collectSubjects(n, add)

				return true
			})

			return nil
		}))
	}
	slices.Sort(out)

	return slices.Compact(out)
}

// collectSubjects hands add each expression in n that names what a forge call
// was: a pull request action, an operation field, a merge-stack record call,
// or a forge-call event's own subject.
func collectSubjects(n ast.Node, add func(ast.Expr)) {
	switch n := n.(type) {
	case *ast.ValueSpec:
		for _, v := range actionValues(n) {
			add(v)
		}
	case *ast.CallExpr:
		if sel, ok := n.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "record" && len(n.Args) > 1 {
			add(n.Args[1])
		}
	case *ast.KeyValueExpr:
		if key, ok := n.Key.(*ast.Ident); ok && (key.Name == "operation" || key.Name == "Operation") {
			add(n.Value)
		}
	case *ast.CompositeLit:
		if subject := forgeCallSubject(n); subject != nil {
			add(subject)
		}
	}
}

// actionValues are the values of a pull request action constant.
func actionValues(n *ast.ValueSpec) []ast.Expr {
	if typ, ok := n.Type.(*ast.Ident); ok && typ.Name == "PullRequestAction" {
		return n.Values
	}

	return nil
}

// forgeCallSubject is the Subject of an event literal typed as a forge call,
// or nil.
func forgeCallSubject(n *ast.CompositeLit) ast.Expr {
	var subject ast.Expr
	forgeCall := false
	for _, elt := range n.Elts {
		kv, ok := elt.(*ast.KeyValueExpr)
		if !ok {
			continue
		}
		if key, ok := kv.Key.(*ast.Ident); ok && key.Name == "Subject" {
			subject = kv.Value
		}
		if sel, ok := kv.Value.(*ast.SelectorExpr); ok && sel.Sel.Name == "TypeForgeCall" {
			forgeCall = true
		}
	}
	if !forgeCall {
		return nil
	}

	return subject
}
