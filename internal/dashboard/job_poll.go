package dashboard

import "time"

// jobReposPerInterval is how many repo reads a forge's unfinished jobs may
// cost between them in one base interval, on average. With more repos than
// this they are each read less often.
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

// jobPollCaps is, per forge whose unfinished jobs are read on a short gap, the
// longest one of them is left between polls: the base interval, stretched so
// that all the repos holding one cost no more than jobReposPerInterval reads an
// interval, and never past pendingPollCap.
func jobPollCaps(items []pendingItem, base time.Duration) map[Forge]time.Duration {
	repos := make(map[Forge]map[string]struct{})
	for _, it := range items {
		if !it.unfinishedJobs || !readsJobsEveryPoll(it.ref.Forge) {
			continue
		}
		if repos[it.ref.Forge] == nil {
			repos[it.ref.Forge] = make(map[string]struct{})
		}
		repos[it.ref.Forge][it.ref.FullName] = struct{}{}
	}

	caps := make(map[Forge]time.Duration, len(repos))
	for forge, of := range repos {
		intervals := (len(of) + jobReposPerInterval - 1) / jobReposPerInterval
		caps[forge] = min(base*time.Duration(intervals), pendingPollCap)
	}

	return caps
}

// longestWait is the longest it is left between polls while it reads the same.
func longestWait(it pendingItem, jobCaps map[Forge]time.Duration) time.Duration {
	if capped, ok := jobCaps[it.ref.Forge]; ok && it.unfinishedJobs {
		return capped
	}

	return pendingPollCap
}
