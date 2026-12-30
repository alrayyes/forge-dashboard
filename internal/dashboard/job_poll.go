package dashboard

import (
	"cmp"
	"maps"
	"slices"
	"time"
)

// jobReposPerInterval is how many repo reads a forge's unfinished jobs may
// cost between them in one base interval.
const jobReposPerInterval = 10

// readsJobsEveryPoll is whether forge says nothing when a job starts or passes
// and costs no budget to ask: no check webhooks, and no request limit. False
// for a forge this build doesn't know.
func readsJobsEveryPoll(forge Forge) bool {
	c, _ := CapabilitiesOf(forge)

	return !c.ChecksViaWebhook && c.RateLimitKind == RateLimitKindUnlimited
}

// hasUnfinishedJobs is whether a job of pr is queued or running. A wait with no
// job behind it (PendingChecks) is not one: it can last for good.
func hasUnfinishedJobs(pr PullRequest) bool {
	return pr.CI == CIPending && pr.Checks.Running+pr.Checks.Waiting > len(pr.PendingChecks)
}

// jobRepo is one repo with an unfinished job, on a forge read for those.
type jobRepo struct {
	forge Forge
	name  string
}

func (r jobRepo) key() string { return "jobs/" + string(r.forge) + "/" + r.name }

func repoOf(ref PullRequestRef) jobRepo { return jobRepo{forge: ref.Forge, name: ref.FullName} }

func branchRepo(b MainBranch) jobRepo { return jobRepo{forge: b.Forge, name: b.FullName} }

// jobRepos is the repos read by turns: those with an unfinished job on a pull
// request or on the default branch.
func jobRepos(items []pendingItem, branches []MainBranch) map[jobRepo]struct{} {
	repos := make(map[jobRepo]struct{})
	for _, it := range items {
		if it.unfinishedJobs && readsJobsEveryPoll(it.ref.Forge) {
			repos[repoOf(it.ref)] = struct{}{}
		}
	}
	for _, b := range branches {
		if b.Checks.Running+b.Checks.Waiting > 0 && readsJobsEveryPoll(b.Forge) {
			repos[branchRepo(b)] = struct{}{}
		}
	}

	return repos
}

// jobShare is how many of a forge's repos with unfinished jobs a tick reads:
// jobReposPerInterval, or more when that many would leave one unread for longer
// than pendingPollCap.
func jobShare(repos int, base time.Duration) int {
	ticks := max(int(pendingPollCap/base), 1)

	return max(jobReposPerInterval, (repos+ticks-1)/ticks)
}

// jobReads decides, for each repo with unfinished jobs, whether this tick reads
// it: each forge's share, the longest unread first. A repo it lists is read for
// this and nothing else, so the own back-offs of its pull requests and default
// branch cost no reads on top. It lists none while nobody is using the dashboard, when they all back off
// like any other.
func (a *Aggregator) jobReads(repos map[jobRepo]struct{}, now time.Time, base time.Duration) map[jobRepo]bool {
	if base <= 0 || a.activity.Idle() {
		return nil
	}

	longestUnread := slices.SortedFunc(maps.Keys(repos), func(x, y jobRepo) int {
		return cmp.Or(a.pendingSched.readAt(x.key()).Compare(a.pendingSched.readAt(y.key())), cmp.Compare(x.name, y.name))
	})
	total := make(map[Forge]int)
	for _, r := range longestUnread {
		total[r.forge]++
	}

	reads := make(map[jobRepo]bool, len(repos))
	picked := make(map[Forge]int)
	for _, r := range longestUnread {
		// A tick that lands within half an interval of the repo's last read
		// doesn't read it again.
		read := picked[r.forge] < jobShare(total[r.forge], base) && !now.Add(base/2).Before(a.pendingSched.readAt(r.key()).Add(base))
		reads[r] = read
		if read {
			picked[r.forge]++
			a.pendingSched.markRead(r.key(), now)
		}
	}

	return reads
}
