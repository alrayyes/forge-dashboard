package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

const signalRepository = `"repository":{"full_name":"octo-demo/widgets","name":"widgets","owner":{"login":"octo-demo"},"default_branch":"main"}`

const signalSHA = "0123456789abcdef0123456789abcdef01234567"

func signalOf(event, body string) *dashboard.ApprovalSignal {
	h := http.Header{}
	h.Set("X-GitHub-Event", event)

	return github.ReadDelivery(h, []byte("{"+body+","+signalRepository+"}")).Approval
}

func wantSignal(state dashboard.ApprovalState) *dashboard.ApprovalSignal {
	return &dashboard.ApprovalSignal{
		Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", State: state, RunID: 9,
		HeadSHA: signalSHA, HeadBranch: "feature", DefaultBranch: "main",
	}
}

func TestReadDelivery_AHeldPullRequestRunSignalsIt(t *testing.T) {
	t.Parallel()
	for _, event := range []string{"pull_request", "pull_request_target"} {
		want := wantSignal(dashboard.ApprovalRunHeld)
		want.HeadOwner, want.PullRequest = "someone", 4

		got := signalOf("workflow_run", `"action":"completed","workflow_run":{"id":9,"event":"`+event+`","status":"completed","conclusion":"action_required","head_sha":"`+signalSHA+`","head_branch":"feature","head_repository":{"owner":{"login":"someone"}},"pull_requests":[{"number":4}]}`)

		assert.Equal(t, want, got, event)
	}
}

func TestReadDelivery_AHeldPushRunSignalsNothing(t *testing.T) {
	t.Parallel()

	got := signalOf("workflow_run", `"action":"completed","workflow_run":{"id":9,"event":"push","status":"completed","conclusion":"action_required","head_sha":"`+signalSHA+`","head_branch":"main"}`)

	assert.Nil(t, got, "the default branch's own notification covers it")
}

func TestReadDelivery_AWaitingRunOrJobOrDeploymentSignalsIt(t *testing.T) {
	t.Parallel()
	for name, delivery := range map[string][2]string{
		"run":        {"workflow_run", `"action":"requested","workflow_run":{"id":9,"event":"push","status":"waiting","head_sha":"` + signalSHA + `","head_branch":"feature"}`},
		"job":        {"check_run", `"action":"created","check_run":{"status":"waiting","head_sha":"` + signalSHA + `","html_url":"https://github.example/octo-demo/widgets/actions/runs/9/job/77","check_suite":{"head_branch":"feature"}}`},
		"deployment": {"deployment_status", `"action":"created","deployment_status":{"state":"waiting"},"deployment":{"sha":"` + signalSHA + `","ref":"feature"},"workflow_run":{"id":9,"head_sha":"` + signalSHA + `","head_branch":"feature"}`},
	} {
		assert.Equal(t, wantSignal(dashboard.ApprovalRunWaiting), signalOf(delivery[0], delivery[1]), name)
	}
}

func TestReadDelivery_AFinishedRunSignalsItsEnd(t *testing.T) {
	t.Parallel()

	got := signalOf("workflow_run", `"action":"completed","workflow_run":{"id":9,"event":"push","status":"completed","conclusion":"success","head_sha":"`+signalSHA+`","head_branch":"feature"}`)

	assert.Equal(t, wantSignal(dashboard.ApprovalRunEnded), got)
}

func TestReadDelivery_WhatIsNotWaitingSignalsNothing(t *testing.T) {
	t.Parallel()
	for name, delivery := range map[string][2]string{
		"running":   {"workflow_run", `"action":"in_progress","workflow_run":{"id":9,"status":"in_progress","head_sha":"` + signalSHA + `"}`},
		"other app": {"check_run", `"action":"created","check_run":{"status":"waiting","head_sha":"` + signalSHA + `","html_url":"https://ci.example/build/3"}`},
		"no commit": {"workflow_run", `"action":"requested","workflow_run":{"id":9,"status":"waiting"}`},
	} {
		assert.Nil(t, signalOf(delivery[0], delivery[1]), name)
	}
}
