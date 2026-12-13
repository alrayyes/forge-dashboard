package dashboard

import "slices"

// RecordConflictConfirmed notes that the forge refused an Update branch on
// forge/repo#number and named the conflict. That is the forge saying so, so a
// row that was only waiting on it shows the conflict as confirmed, and so does
// one still checking, which the refusal settles as conflicting. A row the board
// shows as anything else is left alone. The next fetch reads the same verdict from the forge client, which keeps the
// refusal for as long as the branches stay where they were.
// A read that started before this call can't take it back.
func (a *Aggregator) RecordConflictConfirmed(forge Forge, repo string, number int) {
	key := settledKey(forge, repo, number)

	a.mu.Lock()
	// Kept for a pull request that isn't on the board too: a read in flight may
	// be about to list it.
	a.botMu.Lock()
	a.conflictOverrides[key] = a.fetchSeq.Load()
	a.botMu.Unlock()

	idx := slices.IndexFunc(a.snap.PullRequests, func(pr PullRequest) bool {
		return settledKey(pr.Forge, pr.Repo, pr.Number) == key
	})
	if idx < 0 {
		a.mu.Unlock()

		return
	}
	next := a.snap
	next.PullRequests = slices.Clone(a.snap.PullRequests)
	confirmConflict(&next.PullRequests[idx])
	a.snap = next
	a.mu.Unlock()

	a.notify(next)
}

// confirmConflict marks pr's conflict as confirmed, if it shows one or is still
// being checked.
func confirmConflict(pr *PullRequest) {
	if pr.MergeStatus != MergeConflicting && pr.MergeStatus != MergeChecking {
		return
	}
	pr.MergeStatus = MergeConflicting
	confirmed := true
	pr.ConflictConfirmed = &confirmed
}

// settleConflictOverrides is settleBoxOverrides for a confirmed conflict. The
// caller holds mu.
func (a *Aggregator) settleConflictOverrides(prs []PullRequest, seq uint64, covers func(Forge, string) bool, read readRows) {
	a.botMu.Lock()
	defer a.botMu.Unlock()

	if len(a.conflictOverrides) == 0 {
		return
	}
	for i := range prs {
		key := settledKey(prs[i].Forge, prs[i].Repo, prs[i].Number)
		since, ok := a.conflictOverrides[key]
		if !ok || !covers(prs[i].Forge, prs[i].Repo) || !read.has(key) {
			continue
		}
		if seq <= since {
			confirmConflict(&prs[i])

			continue
		}
		delete(a.conflictOverrides, key)
	}
	listed := listedByKey(prs)
	for key, since := range a.conflictOverrides {
		if _, ok := listed[key]; !ok && seq > since && botGone(key, covers) {
			delete(a.conflictOverrides, key)
		}
	}
}
