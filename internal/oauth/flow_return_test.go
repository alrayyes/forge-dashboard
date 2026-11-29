package oauth_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
)

func TestFlow_ReturnTarget(t *testing.T) {
	t.Parallel()

	start := func(t *testing.T, now func() time.Time) (*oauth.Flow, string) {
		t.Helper()

		flow := newFlow(t, newFakeForge(t), now)

		return flow, beginTo(t, flow, oauth.ReturnSettings).Get("state")
	}

	t.Run("reading it leaves the attempt pending", func(t *testing.T) {
		t.Parallel()

		flow, state := start(t, time.Now)
		flow.ReturnFor(state)

		assert.Equal(t, oauth.ReturnSettings, flow.ReturnFor(state))
	})
	t.Run("abandoning says where it was started", func(t *testing.T) {
		t.Parallel()

		flow, state := start(t, time.Now)

		assert.Equal(t, oauth.ReturnSettings, flow.Abandon(state))
	})
	t.Run("abandoning uses the attempt up", func(t *testing.T) {
		t.Parallel()

		flow, state := start(t, time.Now)
		flow.Abandon(state)
		_, err := flow.Complete(t.Context(), state, "the-code")

		assert.ErrorIs(t, err, oauth.ErrInvalidState)
	})

	for name, read := range map[string]func(*oauth.Flow, string) oauth.ReturnTo{
		"read": (*oauth.Flow).ReturnFor, "abandon": (*oauth.Flow).Abandon,
	} {
		t.Run(name+" of an unknown state is setup", func(t *testing.T) {
			t.Parallel()

			flow, _ := start(t, time.Now)

			assert.Equal(t, oauth.ReturnSetup, read(flow, "nope"))
		})
		t.Run(name+" of an expired state is setup", func(t *testing.T) {
			t.Parallel()

			at := time.Now()
			flow, state := start(t, func() time.Time { return at })
			at = at.Add(11 * time.Minute)

			assert.Equal(t, oauth.ReturnSetup, read(flow, state))
		})
	}
}
