package dashboard

import "context"

// DeploymentHistoryState is what one deployment in an environment's history
// came to, or where it is while unfinished.
type DeploymentHistoryState string

// The states a listed deployment can be in: a DeploymentState once finished,
// an AttemptState until then.
const (
	HistorySucceeded DeploymentHistoryState = "success"
	HistoryFailed    DeploymentHistoryState = "failed"
	HistoryRunning   DeploymentHistoryState = "running"
	HistoryWaiting   DeploymentHistoryState = "waiting"
	HistoryApproval  DeploymentHistoryState = "approval"
)

// DeploymentHistoryEntry is one deployment of an environment. At is when it
// succeeded or failed, never when a later one replaced it.
type DeploymentHistoryEntry struct {
	State DeploymentHistoryState `json:"state"`
	// Live marks the one the environment runs now.
	Live bool `json:"live"`
	Deployment
}

// DeploymentHistory is the recent deployments of one environment, newest first.
type DeploymentHistory struct {
	Environment string `json:"environment"`
	// HistoryURL lists every deployment of the environment on the forge.
	HistoryURL string `json:"historyUrl,omitempty"`
	// More is true when the repository has older deployments of the
	// environment than the ones read.
	More  bool                     `json:"more"`
	Items []DeploymentHistoryEntry `json:"items"`
}

// DeploymentHistorian is implemented by a Source that can read one
// environment's deployments, on demand and never part of a refresh.
type DeploymentHistorian interface {
	GetDeploymentHistory(ctx context.Context, owner, name, environment string) (DeploymentHistory, error)
}
