package github

import (
	"context"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// issueState is the per-repo open-issue data a since-filtered poll
// reconciles against — see mergeIssueDelta's own doc comment for why
// this alone isn't enough to trust a delta blindly. Held on Client
// rather than passed in from the caller: it has to survive across
// separate Fetch calls, the same reason lastRESTRate does.
type issueState struct {
	mu sync.Mutex

	// fetchedAt is, per repo (keyed by fullName), when a poll that read its
	// open issues began. A repo with no entry has never been read, so there is
	// nothing to filter *since* for it. It moves only for a repo the poll
	// actually fetched: a repo an incremental refresh skipped keeps its old
	// time, so the next poll that does fetch it still asks for everything
	// changed since it was last read.
	fetchedAt map[string]time.Time
	// issuesByRepo holds the last known full open-issue set per repo
	// (keyed by fullName), so a repo this client stops tracking doesn't
	// linger here forever.
	issuesByRepo map[string][]dashboard.Issue
	// reads is the newest read of each repo on its own, and readCount numbers
	// them, so a poll can tell which ones were saved while it ran.
	reads     map[string]singleRead
	readCount uint64
	// lastPollStarted is when the newest poll to have saved began.
	lastPollStarted time.Time
}

// singleRead is a read of every open issue of one repo.
type singleRead struct {
	number    uint64
	startedAt time.Time
	issues    []dashboard.Issue
}

// readsSoFar is what a poll notes as it begins, for commit.
func (s *issueState) readsSoFar() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.readCount
}

// since returns the value to send as the issues connection's own
// filterBy: {since: ...} argument for a poll of every repo: the oldest time any
// repo was read, nil when none has been.
func (s *issueState) since() *time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()

	return oldest(s.fetchedAt, nil)
}

// sinceFor is since for a poll of just names: nil when any of them has never
// been read, since then the poll has to ask for every open issue.
func (s *issueState) sinceFor(names []string) *time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(names) == 0 {
		return nil
	}
	for _, n := range names {
		if _, ok := s.fetchedAt[n]; !ok {
			return nil
		}
	}

	return oldest(s.fetchedAt, names)
}

// oldest is the earliest time in m among names (all of m when names is nil).
func oldest(m map[string]time.Time, names []string) *time.Time {
	var out *time.Time
	consider := func(t time.Time) {
		if out == nil || t.Before(*out) {
			out = &t
		}
	}
	if names == nil {
		for _, t := range m {
			consider(t)
		}

		return out
	}
	for _, n := range names {
		consider(m[n])
	}

	return out
}

// previousIssues returns fullName's own last known open-issue set, and
// whether this client has ever actually seen that repo before — a repo
// with no prior state (never tracked, or new since the last poll) can
// never be safely merged, since there's nothing to merge the delta into
// (see mergeIssueDelta).
func (s *issueState) previousIssues(fullName string) ([]dashboard.Issue, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	prev, ok := s.issuesByRepo[fullName]

	return prev, ok
}

// commit records a poll that began at pollStartedAt (the time captured right
// before its own query ran — not after, so a change landing mid-poll still has
// an updatedAt at or after the next poll's own since and isn't silently
// missed). fetchedNames are the repos the poll read and fetched their open
// issues: those replace the old ones and move to pollStartedAt. Every other repo in tracked
// keeps what it had, and anything not tracked any more is dropped.
//
// A repo read on its own while the poll ran (after readsBefore) takes that read
// instead, whichever of the two began first: the poll may have merged onto the
// rows the read replaced. Its earlier time makes the next poll ask again for
// whatever changed since.
//
// It returns the repos whose read began before the poll did: the board takes
// the poll's rows over those, so they have to be fetched again.
func (s *issueState) commit(pollStartedAt time.Time, readsBefore uint64, fetchedNames []string, fetched map[string][]dashboard.Issue, tracked []string) (overlapped []string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	wasFetched := make(map[string]bool, len(fetchedNames))
	for _, name := range fetchedNames {
		wasFetched[name] = true
	}
	times := make(map[string]time.Time, len(tracked))
	issues := make(map[string][]dashboard.Issue, len(tracked))
	for _, name := range tracked {
		if read, ok := s.reads[name]; ok && read.number > readsBefore {
			times[name] = read.startedAt
			issues[name] = read.issues
			if read.startedAt.Before(pollStartedAt) {
				overlapped = append(overlapped, name)
			}

			continue
		}
		if wasFetched[name] {
			// A repo whose reconciliation failed has no entry in fetched, so it
			// is forgotten and the next poll reads it from scratch.
			if list, ok := fetched[name]; ok {
				times[name] = pollStartedAt
				issues[name] = list
			}

			continue
		}
		if at, known := s.fetchedAt[name]; known {
			times[name] = at
			issues[name] = s.issuesByRepo[name]
		}
	}
	s.fetchedAt = times
	s.issuesByRepo = issues
	s.lastPollStarted = later(s.lastPollStarted, pollStartedAt)

	return overlapped
}

