package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// goneWriter is a connection the client has dropped: every write fails.
type goneWriter struct{ *httptest.ResponseRecorder }

func (goneWriter) Write([]byte) (int, error) { return 0, errors.New("broken pipe") }

func TestStreamSnapshots_SaysWhyItEnded(t *testing.T) {
	t.Parallel()

	gone, cancel := context.WithCancel(context.Background())
	cancel()
	stopped := make(chan struct{})
	close(stopped)
	closed := make(chan dashboard.Snapshot)
	close(closed)

	for name, tc := range map[string]struct {
		ctx     context.Context
		stopped <-chan struct{}
		ch      <-chan dashboard.Snapshot
		writer  func(*httptest.ResponseRecorder) http.ResponseWriter
		want    string
	}{
		"the client left":               {ctx: gone, want: "client_gone"},
		"the server is shutting down":   {ctx: context.Background(), stopped: stopped, want: "restarting"},
		"the source of snapshots ended": {ctx: context.Background(), ch: closed, want: "closed"},
		"a write failed": {
			ctx:    context.Background(),
			writer: func(r *httptest.ResponseRecorder) http.ResponseWriter { return goneWriter{r} },
			want:   "write_failed",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			rec := httptest.NewRecorder()
			var w http.ResponseWriter = rec
			if tc.writer != nil {
				w = tc.writer(rec)
			}

			got := streamSnapshots(tc.ctx, tc.stopped, w, rec, snapshotAt(1, "a"), tc.ch, renderTitles, nil, nil)

			assert.Equal(t, tc.want, got)
		})
	}
}
