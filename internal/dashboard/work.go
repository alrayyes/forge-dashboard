package dashboard

import (
	"context"
	"sync"
)

// work counts the goroutines one Aggregator has running, so Stop can wait for
// them. A sync.WaitGroup won't do: a request can start a fetch while Stop is
// already waiting, which a WaitGroup doesn't allow from zero.
type work struct {
	mu   sync.Mutex
	n    int
	idle chan struct{} // closed while n is zero; nil before the first begin
	// closed refuses new passes: the Aggregator was replaced or stopped.
	closed bool
	// halted ends when the Aggregator is stopped; nil until first asked for.
	halted context.Context
	halt   context.CancelFunc
}

// begin records one goroutine and returns what it calls when it ends.
func (w *work) begin() (end func()) {
	w.mu.Lock()
	defer w.mu.Unlock()

	return w.beginLocked()
}

func (w *work) beginLocked() (end func()) {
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

// enter counts a pass that something outside the Aggregator's own goroutines
// starts: a request, or a timer. It refuses once the work is closed.
func (w *work) enter() (end func(), ok bool) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.closed {
		return nil, false
	}

	return w.beginLocked(), true
}

// close refuses new passes and leaves the running ones to finish.
func (w *work) close() {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.closed = true
}

// stop closes the work and cancels what cancelOnStop was given.
func (w *work) stop() {
	w.close()
	w.stopped()
	w.halt()
}

// stopped is the context that ends when the work is stopped.
func (w *work) stopped() context.Context {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.halted == nil {
		w.halted, w.halt = context.WithCancel(context.Background())
	}

	return w.halted
}

// cancelOnStop calls cancel when the work is stopped, until release is called.
func (w *work) cancelOnStop(cancel context.CancelFunc) (release func() bool) {
	return context.AfterFunc(w.stopped(), cancel)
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
