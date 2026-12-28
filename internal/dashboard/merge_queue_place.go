package dashboard

// MergeQueueState says where a pull request stands with its merge queue.
type MergeQueueState string

// The two places a row can be told about.
const (
	MergeQueueQueued  MergeQueueState = "queued"
	MergeQueueDropped MergeQueueState = "dropped"
)

// MergeQueueReason is why a pull request left its queue without merging. The
// words for each are the client's.
type MergeQueueReason string

// The reasons a forge gives. MergeQueueNoReason is a forge that gave none or
// said it does not know, MergeQueueOtherReason one this server has no name for.
const (
	MergeQueueChecksFailed MergeQueueReason = "checks_failed"
	MergeQueueTimedOut     MergeQueueReason = "timeout"
	MergeQueueConflict     MergeQueueReason = "conflict"
	MergeQueueBranchRule   MergeQueueReason = "branch_rule"
	MergeQueueCleared      MergeQueueReason = "cleared"
	MergeQueueRemoved      MergeQueueReason = "removed"
	MergeQueueNoReason     MergeQueueReason = "none"
	MergeQueueOtherReason  MergeQueueReason = "other"
)

// MergeQueuePlace is a pull request's place in a merge queue, or the fact that
// it lost that place without merging.
type MergeQueuePlace struct {
	State MergeQueueState `json:"state"`
	// Position is the forge's own number for a queued entry, 0 when dropped.
	Position int `json:"position,omitempty"`
	// Unmergeable is true for a queued entry the forge says it cannot merge.
	Unmergeable bool `json:"unmergeable,omitempty"`
	// Reason is set on a dropped entry only.
	Reason MergeQueueReason `json:"reason,omitempty"`
	// Notice is Reason as a row's box says it, set in a response only.
	Notice *Notice `json:"notice,omitempty"`
}

// queued reports whether the pull request is waiting in a merge queue.
func (pr PullRequest) queued() bool {
	return pr.MergeQueuePlace != nil && pr.MergeQueuePlace.State == MergeQueueQueued
}

// dropped reports whether the pull request left its queue without merging and
// nothing has moved since.
func (pr PullRequest) dropped() bool {
	return pr.MergeQueuePlace != nil && pr.MergeQueuePlace.State == MergeQueueDropped
}
