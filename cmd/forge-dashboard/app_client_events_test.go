package main

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type appClientEventSink struct{ got []serverevent.Event }

func (s *appClientEventSink) Record(_ context.Context, e serverevent.Event) error {
	s.got = append(s.got, e)

	return nil
}

func TestBuildAppSource_AClientThatCannotBeBuiltIsOneAuthEventWithNoDetail(t *testing.T) {
	t.Parallel()

	sink := &appClientEventSink{}
	shared := githubShared{clientFailures: newAppClientFailures(sink, time.Now)}

	src := buildAppSource(settings.Credentials{}, []int64{987654, 987655}, 5, []byte("not-a-key"), "", nil, nil, shared)

	require.Nil(t, src)
	require.Len(t, sink.got, 1)
	e := sink.got[0]
	assert.Equal(t, serverevent.TypeAuth, e.Type)
	assert.Equal(t, "installations", e.Subject)
	assert.Equal(t, "client_failed", e.Code)
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
	assert.NotContains(t, fmt.Sprintf("%+v", e), "98765")
	assert.NotContains(t, fmt.Sprintf("%+v", e), "not-a-key")
}
