package dashboard

import "sync"

// work counts the goroutines one Aggregator has running, so Stop can wait for
// them. A sync.WaitGroup won't do: a request can start a fetch while Stop is
// already waiting, which a WaitGroup doesn't allow from zero.
type work struct {
	mu   sync.Mutex
	n    int
	idle chan struct{} // closed while n is zero; nil before the first begin
}

// begin records one goroutine and returns what it calls when it ends.
func (w *work) begin() (end func()) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.n == 0 {
		w.idle = make(chan struct{})
	}
	w.n++

	return func() {
		w.mu.Lock()
		defer w.mu.Unlock()

		w.n--
		if w.n == 0 {
			close(w.idle)
		}
	}
}

// run starts f in a goroutine of its own and counts it.
func (w *work) run(f func()) {
	end := w.begin()
	go func() {
		defer end()
		f()
	}()
}

// busy returns a channel that closes once nothing is running, or nil when
// nothing is running now.
func (w *work) busy() <-chan struct{} {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.n == 0 {
		return nil
	}

	return w.idle
}

// wait blocks until nothing is running.
func (w *work) wait() {
	for done := w.busy(); done != nil; done = w.busy() {
		<-done
	}
}
