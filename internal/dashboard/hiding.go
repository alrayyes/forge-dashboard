package dashboard

import "time"

// Hiding is what a Needs you item says about being hidden (#8462). HideID names
// the item to the hide endpoint; HiddenUntil is absent for a hide with no end.
type Hiding struct {
	HideID      string     `json:"hideId,omitempty"`
	Hidden      bool       `json:"hidden,omitempty"`
	HiddenUntil *time.Time `json:"hiddenUntil,omitempty"`
}
