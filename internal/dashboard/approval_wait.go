package dashboard

import "encoding/json"

// ApprovalWait says whether a workflow run on a pull request's head commit
// waits for someone to approve it. Matches components.schemas.ApprovalWait.
// "unknown" is no answer and is never the same as "no": a client shows it as
// neither waiting nor approved.
type ApprovalWait string

const (
	ApprovalWaitYes     ApprovalWait = "yes"
	ApprovalWaitNo      ApprovalWait = "no"
	ApprovalWaitUnknown ApprovalWait = "unknown"
)

// MarshalJSON sends "unknown" for a pull request built without an answer, so
// a row nobody asked about is never read as "no".
func (a ApprovalWait) MarshalJSON() ([]byte, error) {
	if a == "" {
		a = ApprovalWaitUnknown
	}

	return json.Marshal(string(a))
}