func later(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}

	return a
}

// refreshed saves a read of every open issue of one repo, begun at startedAt.
// An edit to a milestone changes no issue's updatedAt, so a since-filtered poll
// never reports it: without this the next one would merge onto the old rows and
// put them back. So the read is saved even over a poll that began after it, and
// the repo's time goes back to startedAt. A repo no poll has saved gets no time
// of its own here, or that alone would make the first poll ask only for what
// changed since.
//
// It reports whether a poll that began after startedAt had already saved,
// whether or not it read this repo.
func (s *issueState) refreshed(startedAt time.Time, fullName string, issues []dashboard.Issue) (overtaken bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if newer, ok := s.reads[fullName]; ok && newer.startedAt.After(startedAt) {
		return false
	}
	overtaken = s.lastPollStarted.After(startedAt)
	if s.reads == nil {
		s.reads = make(map[string]singleRead)
	}
	s.readCount++
	s.reads[fullName] = singleRead{number: s.readCount, startedAt: startedAt, issues: issues}

	if _, known := s.fetchedAt[fullName]; known {
		s.fetchedAt[fullName] = startedAt
		s.issuesByRepo[fullName] = issues
	}

	return overtaken
}

// mergeIssueDelta combines prev (fullName's last known full open-issue
// set) with delta (whatever a since-filtered query reported changed)
// into what should now be the complete set, reporting false when the
// result can't be trusted.
//
// A since-filtered issues(states: OPEN) query only ever reports an issue
// that's still open and was created or updated since the given time —
// there is no tombstone for one that closed in between, it simply stops
// appearing. So the merge alone can never tell "nothing changed" apart
// from "something closed and the delta just doesn't mention it." What
// can tell them apart is totalCount, the repo's own true current open
// count reported alongside the delta in the same query: if the merged
// set's size matches it, nothing closed (or something closed and an
// equal number of new issues opened, indistinguishable from here, but
// that's the same heuristic gap totalCount reconciliation always has —
// good enough per #381's own design, not a bug this function is
// responsible for closing). A mismatch means the caller needs a real
// refetch instead of trusting this merge.
//
// current is the repo's milestones as the same query read them (#6269): their
// counts include pull requests, so they can move with no issue in the delta. A
// delta issue's own milestone wins over them.
func mergeIssueDelta(prev, delta []dashboard.Issue, totalCount int, current []*dashboard.Milestone) ([]dashboard.Issue, bool) {
	byNumber := make(map[int]dashboard.Issue, len(prev)+len(delta))
	for _, i := range prev {
		byNumber[i.Number] = i
	}
	for _, i := range delta {
		byNumber[i.Number] = i
	}
	if len(byNumber) != totalCount {
		return nil, false
	}
	// A delta issue carries its milestone as it is now, so the unchanged
	// issues of that milestone take it as well.
	milestones := make(map[int]*dashboard.Milestone, len(current))
	for _, m := range current {
		milestones[m.Number] = m
	}
	for _, i := range delta {
		if i.Milestone != nil {
			milestones[i.Milestone.Number] = i.Milestone
		}
	}
	merged := make([]dashboard.Issue, 0, len(byNumber))
	for _, i := range byNumber {
		if i.Milestone != nil {
			if fresh, ok := milestones[i.Milestone.Number]; ok {
				i.Milestone = fresh
			}
		}
		merged = append(merged, i)
	}

	return merged, true
}

