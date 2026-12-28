package api_test

import (
	"context"
	"fmt"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// heldAccess is a Forgejo source that holds its first access read until
// released.
type heldAccess struct {
	reads   atomic.Int32
	entered chan struct{}
	release chan struct{}
}

func (s *heldAccess) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (s *heldAccess) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/a"}},
	}
}

func (s *heldAccess) ReadRepoAccess(context.Context, string, string) (dashboard.RepoAccess, error) {
	if s.reads.Add(1) == 1 {
		close(s.entered)
		<-s.release
	}

	return dashboard.RepoAccess{}, nil
}

// signalledAccess says when the pass stores a baseline.
type signalledAccess struct {
	*settingspkg.Store

	saved chan struct{}
}

func (s signalledAccess) SaveAccessBaseline(ctx context.Context, forge dashboard.Forge, repo string, b dashboard.AccessBaseline) error {
	err := s.Store.SaveAccessBaseline(ctx, forge, repo, b)
	s.saved <- struct{}{}
	if err != nil {
		return fmt.Errorf("save the baseline: %w", err)
	}

	return nil
}

// The saved rows are deleted before the new sources replace the old ones, so a
// pass running in between must not store anything.
func TestForgejoRowsDeleted_WhileAnAccessReadRuns_NothingIsStoredAfterwards(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		arrange func(t *testing.T, c *connFixture)
		act     func(t *testing.T, c *connFixture)
	}{
		"disconnect": {
			arrange: func(t *testing.T, c *connFixture) {
				t.Helper()
				c.connect(t)
			},
			act: func(t *testing.T, c *connFixture) {
				t.Helper()
				require.Equal(t, http.StatusNoContent, c.disconnect(t))
			},
		},
		"address moved in settings": {
			arrange: func(t *testing.T, c *connFixture) {
				t.Helper()
				status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://git.example.com"}`, c.cookie)
				require.Equal(t, http.StatusOK, status)
			},
			act: func(t *testing.T, c *connFixture) {
				t.Helper()
				status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://other.example.com"}`, c.cookie)
				require.Equal(t, http.StatusOK, status)
			},
		},
		"signed in to another instance": {
			arrange: func(t *testing.T, c *connFixture) {
				t.Helper()
				status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://git.example.com"}`, c.cookie)
				require.Equal(t, http.StatusOK, status)
			},
			act: func(t *testing.T, c *connFixture) {
				t.Helper()
				c.connect(t)
			},
		},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			src := &heldAccess{entered: make(chan struct{}), release: make(chan struct{})}
			saved := make(chan struct{}, 1)
			var acting atomic.Bool
			c := newConnFixture(t, true, func(d *api.Deps) {
				d.Service.SetAccessWatch(signalledAccess{Store: d.SettingsStore, saved: saved})
				d.BuildSources = func(settingspkg.Credentials) []dashboard.Source {
					if !acting.CompareAndSwap(true, false) {
						return []dashboard.Source{src}
					}
					// The rows are gone and the old sources still run.
					close(src.release)
					select {
					case <-saved:
						saved <- struct{}{}
					case <-time.After(500 * time.Millisecond):
					}

					return nil
				}
			})
			tc.arrange(t, c)
			select {
			case <-src.entered:
			case <-time.After(5 * time.Second):
				require.FailNow(t, "no access read started")
			}

			acting.Store(true)
			tc.act(t, c)

			assert.Empty(t, saved, "a baseline was stored after the delete")
			_, found, err := c.store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/a")
			require.NoError(t, err)
			assert.False(t, found)
		})
	}
}
