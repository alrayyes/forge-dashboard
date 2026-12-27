package dashboard

import "errors"

// ErrNothingToMerge marks a failed merge of a pull request whose change is
// already on the base branch, so asking again can't work.
var ErrNothingToMerge = errors.New("nothing left to merge")
