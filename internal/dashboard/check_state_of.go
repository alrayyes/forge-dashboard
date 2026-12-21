package dashboard

// CheckStateOf grades a check's status and conclusion, in the REST API's lower
// case words, whichever API or delivery they were read from. It is the one
// home of the mapping: a GitHub read and a list built from the facts
// deliveries gave (#7886) grade a check the same way. A conclusion not listed
// is unknown, not a failure, so a word GitHub adds later can't turn a pill red.
func CheckStateOf(status, conclusion string) CheckState {
	if status != "completed" {
		// Only in_progress has a log to read. The other statuses GitHub
		// documents (queued, waiting, pending, requested) have not started,
		// and the rollup counts them as waiting. Any other word is one the
		// code cannot grade, which is not a wait.
		switch status {
		case "in_progress":
			return CheckRunning
		case "queued", "waiting", "pending", "requested":
			return CheckQueued
		default:
			return CheckUnknown
		}
	}
	switch conclusion {
	case "success", "neutral":
		return CheckSuccess
	case "skipped":
		return CheckSkipped
	case "cancelled":
		return CheckCancelled
	case "timed_out":
		return CheckTimedOut
	case "action_required":
		return CheckAwaitingApproval
	case "failure", "stale", "startup_failure":
		return CheckFailure
	default:
		// A conclusion GitHub added later: not a failure, or a pill would turn
		// red over a word nobody has read.
		return CheckUnknown
	}
}
