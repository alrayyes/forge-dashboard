package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxStackMembers bounds a request, far above any real stack.
const maxStackMembers = 100

// mergeStackJobRequest matches components.schemas.MergeStackJobRequest.
type mergeStackJobRequest struct {
	Forge    string `json:"forge"`
	FullName string `json:"fullName"`
	Members  []int  `json:"members"`
}

// mergeStackJobBody matches components.schemas.MergeStackJob.
type mergeStackJobBody struct {
	ID         string     `json:"id"`
	Forge      string     `json:"forge"`
	FullName   string     `json:"fullName"`
	Base       string     `json:"base"`
	Members    []int      `json:"members"`
	Merged     int        `json:"merged"`
	Status     string     `json:"status"`
	Phase      string     `json:"phase,omitempty"`
	Code       string     `json:"code,omitempty"`
	Message    string     `json:"message,omitempty"`
	RetryAt    *time.Time `json:"retryAt,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
	UpdatedAt  time.Time  `json:"updatedAt"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
}

func newMergeStackJobBody(j dashboard.MergeStackJob) mergeStackJobBody {
	return mergeStackJobBody{
		ID: j.ID, Forge: string(j.Forge), FullName: j.Repo, Base: j.Base, Members: j.Members, Merged: j.Merged(),
		Status: string(j.Status), Phase: string(j.Phase), Code: string(j.Code), Message: j.Message,
		RetryAt: j.RetryAt, CreatedAt: j.CreatedAt, UpdatedAt: j.UpdatedAt, FinishedAt: j.FinishedAt,
	}
}

// handleMergeStackJobsCreate implements POST /api/v1/merge-stack-jobs. It
// stores the job and answers at once; the server merges the stack in the
// background, one pull request at a time.
//
// The members must be exactly one stack on the board, bottom first, so a
// client can't merge a set the dashboard doesn't show as one. A child with
// auto-merge armed is refused here and nothing is stored: the job never
// disarms it.
func handleMergeStackJobsCreate(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, ok := decodeMergeStackRequest(w, r)
		if !ok {
			return
		}
		forge := dashboard.Forge(req.Forge)
		base, ok := stackOnBoard(w, deps, forge, req)
		if !ok {
			return
		}

		job, err := dashboard.NewMergeStackJob(forge, req.FullName, base, req.Members, time.Now())
		if err == nil {
			job, err = deps.SettingsStore.CreateMergeStackJob(r.Context(), job)
		}
		if errors.Is(err, dashboard.ErrMergeStackJobActive) {
			writeJSON(w, http.StatusConflict, errorBody(err.Error()))

			return
		}
		if err != nil {
			slog.Error("could not start merge stack job", "error", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("could not start the merge"))

			return
		}

		deps.Service.MergeStacksChanged()
		writeJSON(w, http.StatusAccepted, newMergeStackJobBody(job))
	}
}

// stackOnBoard checks the members are the whole of one stack on the board and
// that no child has auto-merge armed. It answers itself when not, and gives
// back the branch the bottom member targets.
func stackOnBoard(w http.ResponseWriter, deps Deps, forge dashboard.Forge, req mergeStackJobRequest) (string, bool) {
	prs := make([]dashboard.PullRequest, 0, len(req.Members))
	for _, number := range req.Members {
		pr, found := deps.Service.FindPullRequest(forge, req.FullName, number)
		if !found {
			writeJSON(w, http.StatusNotFound, errorBody("pull request #"+strconv.Itoa(number)+" isn't on your board"))

			return "", false
		}
		prs = append(prs, pr)
	}
	for i, pr := range prs {
		if pr.Stack == nil || !slices.Equal(pr.Stack.Members, req.Members) {
			writeJSON(w, http.StatusBadRequest, errorBody("members must be one whole stack, bottom first"))

			return "", false
		}
		if i > 0 && pr.AutoMergeEnabled != nil && *pr.AutoMergeEnabled {
			message := "Pull request #" + strconv.Itoa(pr.Number) + " has auto-merge on. Turn it off, then merge the stack."
			writeJSON(w, http.StatusConflict, actionErrorBody{Error: message, Code: string(dashboard.ActionNotMergeable), Message: message})

			return "", false
		}
	}
	base := prs[0].BaseBranch

	return base, true
}

// handleMergeStackJobsGet implements GET /api/v1/merge-stack-jobs/{id}.
func handleMergeStackJobsGet(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		job, found, err := deps.SettingsStore.MergeStackJob(r.Context(), r.PathValue("id"))
		if err != nil {
			slog.Error("could not read merge stack job", "error", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("could not read the merge"))

			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, errorBody("no such merge"))

			return
		}

		writeJSON(w, http.StatusOK, newMergeStackJobBody(job))
	}
}

// decodeMergeStackRequest reads and checks the shape of a request, answering
// 400 itself when it can never be a stack.
func decodeMergeStackRequest(w http.ResponseWriter, r *http.Request) (mergeStackJobRequest, bool) {
	var req mergeStackJobRequest
	switch {
	case json.NewDecoder(r.Body).Decode(&req) != nil:
		writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))
	case !dashboard.Forge(req.Forge).Valid():
		writeJSON(w, http.StatusBadRequest, errorBody("forge is not one this dashboard knows"))
	case len(req.Members) < 2 || len(req.Members) > maxStackMembers:
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("members", "a stack to merge has at least two pull requests"))
	case overBound(w, bound{"fullName", req.FullName, maxRepoFullNameLen}):
	default:
		if _, _, ok := splitFullName(req.FullName); ok {
			return req, true
		}
		writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))
	}

	return mergeStackJobRequest{}, false
}
