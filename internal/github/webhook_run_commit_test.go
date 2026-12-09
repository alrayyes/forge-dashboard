package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

func runDelivery(body string) string {
	h := http.Header{}
	h.Set("X-GitHub-Event", "workflow_run")
	h.Set("X-GitHub-Delivery", "d1")

	return github.ReadDelivery(h, []byte(body)).RunCommit
}

func TestReadDelivery_AWorkflowRunNamesItsCommit(t *testing.T) {
	t.Parallel()

	got := runDelivery(`{"action":"requested","repository":{"full_name":"o/r","name":"r","owner":{"login":"o"}},` +
		`"workflow_run":{"id":9,"event":"push","head_sha":"abc1234def"}}`)

	assert.Equal(t, "abc1234def", got)
}

func TestReadDelivery_AWorkflowRunWithNoCommitNamesNone(t *testing.T) {
	t.Parallel()

	got := runDelivery(`{"action":"requested","repository":{"full_name":"o/r","name":"r","owner":{"login":"o"}},` +
		`"workflow_run":{"id":9,"event":"push"}}`)

	assert.Empty(t, got)
}

func TestReadDelivery_ACommitThatIsNotOneIsNotNamed(t *testing.T) {
	t.Parallel()

	got := runDelivery(`{"action":"requested","repository":{"full_name":"o/r","name":"r","owner":{"login":"o"}},` +
		`"workflow_run":{"id":9,"event":"push","head_sha":"not a sha"}}`)

	assert.Empty(t, got)
}
