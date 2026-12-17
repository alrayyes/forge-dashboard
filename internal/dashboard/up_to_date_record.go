package dashboard

import "slices"

// RecordUpToDate notes that the forge refused an Update branch on
// forge/repo#number because the branch has nothing to catch up on. That is the
// forge's own answer, so the row stops reading as behind at once and Merge is
// offered again. A read that started before this call can't take it back; a
// later one is the forge's fresh word and replaces it.
func (a *Aggregator) RecordUpToDate(forge Forge, repo string, number int) {
	key := settledKey(forge, repo, number)

	a.mu.Lock()
	// Kept for a pull request that isn't on the board too: a read in flight may
	// be about to list it.
	a.botMu.Lock()
	a.upToDateOverrides[key] = a.fetchSeq.Load()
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
	next.PullRequests[idx].Behind = false
	a.snap = next
	a.mu.Unlock()

	a.notify(next)
}

// settleUpToDateOverrides keeps a pull request not behind for reads that began
// before the refusal, and drops the record once a later read has spoken. The
// caller holds mu.
func (a *Aggregator) settleUpToDateOverrides(prs []PullRequest, seq uint64, covers func(Forge, string) bool, read readRows) {
	a.botMu.Lock()
	defer a.botMu.Unlock()

	if len(a.upToDateOverrides) == 0 {
		return
	}
	for i := range prs {
		key := settledKey(prs[i].Forge, prs[i].Repo, prs[i].Number)
		since, ok := a.upToDateOverrides[key]
		if !ok || !covers(prs[i].Forge, prs[i].Repo) || !read.has(key) {
			continue
		}
		if seq <= since {
			prs[i].Behind = false

			continue
		}
		delete(a.upToDateOverrides, key)
	}
	listed := listedByKey(prs)
	for key, since := range a.upToDateOverrides {
		if _, ok := listed[key]; !ok && seq > since && botGone(key, covers) {
			delete(a.upToDateOverrides, key)
		}
	}
}
