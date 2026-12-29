package dashboard

import "time"

// Environments is what is live, failed, waiting and running in the
// environments of one repository.
type Environments struct {
	// Total is how many environments the deployments read name, torn-down ones
	// left out. Items may hold fewer.
	Total int `json:"total"`
	// HistoryComplete is true when every deployment the repository has was
	// read, so an environment with no Live has never had one. Otherwise only the
	// newest ones were read.
	HistoryComplete bool          `json:"historyComplete"`
	Items           []Environment `json:"items"`
}

// Environment is one deployment environment.
type Environment struct {
	Name string `json:"name"`
	// HistoryURL is the environment's deployments on the forge.
	HistoryURL string `json:"historyUrl,omitempty"`
	// Finished is the newest deployment that succeeded or failed.
	Finished *FinishedDeployment `json:"finished,omitempty"`
	// Live is the newest deployment that succeeded.
	Live *Deployment `json:"live,omitempty"`
	// Attempt is the newest deployment, while it hasn't finished.
	Attempt *DeploymentAttempt `json:"attempt,omitempty"`
	// Behind is how many commits the default branch is past Live's. Zero is up
	// to date and nil is unknown.
	Behind *int `json:"behind,omitempty"`
}

// Deployment is one deployment of one commit.
type Deployment struct {
	Tag     string `json:"tag,omitempty"`
	SHA     string `json:"sha"`
	FullSHA string `json:"fullSha"`
	// At is when it succeeded or failed, or for an attempt when it got to where
	// it is. It is nil when the forge's answer doesn't say.
	At    *time.Time       `json:"at,omitempty"`
	Actor *DeploymentActor `json:"actor,omitempty"`
	// RunID and RunURL are the Actions run that made it, when its link names one
	// in this repository on the forge.
	RunID  int64  `json:"runId,omitempty"`
	RunURL string `json:"runUrl,omitempty"`
	// Address is where the environment is served, as the deployment says it.
	Address string `json:"address,omitempty"`
}

// DeploymentActor is who started a deployment.
type DeploymentActor struct {
	Login     string `json:"login"`
	AvatarURL string `json:"avatarUrl,omitempty"`
	URL       string `json:"url,omitempty"`
}

// FinishedDeployment is a deployment that succeeded or failed.
type FinishedDeployment struct {
	State DeploymentState `json:"state"`
	Deployment
}

// AttemptState is where an unfinished deployment is.
type AttemptState string

// The states an unfinished deployment can be in.
const (
	// AttemptRunning is queued, pending or in progress.
	AttemptRunning AttemptState = "running"
	// AttemptWaiting is held by the forge with nobody to ask, such as a wait
	// timer.
	AttemptWaiting AttemptState = "waiting"
	// AttemptApproval is waiting for a required reviewer.
	AttemptApproval AttemptState = "approval"
)

// DeploymentAttempt is a deployment that hasn't finished.
type DeploymentAttempt struct {
	State AttemptState `json:"state"`
	// CanApprove is true when the forge says the owner is one of the reviewers
	// it waits for.
	CanApprove bool `json:"canApprove,omitempty"`
	// CannotApprove says why not, on an attempt waiting for approval.
	CannotApprove ApproveBlock `json:"cannotApprove,omitempty"`
	// Environments are those one approval of the run deploys to, by name,
	// this one among them. Only with CanApprove.
	Environments []string `json:"environments,omitempty"`
	Deployment
}

// EnvironmentsError says why a repository's deployments are missing or old.
type EnvironmentsError string

// The reasons a repository's deployments can't be shown.
const (
	// EnvironmentsForbidden is a repository the token may not read deployments
	// of.
	EnvironmentsForbidden EnvironmentsError = "forbidden"
	// EnvironmentsUnreadable is a read that failed. Environments keeps the last
	// answer, when there is one.
	EnvironmentsUnreadable EnvironmentsError = "unreadable"
)
