package dashboard

import "time"

// DetailsFreshness says when a dialog's content was read from the forge and,
// when the forge couldn't be read just now, why the content shown is the last
// read instead (#5087). Matches components.schemas.DetailsFreshness, embedded
// in each details answer. It names no forge: a client treats every forge's
// answer alike.
type DetailsFreshness struct {
	// ReadAt is RFC 3339: when the forge was last read for this content.
	ReadAt string `json:"readAt,omitempty"`
	// Stale is set only when the forge couldn't be read and ReadAt is older.
	Stale *DetailsStale `json:"stale,omitempty"`
	// Current is set only on a kept copy answered without asking the forge
	// (cached=true), when the server can vouch that nothing it shows has changed
	// since the read: a client may skip the live read. Absent means read live.
	Current bool `json:"current,omitempty"`
	// Partial is set on a `cached=true` answer built from a webhook delivery
	// alone: the description (and an issue's state) are the forge's own words,
	// but comments, reactions and references were not read, so what the answer
	// lists of them is empty and not a claim. Current is never set with it.
	Partial bool `json:"partial,omitempty"`
}

// DetailsStale is why a dialog shows its last read.
type DetailsStale struct {
	// Reason is the failure, as the error answer would have said it.
	Reason string `json:"reason"`
	// ResetsAt is when a spent rate limit lifts, set only where it is known.
	ResetsAt *time.Time `json:"resetsAt,omitempty"`
}
