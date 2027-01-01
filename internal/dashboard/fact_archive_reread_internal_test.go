package dashboard

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
)

// rereadSource lists one repository and notes what it is told to forget.
type rereadSource struct{ forgotten []Fact }

func (s *rereadSource) Forge() Forge  { return ForgeGitHub }
func (s *rereadSource) Forget(f Fact) { s.forgotten = append(s.forgotten, f) }
func (s *rereadSource) Fetch(context.Context) Result {
	return Result{
		Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []Repo{{Forge: ForgeGitHub, FullName: "o/a"}},
	}
}

func holdArchived(a *Aggregator) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.deleted[repoKey{ForgeGitHub, "o/a"}] = deletedRepo{seq: 100, archived: true}
}

var heldReread = Fact{Kind: FactArchived, Forge: ForgeGitHub, Repo: "o/a"}

// A read left behind records what it saw whether or not it is folded.
func TestAggregator_ALateReadForgetsAHeldArchive(t *testing.T) {
	t.Parallel()
	src := &rereadSource{}
	a := NewAggregator([]Source{src})
	holdArchived(a)
	a.mu.Lock()
	a.fullSeq = map[Forge]uint64{ForgeGitHub: 5}
	a.mu.Unlock()

	// Overtaken by a newer full read, so nothing of it is folded.
	a.applyLate(t.Context(), &flight{seq: 1}, sourceResult{})

	assert.Equal(t, []Fact{heldReread}, src.forgotten)
}
