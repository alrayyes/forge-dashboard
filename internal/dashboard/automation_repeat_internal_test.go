package dashboard

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// Internal, as the guard is one rule over many write sequences that would each
// need their own back-off to reach through a refresh.
func TestRepeatGuard(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 12, 12, 9, 0, 0, 0, time.UTC)
	refused := errors.New("refused")
	update := AutomationWrite{At: at, Operation: "update_branch", Number: 1}
	label := AutomationWrite{At: at, Operation: "renovate_rebase", Number: 1, Labeled: true}
	tick := AutomationWrite{At: at, Operation: "renovate_rebase", Number: 1}
	failed := func(w AutomationWrite) AutomationWrite {
		w.Err = refused

		return w
	}

	for name, c := range map[string]struct {
		writes []AutomationWrite
		want   []bool
	}{
		"a second successful update is news":        {[]AutomationWrite{update, update}, []bool{false, false}},
		"a failure that repeats is noise":           {[]AutomationWrite{failed(update), failed(update)}, []bool{false, true}},
		"a success lets the next failure through":   {[]AutomationWrite{failed(update), update, failed(update)}, []bool{false, false, false}},
		"the label added again is noise":            {[]AutomationWrite{label, label}, []bool{false, true}},
		"a second ticked box is news":               {[]AutomationWrite{tick, tick}, []bool{false, false}},
		"another pull request's failure is its own": {[]AutomationWrite{failed(update), failed(AutomationWrite{At: at, Operation: "update_branch", Number: 2})}, []bool{false, false}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			g := &repeatGuard{}
			got := []bool{}
			for _, w := range c.writes {
				got = append(got, g.repeats(w))
			}

			assert.Equal(t, c.want, got)
		})
	}
}
