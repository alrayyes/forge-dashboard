package imageproxy_test

import (
	"context"
	"image"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
)

// BenchmarkResize_TwoConcurrentAtTheCap measures the extra heap two resizes of
// a source holding exactly its pixel limit use at the same time, which is the
// most the proxy lets run at once. The peak is sampled every millisecond, so it
// is a lower bound on the true peak.
// Run it with: go test ./internal/imageproxy -run '^$' -bench TwoConcurrent
func BenchmarkResize_TwoConcurrentAtTheCap(b *testing.B) {
	sources := map[string]func() imageproxy.Image{
		// 8-bit sources at MaxPixels.
		"jpeg": func() imageproxy.Image { return encodeJPEG(b, noisy(5000, 2500)) },
		"png":  func() imageproxy.Image { return encodePNG(b, noisy(5000, 2500)) },
		// The costliest decode per pixel, at its own lower limit MaxPixels16.
		"png16": func() imageproxy.Image { return encodePNG(b, noisy16(3000, 1000)) },
	}
	for name, build := range sources {
		src := build()
		b.Run(name, func(b *testing.B) {
			var worst uint64
			for range b.N {
				if p := peakExtraHeap(imageproxy.ResizeSlots, func() {
					_, _ = imageproxy.Resize(context.Background(), src, 320)
				}); p > worst {
					worst = p
				}
			}
			b.ReportMetric(float64(worst)/(1<<20), "peak-extra-MiB")
		})
	}
}

// noisy16 is noisy with 16 bits a channel.
func noisy16(w, h int) *image.RGBA64 {
	img := image.NewRGBA64(image.Rect(0, 0, w, h))
	src := noisy(w, h)
	for i := range src.Pix {
		img.Pix[i*2] = src.Pix[i]
		img.Pix[i*2+1] = src.Pix[i] ^ 0x5a
	}

	return img
}

// peakExtraHeap runs fn on n goroutines at once and returns the highest heap
// in use seen while they ran, above what was live before they started.
func peakExtraHeap(n int, fn func()) uint64 {
	var m runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&m)
	base := m.HeapInuse

	var peak atomic.Uint64
	done := make(chan struct{})
	sampled := make(chan struct{})
	go func() {
		defer close(sampled)
		for {
			var s runtime.MemStats
			runtime.ReadMemStats(&s)
			if s.HeapInuse > peak.Load() {
				peak.Store(s.HeapInuse)
			}
			select {
			case <-done:
				return
			case <-time.After(time.Millisecond):
			}
		}
	}()

	var wg sync.WaitGroup
	for range n {
		wg.Go(fn)
	}
	wg.Wait()
	close(done)
	<-sampled

	if peak.Load() < base {
		return 0
	}

	return peak.Load() - base
}
