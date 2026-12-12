package dashboard

import (
	"context"
	"regexp"
)

// PullRequestBodyEditor is implemented by a Source that can read and replace
// the description of one of its own pull requests — checked via a type
// assertion, like PullRequestLabeler. Renovate's rebase checkbox lives in
// that description.
type PullRequestBodyEditor interface {
	PullRequestBody(ctx context.Context, owner, name string, number int) (string, error)
	SetPullRequestBody(ctx context.Context, owner, name string, number int, body string) error
}

// RebaseCheckbox is what a pull request body says about Renovate's
// `rebase-check` checkbox.
type RebaseCheckbox int

const (
	// RebaseCheckboxAbsent means the body has no rebase-check line.
	RebaseCheckboxAbsent RebaseCheckbox = iota
	// RebaseCheckboxUnticked means the box is there and unchecked.
	RebaseCheckboxUnticked
	// RebaseCheckboxTicked means the box is already checked, so a rebase is queued.
	RebaseCheckboxTicked
)

// rebaseCheckRe matches the box mark of Renovate's line
// `- [ ] <!-- rebase-check -->If you want to rebase/retry this PR, ...`.
var rebaseCheckRe = regexp.MustCompile(`\[([ xX])\](\s*<!-- rebase-check -->)`)

// RebaseCheckboxOf says what body holds for the rebase-check box, without
// changing it. A snapshot uses it to tell that a rebase is already requested
// (#1349), whether it was asked for here or on the forge.
func RebaseCheckboxOf(body string) RebaseCheckbox {
	_, state := TickRebaseCheckbox(body)

	return state
}

// TickRebaseCheckbox checks Renovate's rebase-check box in body. It returns
// the new body, changed in that one character only, and what the body held
// before. A body with the box already checked or missing comes back as is.
func TickRebaseCheckbox(body string) (string, RebaseCheckbox) {
	loc := rebaseCheckRe.FindStringSubmatchIndex(body)
	if loc == nil {
		return body, RebaseCheckboxAbsent
	}
	if body[loc[2]] != ' ' {
		return body, RebaseCheckboxTicked
	}

	return body[:loc[2]] + "x" + body[loc[2]+1:], RebaseCheckboxUnticked
}

// UntickRebaseCheckbox clears Renovate's rebase-check box in body: the reverse
// of TickRebaseCheckbox. It returns the new body, changed in that one
// character only, and what the body held before. A body with the box already
// clear or missing comes back as is.
func UntickRebaseCheckbox(body string) (string, RebaseCheckbox) {
	loc := rebaseCheckRe.FindStringSubmatchIndex(body)
	if loc == nil {
		return body, RebaseCheckboxAbsent
	}
	if body[loc[2]] == ' ' {
		return body, RebaseCheckboxUnticked
	}

	return body[:loc[2]] + " " + body[loc[2]+1:], RebaseCheckboxTicked
}

// CancelRenovateRebase withdraws a rebase asked for through Renovate's
// rebase-check box by clearing it, so Renovate no longer acts on it. A box that
// is already clear or missing is left alone: the request is gone either way.
// cleared says whether the description was written. Forge errors come back
// unwrapped, as for RequestRenovateRebase.
func CancelRenovateRebase(ctx context.Context, editor PullRequestBodyEditor, owner, name string, number int) (cleared bool, err error) {
	body, err := editor.PullRequestBody(ctx, owner, name, number)
	if err != nil {
		return false, err //nolint:wrapcheck // see the doc comment
	}
	unticked, state := UntickRebaseCheckbox(body)
	if state != RebaseCheckboxTicked {
		return false, nil
	}
	if err := editor.SetPullRequestBody(ctx, owner, name, number, unticked); err != nil {
		return false, err //nolint:wrapcheck // see the doc comment
	}

	return true, nil
}

// RenovateRebaseOutcome is how a Renovate rebase request was made.
type RenovateRebaseOutcome int

const (
	// RenovateRebaseTicked means the body's checkbox was checked.
	RenovateRebaseTicked RenovateRebaseOutcome = iota
	// RenovateRebaseLabeled means there was no checkbox, so the label was added.
	RenovateRebaseLabeled
	// RenovateRebaseAlreadyRequested means the box was already checked.
	RenovateRebaseAlreadyRequested
)

// RenovateRebaseBoard is what a board holds about a Renovate rebase request.
// The Aggregator and the Service both are one.
type RenovateRebaseBoard interface {
	RecordBotRequest(forge Forge, repo string, number int, bot BotName, action BotAction)
	RecordRenovateRebase(forge Forge, repo string, number int)
	SetRenovateRebaseBox(forge Forge, repo string, number int, ticked bool)
}

// NoteRenovateRebase puts what a request came to on the board, the same for a
// click and a queued run. A ticked box and its request land in one snapshot, so
// the cancel never shows after the request. A box found ticked already is shown
// ticked, which the board may not know yet. A label leaves the box alone.
func NoteRenovateRebase(board RenovateRebaseBoard, forge Forge, repo string, number int, outcome RenovateRebaseOutcome) {
	switch outcome {
	case RenovateRebaseTicked:
		board.RecordRenovateRebase(forge, repo, number)
	case RenovateRebaseAlreadyRequested:
		board.SetRenovateRebaseBox(forge, repo, number, true)
	case RenovateRebaseLabeled:
		board.RecordBotRequest(forge, repo, number, BotRenovate, BotRebase)
	}
}

// RequestRenovateRebase asks Renovate to rebase owner/name#number. It checks
// the rebase-check box in the pull request body, which needs no setup on the
// repo, and falls back to adding label when src can't edit the body or the
// body has no such box. Forge errors come back unwrapped: the API handler
// shows their text to the person, and the client already says where it came
// from.
func RequestRenovateRebase(ctx context.Context, src any, labeler PullRequestLabeler, owner, name string, number int, label string) (RenovateRebaseOutcome, error) {
	if editor, ok := src.(PullRequestBodyEditor); ok {
		body, err := editor.PullRequestBody(ctx, owner, name, number)
		if err != nil {
			return RenovateRebaseTicked, err //nolint:wrapcheck // see the doc comment
		}
		ticked, state := TickRebaseCheckbox(body)
		switch state {
		case RebaseCheckboxTicked:
			return RenovateRebaseAlreadyRequested, nil
		case RebaseCheckboxUnticked:
			return RenovateRebaseTicked, editor.SetPullRequestBody(ctx, owner, name, number, ticked) //nolint:wrapcheck // see the doc comment
		case RebaseCheckboxAbsent:
		}
	}

	return RenovateRebaseLabeled, labeler.AddLabel(ctx, owner, name, number, label) //nolint:wrapcheck // see the doc comment
}
