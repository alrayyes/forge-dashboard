package dashboard

import (
	"errors"
	"strings"
)

// ErrHeadMoved marks a merge refused because the pull request's head is no
// longer the commit the caller named, so nothing was merged.
var ErrHeadMoved = errors.New("the pull request's head moved")

// headMovedMessage is what a person reads for ActionHeadMoved.
const headMovedMessage = "The branch changed since you looked at it, so nothing was merged. Check the new commits, then merge again."

// HeadMovedRefusal is the answer to a merge of a head that is gone.
func HeadMovedRefusal() ActionRefusal {
	return ActionRefusal{Code: ActionHeadMoved, Message: headMovedMessage}
}

// HeadMoved reports that current is a known commit other than expected. An
// empty side is no claim either way.
func HeadMoved(expected, current string) bool {
	return expected != "" && current != "" && !strings.EqualFold(expected, current)
}
