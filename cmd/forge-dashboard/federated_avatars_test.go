package main

import (
	"bytes"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
)

func federatedAvatarsOffFor(setting string) (off bool, logs string) {
	var buf bytes.Buffer
	off = federatedAvatarsOff(setting, slog.New(slog.NewTextHandler(&buf, nil)))

	return off, buf.String()
}

func TestFederatedAvatarsOff_OnUnlessSwitchedOff(t *testing.T) {
	t.Parallel()

	for _, on := range []string{"", "on", " ON ", "true", "1"} {
		off, logs := federatedAvatarsOffFor(on)
		assert.False(t, off, "%q keeps them on", on)
		assert.NotContains(t, logs, "level=WARN", on)
	}
	for _, value := range []string{"off", " OFF ", "false", "0"} {
		off, logs := federatedAvatarsOffFor(value)
		assert.True(t, off, value)
		assert.NotContains(t, logs, "level=WARN", "%q is a clear no", value)
	}
}

func TestFederatedAvatarsOff_AnUnrecognisedValueTurnsThemOffAndSaysSo(t *testing.T) {
	t.Parallel()

	for _, value := range []string{"no", "disabled", "of"} {
		off, logs := federatedAvatarsOffFor(value)
		assert.True(t, off, "%q was meant to change something, so nothing goes to a third party", value)
		assert.Contains(t, logs, "level=WARN", value)
		assert.Contains(t, logs, "FEDERATED_AVATARS")
	}
}
