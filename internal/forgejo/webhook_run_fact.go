package forgejo

import (
	"encoding/json"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// readRunFact is what an Actions run delivery says of its run: that it ended,
// and how (Forgejo's ActionPayload, modules/structs/hook.go). It says nothing
// of the run's jobs, so it can't stand for a check. The body's own keys decide,
// not the event header: the signature covers the body only. Nil unless the body
// names the repository, the run, its commit and an ending it knows.
func readRunFact(body []byte, fullName string) *dashboard.RunFact {
	var p struct {
		Action string `json:"action"`
		Run    *struct {
			ID        int64  `json:"id"`
			CommitSHA string `json:"commit_sha"`
		} `json:"run"`
	}
	if fullName == "" || json.Unmarshal(body, &p) != nil || p.Run == nil || p.Run.ID <= 0 || !isCommitSHA(p.Run.CommitSHA) {
		return nil
	}
	var conclusion dashboard.CheckConclusion
	switch p.Action {
	case "success":
		conclusion = dashboard.CheckConclusionSuccess
	case "failure":
		conclusion = dashboard.CheckConclusionFailure
	default:
		return nil
	}

	return &dashboard.RunFact{
		Forge: dashboard.ForgeForgejo, Repo: fullName, Commit: strings.ToLower(p.Run.CommitSHA), RunID: p.Run.ID,
		Status: dashboard.CheckStatusCompleted, Conclusion: conclusion,
	}
}
