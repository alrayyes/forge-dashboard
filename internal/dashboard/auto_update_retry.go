package dashboard

import (
	"context"
	"time"
)

// RetryAutoUpdate tries a failed automatic branch update again without waiting
// out its wait, and reports false when the pull request has no failure to
// retry. It doesn't wait for the call to the forge: the outcome reaches
// subscribers like any other pass's. The failure stands until then, and nothing
// is sent if automatic updates have been turned off meanwhile.
func (a *Aggregator) RetryAutoUpdate(ctx context.Context, forge Forge, repo string, number int) bool {
	if !a.expireUpdateAttempt(forge, repo, number) {
		return false
	}
	a.WriteSoon(ctx)

	return true
}

// expireUpdateAttempt ends the wait of a failed update, keeping its failure.
func (a *Aggregator) expireUpdateAttempt(forge Forge, repo string, number int) bool {
	if a.autoUpdate == nil {
		return false
	}
	key := dependabotPRKey(PullRequest{Forge: forge, Repo: repo, Number: number})

	a.autoUpdate.updateMu.Lock()
	defer a.autoUpdate.updateMu.Unlock()
	attempt, ok := a.autoUpdate.updateAttempts[key]
	if !ok || attempt.failure == nil {
		return false
	}
	attempt.at = time.Time{}
	a.autoUpdate.updateAttempts[key] = attempt

	return true
}
