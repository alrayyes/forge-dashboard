package dashboard

import (
	"maps"
	"sync"
)

// openReads is every read begun and not yet put on the board, by the number it
// took from fetchSeq and the forge it asks. A read begun before a removal may
// list the pull request whenever it lands, so the removal's hold is kept for as
// long as one is open (#5308). A read of every forge, such as a full refresh's
// pass, is named by the empty forge.
type openReads struct {
	mu    sync.Mutex
	reads map[openRead]struct{}
}

type openRead struct {
	seq   uint64
	forge Forge
}

func (o *openReads) begin(seq uint64, forge Forge) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.add(seq, forge)
}

func (o *openReads) add(seq uint64, forge Forge) {
	if o.reads == nil {
		o.reads = make(map[openRead]struct{})
	}
	o.reads[openRead{seq, forge}] = struct{}{}
}

// end is safe to call for a read that already ended.
func (o *openReads) end(seq uint64, forge Forge) {
	o.mu.Lock()
	defer o.mu.Unlock()
	delete(o.reads, openRead{seq, forge})
}

// oldest is, for each of forges with a read open, the number of its oldest.
func (o *openReads) oldest(forges []Forge) map[Forge]uint64 {
	o.mu.Lock()
	defer o.mu.Unlock()

	oldest := make(map[Forge]uint64)
	note := func(forge Forge, seq uint64) {
		if cur, ok := oldest[forge]; !ok || seq < cur {
			oldest[forge] = seq
		}
	}
	for r := range maps.Keys(o.reads) {
		if r.forge != "" {
			note(r.forge, r.seq)

			continue
		}
		for _, forge := range forges {
			note(forge, r.seq)
		}
	}

	return oldest
}
