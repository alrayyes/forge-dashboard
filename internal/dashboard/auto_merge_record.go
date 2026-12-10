package dashboard

import (
	"slices"
	"strings"
)

// ScheduledMergeForgetter is a source that remembers merges scheduled on its
// forge between listings, and has to be told one was cancelled here.
type ScheduledMergeForgetter interface {
	ForgetScheduledMerge(owner, name string, number int)
}

// autoMergeOverride is an auto-merge state this app just set on the forge, and
// the newest fetch that had started when it did. A fetch that began earlier may
// have read the old state, so it can't undo it (#6437).
type autoMergeOverride struct {
	on  bool
	seq uint64
}

func (o autoMergeOverride) put(pr *PullRequest) {
	on := o.on
	pr.AutoMergeEnabled = &on
	pr.AutoMergeHeldBy = ""
	// Armed or cancelled here, so a person's act, whatever the last fetch read.
	pr.AutoMergeByAutomation = false
	if on {
		pr.AutoMergeHeldBy = AutoMergeHeldByForge

		return
	}
	// GitHub reads viewerCanEnableAutoMerge as false while auto-merge is on, so
	// a row read then carries a refusal that no longer holds. Unknown (nil)
	// isn't a refusal, and the next fetch reads the real answer (#6698).
	pr.AutoMergeAllowed = nil
}

// RecordAutoMerge notes that the forge accepted turning its own auto-merge on
// or off for forge/repo#number: the snapshot says so and subscribers are told.
// Only a fetch that starts after this call can say otherwise. An intent this
// app holds is not on the snapshot, so it needs Republish instead.
func (a *Aggregator) RecordAutoMerge(forge Forge, repo string, number int, on bool) {
	key := settledKey(forge, repo, number)
	if !on {
		a.forgetScheduledMerge(forge, repo, number)
	}

	a.mu.Lock()
	// Kept for a pull request that isn't on the board too: a fetch in flight
	// may be about to list it.
	o := autoMergeOverride{on: on, seq: a.fetchSeq.Load()}
	a.botMu.Lock()
	a.autoMergeOverrides[key] = o
	a.botMu.Unlock()

	idx := slices.IndexFunc(a.snap.PullRequests, func(pr PullRequest) bool {
		return settledKey(pr.Forge, pr.Repo, pr.Number) == key
	})
	if idx >= 0 {
		next := a.snap
		next.PullRequests = slices.Clone(a.snap.PullRequests)
		o.put(&next.PullRequests[idx])
		a.snap = next
	}
	snap := a.snap
	a.mu.Unlock()

	a.notify(snap)
}

func (a *Aggregator) forgetScheduledMerge(forge Forge, repo string, number int) {
	owner, name, ok := strings.Cut(repo, "/")
	if !ok {
		return
	}
	for _, src := range a.sources {
		if f, can := src.(ScheduledMergeForgetter); can && src.Forge() == forge {
			f.ForgetScheduledMerge(owner, name, number)
		}
	}
}

// settleAutoMergeOverrides is settleBoxOverrides for auto-merge: it puts the
// state this app set back over a fetch that started before it, and forgets it
// once a later fetch has read the pull request. The caller holds mu.
func (a *Aggregator) settleAutoMergeOverrides(prs []PullRequest, seq uint64, covers func(Forge, string) bool, read readRows) {
	a.botMu.Lock()
	defer a.botMu.Unlock()

	if len(a.autoMergeOverrides) == 0 {
		return
	}
	for i := range prs {
		key := settledKey(prs[i].Forge, prs[i].Repo, prs[i].Number)
		o, ok := a.autoMergeOverrides[key]
		if !ok || !covers(prs[i].Forge, prs[i].Repo) || !read.has(key) {
			continue
		}
		if seq <= o.seq {
			o.put(&prs[i])

			continue
		}
		delete(a.autoMergeOverrides, key)
	}
	listed := listedByKey(prs)
	for key, o := range a.autoMergeOverrides {
		if _, ok := listed[key]; !ok && seq > o.seq && botGone(key, covers) {
			delete(a.autoMergeOverrides, key)
		}
	}
}
