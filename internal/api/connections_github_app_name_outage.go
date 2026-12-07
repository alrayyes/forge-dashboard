package api

// nameOutage tells when a failed name lookup is worth a warning: the first
// failure of an outage, and not again until a lookup has succeeded. The
// owning entry's mutex guards it. A nil outage warns every time.
type nameOutage struct {
	down bool
}

func (o *nameOutage) failed() bool {
	if o == nil {
		return true
	}

	warn := !o.down
	o.down = true

	return warn
}

func (o *nameOutage) recovered() {
	if o != nil {
		o.down = false
	}
}
