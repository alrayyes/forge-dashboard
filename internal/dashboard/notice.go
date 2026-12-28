package dashboard

import (
	"strconv"
	"strings"
)

// NoticeLevel is how serious a Notice is.
type NoticeLevel string

// The levels a row's box can have.
const (
	NoticeInfo    NoticeLevel = "info"
	NoticeWarning NoticeLevel = "warning"
	NoticeError   NoticeLevel = "error"
)

// Notice is a reason as a row shows it in a box: a title of a few words and one
// short line. It says "the forge", never a forge's name: the page words that
// with the forge's label (#8934). Matches components.schemas.Notice.
type Notice struct {
	Level NoticeLevel `json:"level"`
	Title string      `json:"title"`
	Line  string      `json:"line"`
	// UnansweredLine replaces Line while the forge isn't answering, when Line
	// would ask for something that can't be done then.
	UnansweredLine string `json:"unansweredLine,omitempty"`
}

func nothingToMergeNotice() *Notice {
	return &Notice{Level: NoticeWarning, Title: "Nothing left to merge", Line: "Close this pull request"}
}

// stopNotice is the box for an auto-merge stopped with code, or nil where
// nothing short is known. sentence is the refusal's own message.
func stopNotice(code ActionCode, sentence string) *Notice {
	const refused = "The forge refused the merge"

	switch code {
	case ActionAlreadyUpToDate:
		return nothingToMergeNotice()
	case ActionPermission:
		return &Notice{Level: NoticeError, Title: refused, Line: "Permission missing. Check it in Settings"}
	case ActionForgeError:
		return &Notice{Level: NoticeWarning, Title: "The forge had a server error", Line: "Auto-merge stopped. Try again in a moment"}
	case ActionForgeRefused:
		return &Notice{Level: NoticeError, Title: refused, Line: sentence}
	case ActionUnknown:
		return &Notice{Level: NoticeWarning, Title: "The merge didn't go through", Line: sentence}
	default:
		return nil
	}
}

// statusNotice is the box for Merge's blocked reason, or nil for the reasons
// the row says another way.
func statusNotice(pr PullRequest, b Blocked) *Notice {
	switch b.Reason {
	case ReasonStacked:
		if pr.StackedOn == nil {
			return nil
		}

		return &Notice{Level: NoticeInfo, Title: "Stacked on #" + strconv.Itoa(pr.StackedOn.Number), Line: "Merge that one first"}
	case ReasonBlockedByForge, ReasonRunCancelled, ReasonApproval:
		return &Notice{Level: NoticeWarning, Title: b.Message, Line: b.Next}
	default:
		return nil
	}
}

// overdueNotice is the box for a merge the forge holds and has not run. It
// names what blocks Merge, when something does.
func overdueNotice(pr PullRequest) *Notice {
	line := "Checks passed. Open it on the forge to see why"
	if blocked := mergeAvailability(pr).Blocked; blocked != nil {
		line = strings.TrimSuffix(blocked.Message, ".")
		if short := statusNotice(pr, *blocked); short != nil {
			line = short.Title + ". " + short.Line
		}
	}

	return &Notice{Level: NoticeWarning, Title: "The forge hasn't merged it", Line: line}
}

// ConflictNotice is the box for a conflict the forge hasn't confirmed, or nil.
// The row's status can't carry it: while the forge can't be asked, that says
// so instead.
func ConflictNotice(pr PullRequest) *Notice {
	if pr.MergeStatus != MergeConflicting || conflictKnown(pr) {
		return nil
	}
	line := "Open it on the forge to check"
	if _, offered := updateBranchAvailability(pr); offered {
		line = "Update the branch to find out"
	}

	return &Notice{Level: NoticeWarning, Title: "Conflict not confirmed", Line: line, UnansweredLine: "Check again once the forge answers"}
}

// Explained is p with the box for why it was dropped. It copies, so the stored
// place holds only the facts.
func (p *MergeQueuePlace) Explained() *MergeQueuePlace {
	if p == nil {
		return nil
	}
	out := *p
	if p.State == MergeQueueDropped {
		out.Notice = droppedNotice(p.Reason)
	}

	return &out
}

func droppedNotice(reason MergeQueueReason) *Notice {
	box := func(level NoticeLevel, line string) *Notice {
		return &Notice{Level: level, Title: "Dropped from the merge queue", Line: line}
	}

	switch reason {
	case MergeQueueChecksFailed:
		return box(NoticeError, "Its checks failed in the queue")
	case MergeQueueTimedOut:
		return box(NoticeError, "Its checks didn't finish in time")
	case MergeQueueConflict:
		return box(NoticeError, "It conflicts with what's ahead of it")
	case MergeQueueBranchRule:
		return box(NoticeError, "A branch rule stopped it")
	case MergeQueueCleared:
		return box(NoticeWarning, "The queue was cleared. Add it again")
	case MergeQueueRemoved:
		return &Notice{Level: NoticeWarning, Title: "Removed from the merge queue", Line: "Someone took it out"}
	case MergeQueueNoReason:
		return box(NoticeWarning, "The forge gave no reason")
	default:
		return box(NoticeWarning, "Open it on the forge to see why")
	}
}
