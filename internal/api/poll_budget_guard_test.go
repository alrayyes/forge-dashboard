package api_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// Widening one wait at a time only moves a slow-runner flake to the next one,
// so every Eventually in this package takes pollBudget. Never is left alone: its
// window always runs to the end.
func TestEventually_EveryWaitUsesPollBudget(t *testing.T) {
	t.Parallel()

	files, err := filepath.Glob("*_test.go")
	require.NoError(t, err)

	fset := token.NewFileSet()
	var offenders []string
	waits := 0
	for _, name := range files {
		file, err := parser.ParseFile(fset, name, nil, 0)
		require.NoError(t, err)

		ast.Inspect(file, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if ok && isEventually(call) {
				waits++
				if reason := waitOffence(call); reason != "" {
					offenders = append(offenders, fset.Position(call.Pos()).String()+": "+reason)
				}
			}

			return true
		})
	}

	require.NotZero(t, waits, "found no Eventually calls to check")
	require.Empty(t, offenders)
}

func isEventually(call *ast.CallExpr) bool {
	fn, ok := call.Fun.(*ast.SelectorExpr)

	return ok && strings.HasPrefix(fn.Sel.Name, "Eventually")
}

// waitOffence says why an Eventually call breaks the rule, or "" if it doesn't.
func waitOffence(call *ast.CallExpr) string {
	if pkg, ok := call.Fun.(*ast.SelectorExpr).X.(*ast.Ident); !ok || (pkg.Name != "require" && pkg.Name != "assert") {
		return "call require or assert directly"
	}
	// (t, condition, waitFor, tick, msgAndArgs...)
	if window, ok := call.Args[2].(*ast.Ident); !ok || window.Name != "pollBudget" {
		return "wait within pollBudget"
	}

	return ""
}
