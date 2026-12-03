package dashboard

import "time"

// LocalSignal matches components.schemas.SharedFailure.signals: a reason to
// think a failure is on this server's side. Never error text.
type LocalSignal string

const (
	// SignalDeadline is a forge that did not answer within the scheduled
	// deadline, or was not asked because an earlier read was still running.
	SignalDeadline LocalSignal = "deadline"
	// SignalTimeout is a request that got no answer in time.
	SignalTimeout LocalSignal = "timeout"
	// SignalDNS is a name that did not resolve.
	SignalDNS LocalSignal = "dns"
	// SignalResources is this host running out of handles, memory, buffers or
	// local ports.
	SignalResources LocalSignal = "resources"
)

// SharedFailureWindow is how far apart two forges' failures may be and still
// count as one: the scheduled fetch deadline.
const SharedFailureWindow = 3 * time.Minute

// SharedFailure matches components.schemas.SharedFailure.
type SharedFailure struct {
	// LooksLocal is true only when every forge's failure has a signal.
	LooksLocal bool `json:"looksLocal"`
	// Signals are the distinct signals across forges, in a fixed order. Never nil.
	Signals []LocalSignal `json:"signals"`
}

// signalOrder is the order Signals come in.
var signalOrder = []LocalSignal{SignalDeadline, SignalTimeout, SignalDNS, SignalResources}

// SharedFailureOf says whether the forges all failing together may be this
// server's own fault, nil unless there are at least two forges (one alone has
// nothing to be told apart from), every one has a failure, and the failures
// were recorded within SharedFailureWindow of each other. It reads the facts
// already on each failure (path and fault), never an error's text. A shared
// timeout can still be a network path outside the host, so LooksLocal is a
// guess the page words as one.
func SharedFailureOf(forges []ForgeHealth) *SharedFailure {
	if len(forges) < 2 {
		return nil
	}
	var oldest, newest time.Time
	seen := make(map[LocalSignal]bool, len(signalOrder))
	looksLocal := true
	for _, h := range forges {
		if h.Failure == nil {
			return nil
		}
		if oldest.IsZero() || h.Failure.At.Before(oldest) {
			oldest = h.Failure.At
		}
		if h.Failure.At.After(newest) {
			newest = h.Failure.At
		}
		signal, ok := signalOf(h.Failure)
		seen[signal] = seen[signal] || ok
		looksLocal = looksLocal && ok
	}
	if newest.Sub(oldest) > SharedFailureWindow {
		return nil
	}
	signals := make([]LocalSignal, 0, len(signalOrder))
	for _, s := range signalOrder {
		if seen[s] {
			signals = append(signals, s)
		}
	}

	return &SharedFailure{LooksLocal: looksLocal, Signals: signals}
}

// signalOf is the local signal a failure carries, if any.
func signalOf(f *ForgeFailure) (LocalSignal, bool) {
	switch {
	case f.Path == FetchPathDeadline, f.Path == FetchPathSkipped:
		return SignalDeadline, true
	case f.Fault == FaultTimeout:
		return SignalTimeout, true
	case f.Fault == FaultDNS:
		return SignalDNS, true
	case f.Fault == FaultResources:
		return SignalResources, true
	}

	return "", false
}
