package api

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"golang.org/x/sync/singleflight"
)

const (
	// mirrorReadFor is how long a good read of a repository's push mirrors
	// answers for, so a reload or a second tab is not another read. Forgejo
	// sends no event when a mirror fails, so reads happen on a miss.
	mirrorReadFor = 3 * time.Minute
	// mirrorRefusedFor is how long a refusal answers for, as for runners: the
	// only way to learn that a permission was granted is to ask again, and an
	// hour keeps that to a few reads a day per repository.
	mirrorRefusedFor = time.Hour
	// mirrorReadLimit bounds one shared read, which no single caller owns.
	mirrorReadLimit = 30 * time.Second
)

type mirrorRead struct {
	at      time.Time
	states  []dashboard.PushMirrorState
	refused bool
}

// mirrorReads remembers what the forge said of each repository's push mirrors:
// a few minutes for a list, an hour for a refusal. Reads of one repository
// that overlap share one request. A read that failed is never kept, and a
// requested sync asks again whatever is kept.
type mirrorReads struct {
	mu    sync.Mutex
	seen  map[string]mirrorRead
	group singleflight.Group
	now   func() time.Time
}

func newMirrorReads() *mirrorReads {
	return &mirrorReads{seen: map[string]mirrorRead{}, now: time.Now}
}

// read answers from what is kept unless fresh is set, or asks the forge.
func (m *mirrorReads) read(ctx context.Context, reader dashboard.PushMirrorReader, full, owner, name string, fresh bool) ([]dashboard.PushMirrorState, error) {
	if !fresh {
		if states, err, ok := m.kept(full); ok {
			return states, err
		}
	}
	type answer struct {
		states []dashboard.PushMirrorState
		err    error
	}
	key := full
	if fresh {
		key = "fresh:" + full
	}
	v, _, _ := m.group.Do(key, func() (any, error) {
		shared, cancel := context.WithTimeout(context.WithoutCancel(ctx), mirrorReadLimit)
		defer cancel()
		states, err := reader.ReadPushMirrors(shared, owner, name)
		m.keep(full, states, err)

		return answer{states, err}, nil
	})
	a, _ := v.(answer)

	return a.states, a.err
}

func (m *mirrorReads) kept(full string) ([]dashboard.PushMirrorState, error, bool) { //nolint:revive // the third value says whether anything was kept
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.seen[full]
	if !ok {
		return nil, nil, false
	}
	if r.refused {
		if m.now().Sub(r.at) < mirrorRefusedFor {
			return nil, dashboard.ErrMirrorsUnavailable, true
		}

		return nil, nil, false
	}
	if m.now().Sub(r.at) < mirrorReadFor {
		return append([]dashboard.PushMirrorState(nil), r.states...), nil, true
	}

	return nil, nil, false
}

func (m *mirrorReads) keep(full string, states []dashboard.PushMirrorState, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	switch {
	case errors.Is(err, dashboard.ErrMirrorsUnavailable):
		m.seen[full] = mirrorRead{at: m.now(), refused: true}
	case err == nil:
		m.seen[full] = mirrorRead{at: m.now(), states: append([]dashboard.PushMirrorState(nil), states...)}
	}
}
