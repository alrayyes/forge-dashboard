package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestIsWorkflowFile(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]bool{
		"ci.yaml": true, "ci.yml": true, "ci.json": false, "": false, ".yml": false,
		"../ci.yml": false, "a/ci.yml": false, "a\\ci.yml": false, "ci.yml?x=1": false, "ci%2F.yml": false,
	} {
		assert.Equal(t, want, dashboard.IsWorkflowFile(name), name)
	}
}
