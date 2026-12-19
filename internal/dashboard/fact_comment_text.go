package dashboard

// CommentKind is which sort of comment a delivery wrote, in no forge's words.
type CommentKind string

const (
	// CommentConversation is a comment in the conversation of an issue or a pull
	// request.
	CommentConversation CommentKind = "conversation"
	// CommentOnCode is a comment on a line of a pull request's diff.
	CommentOnCode CommentKind = "onCode"
	// CommentReview is the text of a submitted review.
	CommentReview CommentKind = "review"
)

// CommentWrite is what a delivery did to a comment.
type CommentWrite string

const (
	// WriteCreated is a new comment, or a review just submitted.
	WriteCreated CommentWrite = "created"
	// WriteEdited is a comment whose text changed.
	WriteEdited CommentWrite = "edited"
	// WriteDeleted is a comment taken away.
	WriteDeleted CommentWrite = "deleted"
)

// CommentFact is the comment a review or comment delivery is about. It is the
// zero value when the delivery names none. It is kept apart from Fact's At,
// Verdict and Thread, which the comparisons with a read rest on: the text of a
// comment states nothing a row holds.
type CommentFact struct {
	// ID is the forge's own id for the comment, empty where the delivery has
	// none (a Forgejo review).
	ID     string `json:"id,omitempty"`
	Author string `json:"author,omitempty"`
	Body   string `json:"body,omitempty"`
	// At is when the comment was written, in Unix seconds, or 0 when the
	// delivery doesn't say. An edit still carries the time it was first written.
	At   int64       `json:"at,omitempty"`
	Kind CommentKind `json:"kind,omitempty"`
	// Write is empty for an action that neither wrote nor changed the text, such
	// as a dismissed review.
	Write CommentWrite `json:"write,omitempty"`
}

// Named says the delivery named a comment or review.
func (c CommentFact) Named() bool { return c.Kind != "" }
