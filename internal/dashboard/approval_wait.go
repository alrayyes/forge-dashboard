package dashboard

import (
	"encoding/json"
	"fmt"
)

// ApprovalWait says whether a workflow run on a pull request's head commit
// waits for someone to approve it. Matches components.schemas.ApprovalWait.
// "unknown" is no answer and is never the same as "no": a client shows it as
// neither waiting nor approved.
type ApprovalWait string

const (
	// ApprovalWaitYes means a run is held until someone approves it.
	ApprovalWaitYes ApprovalWait = "yes"
	// ApprovalWaitNo means the forge was asked and no run is held.
	ApprovalWaitNo ApprovalWait = "no"
	// ApprovalWaitUnknown means no answer, never to be shown as "no".
	ApprovalWaitUnknown ApprovalWait = "unknown"
)

// MarshalJSON sends "unknown" for a pull request built without an answer, so
// a row nobody asked about is never read as "no".
func (a ApprovalWait) MarshalJSON() ([]byte, error) {
	if a == "" {
		a = ApprovalWaitUnknown
	}

	out, err := json.Marshal(string(a))
	if err != nil {
		return nil, fmt.Errorf("encode approval wait: %w", err)
	}

	return out, nil
}
