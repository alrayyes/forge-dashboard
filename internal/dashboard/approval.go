package dashboard

import "time"

// Approval is the runs of one pull request's or default branch's head that the
// linked user can approve, one "Needs you" line. A row with none has no
// Approval. Matches components.schemas.Approval.
type Approval struct {
	Runs []ApprovalRun `json:"runs"`
	Hiding
}

// ApprovalRun is one run waiting for an approval.
type ApprovalRun struct {
	RunID int64  `json:"runId"`
	Name  string `json:"name"`
	// URL is the run's page.
	URL string `json:"url"`
	// HeadSHA is the commit the run is of, and HeadOwner the owner of the
	// repository it is in.
	HeadSHA   string `json:"headSha"`
	HeadOwner string `json:"headOwner,omitempty"`
	// Deployment says it waits for a deployment review, not to start at all.
	Deployment bool `json:"deployment"`
	// Environments are those of a deployment review the user can approve, by
	// name, and Tag the tag the deployment is of, when it is of one.
	Environments []string `json:"environments,omitempty"`
	Tag          string   `json:"tag,omitempty"`
	// Since is when the run was created, nil when the forge doesn't say.
	Since *time.Time `json:"since,omitempty"`
}
