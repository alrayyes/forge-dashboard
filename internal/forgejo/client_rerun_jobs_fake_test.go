package forgejo_test

import (
	"fmt"
	"net/http"
	"strconv"
	"sync"
	"testing"
)

// fakeJobs plays the job routes of a Forgejo 17 for alrayyes/a: the jobs of
// each run, and the job rerun. jobs maps a run id to its jobs. cascade maps a
// job to the jobs the forge restarts with it, which then read as waiting. status
// is what the job rerun answers (0 for 204), once okFirst reruns have gone
// through.
type fakeJobs struct {
	jobs    map[int][]map[string]any
	cascade map[int][]int
	status  int
	okFirst int
	// drop makes a refused rerun hang up with no answer at all, as a timeout
	// after the request went out would.
	drop bool
	// listFail maps a run id to the status its job list answers; listBody to
	// a raw 200 body. listFailAfter makes every job listing past the nth fail.
	listFail      map[int]int
	listBody      map[int]string
	listFailAfter int
	// single is what the one-job route answers, by job id. A job not in it
	// answers 404. singleFail makes the route answer that status instead.
	single     map[int]map[string]any
	singleFail int
	// listAs maps a run id to how its job list is served; see jobListing. A run
	// not in it gets every job with a total_count, whatever page is asked.
	listAs map[int]jobListing
	// runRerunStatus is what the whole-run rerun route answers (0 for 204).
	runRerunStatus int

	mu       sync.Mutex
	rerun    []string
	runRerun []string
	listings int
	reads    int
}

func job(id int, status string) map[string]any {
	return map[string]any{"id": id, "name": fmt.Sprintf("job-%d", id), "status": status}
}

func (f *fakeJobs) register(t *testing.T, mux *http.ServeMux) {
	t.Helper()
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs/{run}/jobs", func(w http.ResponseWriter, r *http.Request) {
		run, _ := strconv.Atoi(r.PathValue("run"))
		f.mu.Lock()
		f.listings++
		status := f.listFail[run]
		if status == 0 && f.listFailAfter > 0 && f.listings > f.listFailAfter {
			status = http.StatusInternalServerError
		}
		body, garbled := f.listBody[run]
		jobs := append([]map[string]any(nil), f.jobs[run]...)
		f.mu.Unlock()
		if status != 0 {
			w.WriteHeader(status)

			return
		}
		if garbled {
			_, _ = w.Write([]byte(body))

			return
		}
		f.serveJobs(t, w, r, jobs, f.listAs[run])
	})
	mux.HandleFunc("POST /api/v1/repos/alrayyes/a/actions/runs/{run}/rerun", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.runRerun = append(f.runRerun, r.PathValue("run"))
		status := f.runRerunStatus
		f.mu.Unlock()
		if status != 0 {
			w.WriteHeader(status)
			writeJSON(t, w, map[string]any{"message": "the run is not finished"})

			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/jobs/{job}", f.jobHandler(t))
	mux.HandleFunc("POST /api/v1/repos/alrayyes/a/actions/jobs/{job}/rerun", f.rerunHandler(t))
}

// jobHandler answers one job with its steps.
func (f *fakeJobs) jobHandler(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.Atoi(r.PathValue("job"))
		f.mu.Lock()
		f.reads++
		body, known := f.single[id]
		status := f.singleFail
		f.mu.Unlock()
		switch {
		case status != 0:
			w.WriteHeader(status)
		case !known:
			w.WriteHeader(http.StatusNotFound)
		default:
			writeJSON(t, w, body)
		}
	}
}

func (f *fakeJobs) jobReadsSeen() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.reads
}

// rerunHandler answers one job rerun: it goes through, is refused, or is
// hung up on.
func (f *fakeJobs) rerunHandler(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.Atoi(r.PathValue("job"))
		f.mu.Lock()
		refused := f.status != 0 && len(f.rerun) >= f.okFirst
		f.rerun = append(f.rerun, r.PathValue("job"))
		if !refused {
			f.restart(id)
		}
		f.mu.Unlock()
		switch {
		case refused && f.drop:
			if conn, _, err := w.(http.Hijacker).Hijack(); err == nil {
				_ = conn.Close()
			}
		case refused:
			w.WriteHeader(f.status)
			writeJSON(t, w, map[string]any{"message": "token does not have at least one of required scope(s)"})
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}
}

// restart reads job id and everything the forge restarts with it as waiting.
func (f *fakeJobs) restart(id int) {
	restarted := map[int]bool{id: true}
	for _, d := range f.cascade[id] {
		restarted[d] = true
	}
	for _, jobs := range f.jobs {
		for _, j := range jobs {
			if n, _ := j["id"].(int); restarted[n] {
				j["status"] = "waiting"
			}
		}
	}
}

// jobListing is how an instance serves a run's job list. Forgejo's route has no
// page or limit parameter in its API description, so instances differ.
type jobListing int

const (
	// The zero value, not named, sends every job with a total_count and ignores
	// the page.
	//
	// listBareAll sends every job as a bare array, ignoring page and limit.
	listBareAll jobListing = iota + 1
	// listBareRepeatsPage sends the first limit jobs as a bare array whatever
	// page is asked: it honours the limit but not the page.
	listBareRepeatsPage
	// listBarePaged honours page and limit but sends a bare array, no total.
	listBarePaged
	// listPagedWithTotal honours page and limit and sends a total_count.
	listPagedWithTotal
)

// serveJobs answers one job list request the way the instance mode does.
func (f *fakeJobs) serveJobs(t *testing.T, w http.ResponseWriter, r *http.Request, jobs []map[string]any, mode jobListing) {
	t.Helper()
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	page = max(page, 1)
	window := func(from int) []map[string]any {
		if limit <= 0 || from >= len(jobs) {
			return []map[string]any{}
		}

		return jobs[from:min(from+limit, len(jobs))]
	}
	switch mode {
	case listBareAll:
		writeJSON(t, w, jobs)
	case listBareRepeatsPage:
		writeJSON(t, w, window(0))
	case listBarePaged:
		writeJSON(t, w, window((page-1)*limit))
	case listPagedWithTotal:
		writeJSON(t, w, map[string]any{"total_count": len(jobs), "jobs": window((page - 1) * limit)})
	default:
		writeJSON(t, w, map[string]any{"total_count": len(jobs), "jobs": jobs})
	}
}

// wholeRunRerunsSeen is the run ids asked to rerun as a whole, in order.
func (f *fakeJobs) wholeRunRerunsSeen() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.runRerun...)
}

// rerunsSeen is the job ids asked to rerun, in order.
func (f *fakeJobs) rerunsSeen() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.rerun...)
}

func (f *fakeJobs) listingsSeen() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.listings
}
