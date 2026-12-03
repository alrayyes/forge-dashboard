package forgejo

import (
	"encoding/json"
	"fmt"

	gitea "code.gitea.io/sdk/gitea"
)

// listedJob is a job as a run's job list sends it. Forgejo names its attempt
// "attempt", where the SDK's ActionWorkflowJob reads "run_attempt", which
// Forgejo doesn't send, and the SDK reads no "task_id".
type listedJob struct {
	gitea.ActionWorkflowJob
	Attempt int64  `json:"attempt"`
	TaskID  *int64 `json:"task_id"`
}

// neverRan reports whether no runner has picked the job's attempt up: Forgejo
// gives it no task, or still has it blocked on the jobs it needs.
func (j *listedJob) neverRan() bool {
	return j.Status == "blocked" || (j.TaskID != nil && *j.TaskID == 0)
}

// job is the SDK's job with the attempt filled from Forgejo's name. Forgejo
// numbers attempts per job, so inside this adapter RunAttempt is the job's own,
// and a check carries it as JobAttempt.
func (j *listedJob) job() *gitea.ActionWorkflowJob {
	out := j.ActionWorkflowJob
	if out.RunAttempt == 0 {
		out.RunAttempt = j.Attempt
	}

	return &out
}

func sdkJobs(listed []*listedJob) []*gitea.ActionWorkflowJob {
	if listed == nil {
		return nil
	}
	out := make([]*gitea.ActionWorkflowJob, len(listed))
	for i, j := range listed {
		out[i] = j.job()
	}

	return out
}

// decodeJobsPage reads a page of a run's jobs, in either shape a server sends
// it: the wrapper with its total, or the bare array, whose total is 0.
func decodeJobsPage(body []byte) ([]*listedJob, int, error) {
	var wrapped struct {
		TotalCount int64        `json:"total_count"`
		Jobs       []*listedJob `json:"jobs"`
	}
	if err := json.Unmarshal(body, &wrapped); err == nil {
		return wrapped.Jobs, int(wrapped.TotalCount), nil
	}
	var bare []*listedJob
	if err := json.Unmarshal(body, &bare); err != nil {
		return nil, 0, fmt.Errorf("forgejo: unmarshal action run jobs response: %w", err)
	}

	return bare, 0, nil
}
