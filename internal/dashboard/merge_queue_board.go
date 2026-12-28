package dashboard

import (
	"slices"
	"time"
)

// A read says which pull requests are queued, but nothing says afterwards why
// one no longer is: that is in the delivery alone. So a drop is remembered and
// put back on each read, for as long as the row's head is the one that was
// queued. A row keeps it from then on, restarts included.

// QueueExit is a delivery saying a pull request left its merge queue without
// merging.
type QueueExit struct {
	Number int
	// Head is the head commit the delivery names, empty when it names none.
	Head   string
	Reason MergeQueueReason
	// By is the login of whoever caused the delivery.
	By string
	// Quiet is set when the viewer took it out, so the row goes back to normal.
	Quiet bool
}

// queueKey is the pull request a queue memory is about.
type queueKey struct {
	forge  Forge
	repo   string
	number int
}

func queueKeyOf(pr PullRequest) queueKey { return queueKey{pr.Forge, pr.Repo, pr.Number} }

// queueSeen is the head a read last showed a pull request queued at. A delivery
// may name a newer one, pushed to take it out of the queue.
type queueSeen struct {
	head string
	at   time.Time
	// failed counts the timeline lookups that errored since it was last seen
	// queued.
	failed int
}

type queueDrop struct {
	head   string
	reason MergeQueueReason
	quiet  bool
	// seq is the newest read begun by the time of the delivery.
	seq uint64
	at  time.Time
}

func (d queueDrop) place() *MergeQueuePlace {
	if d.quiet {
		return nil
	}

	return &MergeQueuePlace{State: MergeQueueDropped, Reason: d.reason}
}

// leaveQueue records e and says whether it changed a row. An exit of a commit
// that is no longer the head says nothing about the row.
func (b *board) leaveQueue(forge Forge, repo string, e QueueExit, seq uint64, at time.Time) bool {
	key := queueKey{forge, repo, e.Number}
	i := slices.IndexFunc(b.snap.PullRequests, func(pr PullRequest) bool { return queueKeyOf(pr) == key })
	head := e.Head
	if seen, ok := b.queueSeen[key]; ok {
		head = seen.head
	} else if i >= 0 && b.snap.PullRequests[i].queued() {
		head = b.snap.PullRequests[i].HeadSHA
	}
	if head == "" && i >= 0 {
		head = b.snap.PullRequests[i].HeadSHA
	}
	if e.Head != "" && e.Head != head || i >= 0 && b.snap.PullRequests[i].HeadSHA != head {
		return false
	}
	if _, held := b.queueDrops[key]; !held && len(b.queueDrops) >= maxPendingFacts {
		return false
	}
	drop := queueDrop{head: head, reason: e.Reason, quiet: e.Quiet, seq: seq, at: at}
	b.queueDrops[key] = drop
	if i < 0 {
		return false
	}
	b.snap.PullRequests = slices.Clone(b.snap.PullRequests)
	b.snap.PullRequests[i].MergeQueuePlace = drop.place()

	return true
}

// queueExited is leaveQueue on the board on show, told to subscribers.
func (a *Aggregator) queueExited(forge Forge, repo string, e QueueExit) {
	a.mu.Lock()
	next := a.clone()
	wrote := next.leaveQueue(forge, repo, e, a.currentSeq(), time.Now())
	a.board = next
	a.mu.Unlock()
	if wrote {
		a.notify(next.snap)
	}
}

// keepQueuePlaces puts the drops on the rows, in place, of a read numbered seq,
// and notes which pull requests it found queued.
func (b *board) keepQueuePlaces(prs []PullRequest, seq uint64, at time.Time) {
	restored := b.droppedRows()
	for i := range prs {
		pr := &prs[i]
		key := queueKeyOf(*pr)
		drop, dropped := b.queueDrops[key]
		// A read begun since the delivery knows better: of a new commit, or of
		// the pull request queued again.
		if dropped && seq > drop.seq && (drop.head != pr.HeadSHA || pr.queued()) {
			delete(b.queueDrops, key)
			dropped = false
		}
		switch {
		case dropped && drop.head == pr.HeadSHA:
			pr.MergeQueuePlace = drop.place()
		case pr.queued():
			b.seeQueued(key, pr.HeadSHA, at)
		default:
			if was, ok := restored[key]; ok && was.HeadSHA == pr.HeadSHA {
				pr.MergeQueuePlace = was.MergeQueuePlace
			}
		}
	}
}

// droppedRows is the rows on show that say the queue dropped them, which after
// a restart is all there is to say so.
func (b *board) droppedRows() map[queueKey]PullRequest {
	rows := make(map[queueKey]PullRequest)
	for _, pr := range b.snap.PullRequests {
		if pr.dropped() {
			rows[queueKeyOf(pr)] = pr
		}
	}

	return rows
}

// seeQueued remembers the head a read showed queued, within the bound.
func (b *board) seeQueued(key queueKey, head string, at time.Time) {
	if _, seen := b.queueSeen[key]; seen || len(b.queueSeen) < maxPendingFacts {
		b.queueSeen[key] = queueSeen{head: head, at: at}
	}
}
