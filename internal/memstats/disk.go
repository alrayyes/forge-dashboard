package memstats

// DiskCache is one cache that lives on disk: what it holds, its cap and how
// often it answered. It sits beside the in-memory owners, not among them,
// because its bytes are not memory and would otherwise inflate their sum.
type DiskCache struct {
	// Name says what it is, such as "thumbnails".
	Name string `json:"name"`
	// Enabled is false when the cache is switched off or its directory could
	// not be used, so every request goes without it.
	Enabled bool `json:"enabled"`
	// Entries is how many files it holds.
	Entries int `json:"entries"`
	// Bytes is what those files take, counted by the cache itself.
	Bytes int64 `json:"bytes"`
	// MaxBytes is the cap the cache evicts down to.
	MaxBytes int64 `json:"maxBytes"`
	// Hits and Misses count lookups since the process started.
	Hits   uint64 `json:"hits"`
	Misses uint64 `json:"misses"`
}

// DiskSource reports the disk caches it holds.
type DiskSource interface {
	DiskCaches() []DiskCache
}

// AddDisk registers a disk source. A nil source is ignored.
func (r *Registry) AddDisk(s DiskSource) {
	if r == nil || s == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	r.disks = append(r.disks, s)
}

// DiskCaches asks every disk source. Never nil, so the JSON is an empty array.
func (r *Registry) DiskCaches() []DiskCache {
	out := []DiskCache{}
	if r == nil {
		return out
	}

	r.mu.Lock()
	sources := append([]DiskSource(nil), r.disks...)
	r.mu.Unlock()

	for _, s := range sources {
		out = append(out, s.DiskCaches()...)
	}

	return out
}
