package dashboard

import (
	"log/slog"
	"slices"
	"unicode/utf8"
)

// Handling is what a delivery of an event does.
type Handling string

const (
	// HandlingTranslated reads the body into facts.
	HandlingTranslated Handling = "translated"
	// HandlingRefetched fetches the repository the body names, or everything.
	HandlingRefetched Handling = "refetched"
	// HandlingIgnored fetches nothing.
	HandlingIgnored Handling = "ignored"
)

// EventHandling declares what a forge's adapter does with some actions of one
// event it is sent.
type EventHandling struct {
	// Event is the forge's own name for it.
	Event string
	// Actions are the body's actions this covers. None is an event without one.
	Actions  []string
	Handling Handling
	// Reaches names the rows the event can move, by the kind of fact that
	// reaches them. An ignored event reaches none.
	Reaches []FactKind
	// Reason says what of this fetches nothing, and why. An ignored event must
	// have one.
	Reason string
}

// EventHandlings is everything one forge's adapter declares.
type EventHandlings []EventHandling

// Find returns what is declared for an action of an event.
func (hs EventHandlings) Find(event, action string) (EventHandling, bool) {
	for _, h := range hs {
		if h.Event != event {
			continue
		}
		if slices.Contains(h.Actions, action) || (len(h.Actions) == 0 && action == "") {
			return h, true
		}
	}

	return EventHandling{}, false
}

// UnknownEvent is a delivery of an event or action nothing declares, in the
// forge's own words.
type UnknownEvent struct {
	Event  string
	Action string
}

// FallBack marks a delivery as one nothing declares, and has it fetch as an
// unread delivery does: what its body seems to say may not skip or narrow that.
func (d *Delivery) FallBack(event string) {
	d.Unknown = &UnknownEvent{Event: event, Action: d.Action}
	switch {
	case d.Change == nil || d.Change.Relisted:
	case len(d.Change.Facts) == 0:
		d.Change = nil
	default:
		d.Change.Unfiltered = true
	}
}

// The event name comes from a header, which nothing signs, so both the length
// of a counted name and the number of them are bounded.
const (
	maxUnknownEventName = 64
	maxUnknownEvents    = 100
	otherUnknownEvents  = "other"
)

type unknownEventKey struct {
	forge         Forge
	event, action string
}

// CountUnknownEvent counts a delivery nothing declares, and logs each different
// one the first time only: anyone replaying a delivery can name it in the header
// as they like. Past maxUnknownEvents different ones, each forge's further new
// ones are counted and logged together as "other". A nil event is a declared
// one, and is not counted.
func (s *Service) CountUnknownEvent(forge Forge, e *UnknownEvent) {
	if e == nil {
		return
	}
	key := unknownEventKey{forge, truncate(e.Event, maxUnknownEventName), truncate(e.Action, maxUnknownEventName)}

	s.mu.Lock()
	if s.unknownEvents == nil {
		s.unknownEvents = map[unknownEventKey]int{}
	}
	if _, seen := s.unknownEvents[key]; !seen && len(s.unknownEvents) >= maxUnknownEvents {
		key = unknownEventKey{forge: forge, event: otherUnknownEvents}
	}
	s.unknownEvents[key]++
	first := s.unknownEvents[key] == 1
	s.mu.Unlock()

	if first {
		slog.Warn("webhook event not declared, fetching as before", "forge", forge, "event", key.event, "action", key.action)
	}
}

// UnknownEventCount is how many deliveries of an undeclared event have arrived
// since the process started. Only tests read it so far: serving the count would
// change the API. It is how they tell a delivery was counted, the log naming it
// only once.
func (s *Service) UnknownEventCount(forge Forge, event, action string) int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.unknownEvents[unknownEventKey{forge, event, action}]
}

// truncate cuts s to at most n bytes without splitting a character.
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}

	return s[:n]
}