// reconcileIssues resolves every tracked repo's own final open-issue set
// for this poll: a repo whose delta merges cleanly against its previous
// state (or whose first-ever poll needed no merge at all — since is nil,
// so the "delta" is already the complete set) is used as-is; any other
// repo falls back to a real single-repo refetch via FetchRepo, the same
// scoped-fetch path a webhook delivery already uses (dashboard.
// RepoRefresher) — reused rather than duplicated, at the cost of that
// fallback call also re-fetching the repo's pull requests, which the
// batched query already has fresh regardless.
//
// Bounded concurrency, the same shape checkWebhooks already uses: a
// mismatch should be rare in ordinary use (most polls see no closures
// at all), so this only ever does real work for the repos that actually
// need it.
//
// unread names the repos whose refetch failed, which must not count as read.
// Those in result show the rows already held; those in failed have nothing to
// show, and are reported so the board keeps what it has and says so (#9222).
func (c *Client) reconcileIssues(ctx context.Context, tracked []graphqlRepo, sincePoll bool) (result map[string][]dashboard.Issue, unread map[string]bool, failed []string) {
	result = make(map[string][]dashboard.Issue, len(tracked))
	unread = make(map[string]bool)
	var mu sync.Mutex
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	var wg sync.WaitGroup

	for _, r := range tracked {
		fullName := r.Owner.Login + "/" + r.Name
		delta := make([]dashboard.Issue, 0, len(r.Issues.Nodes))
		for _, i := range r.Issues.Nodes {
			delta = append(delta, mapIssue(fullName, i))
		}
		withIssueCounts(delta, repoMilestones(r))

		if !sincePoll && len(delta) >= r.IssuesTotal.TotalCount {
			// The very first poll (or any poll made with no since at
			// all) already asked for everything — the "delta" is the
			// full set, nothing to merge. A repo with more open issues
			// than one page holds falls through to the full read below
			// (#5424).
			result[fullName] = delta

			continue
		}

		prev, hadPrev := c.issueState.previousIssues(fullName)
		if sincePoll && hadPrev {
			if merged, ok := mergeIssueDelta(prev, delta, r.IssuesTotal.TotalCount, repoMilestones(r)); ok {
				result[fullName] = merged

				continue
			}
		}

		wg.Add(1)
		go func(r graphqlRepo, fullName string, prev, delta []dashboard.Issue) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			issues, held, ok := c.refetchIssues(ctx, r, fullName, prev, delta)
			mu.Lock()
			defer mu.Unlock()
			if !ok {
				unread[fullName] = true
				failed = append(failed, fullName)

				return
			}
			result[fullName] = issues
			// Only a held repo gets an entry that matters.
			unread[fullName] = held
		}(r, fullName, prev, delta)
	}
	wg.Wait()
	slices.Sort(failed)

	return result, unread, failed
}

// refetchIssues reads every open issue of r. A full pass reads a long list this
// way every time, so when the read fails the rows held are kept, if the
// repository's count still matches them with delta laid over; held says so.
// FetchRepo reads the repository's pull requests too, so a failure to read
// those counts as a failed read here.
func (c *Client) refetchIssues(ctx context.Context, r graphqlRepo, fullName string, prev, delta []dashboard.Issue) (issues []dashboard.Issue, held, ok bool) {
	_, issues, err := c.FetchRepo(ctx, r.Owner.Login, r.Name, fullName)
	if err == nil {
		return issues, false, true
	}
	slog.Warn("issue reconciliation fallback refetch failed", "forge", dashboard.ForgeGitHub, "repo", fullName, "error", err)
	if len(prev) == 0 {
		return nil, false, false
	}
	issues, ok = mergeIssueDelta(prev, delta, r.IssuesTotal.TotalCount, repoMilestones(r))

	return issues, ok, ok
}

// repoMilestones maps the milestones a poll read for r.
func repoMilestones(r graphqlRepo) []*dashboard.Milestone {
	return mapMilestones(r.Milestones.Nodes)
}
