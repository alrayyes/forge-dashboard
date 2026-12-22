package memstats

import (
	"cmp"
	"slices"
	"sync"
)

// Owner is one large in-memory structure: what it holds and about how much
// memory that takes.
type Owner struct {
	// Name says what it is, such as "job_logs".
	Name string `json:"name"`
	// Entries is how many items it holds.
	Entries int `json:"entries"`
	// Bytes is its size. Where Approximate is false it is what the structure
	// counts itself; where true, an estimate from its entries.
	Bytes int64 `json:"bytes"`
	// Approximate says Bytes is an estimate, not a count.
	Approximate bool `json:"approximate"`
}

// Source reports the owners it holds.
type Source interface {
	MemoryOwners() []Owner
}

// SourceFunc is a Source made from a function.
type SourceFunc func() []Owner

// MemoryOwners calls f.
func (f SourceFunc) MemoryOwners() []Owner { return f() }

// Registry is the sources to ask. The zero value is ready to use and safe for
// concurrent use; a nil *Registry accepts Add and reports nothing.
type Registry struct {
	mu      sync.Mutex
	sources []Source
	disks   []DiskSource
}

// Add registers a source. A nil source is ignored.
func (r *Registry) Add(s Source) {
	if r == nil || s == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	r.sources = append(r.sources, s)
}

// Owners asks every source and returns the owners biggest first, equal sizes
// by name. Never nil, so the JSON is an empty array.
func (r *Registry) Owners() []Owner {
	out := []Owner{}
	if r == nil {
		return out
	}

	r.mu.Lock()
	sources := slices.Clone(r.sources)
	r.mu.Unlock()

	for _, s := range sources {
		out = append(out, s.MemoryOwners()...)
	}
	slices.SortStableFunc(out, func(a, b Owner) int {
		return cmp.Or(cmp.Compare(b.Bytes, a.Bytes), cmp.Compare(a.Name, b.Name))
	})

	return out
}

// Total is the bytes of every owner.
func Total(owners []Owner) int64 {
	var sum int64
	for _, o := range owners {
		sum += o.Bytes
	}

	return sum
}
