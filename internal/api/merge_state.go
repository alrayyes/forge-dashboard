package api

import (
	"net/http"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// mergeStateFor says why one pull request is on a wait chip (#6806). A pull
// request on none gets a plain explanation and not an empty result, so a caller
// can tell "nothing to diagnose" from a broken tool. Shared by the handler and
// the MCP get_pull_request_merge_state tool.
func mergeStateFor(deps Deps, forge, fullName string, number int) (dashboard.MergeFacts, *statusError) {
	if _, _, ok := splitFullName(fullName); !ok {
		return dashboard.MergeFacts{}, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	if forge != string(dashboard.ForgeGitHub) && forge != string(dashboard.ForgeForgejo) {
		return dashboard.MergeFacts{}, &statusError{status: http.StatusBadRequest, message: "forge must be github or forgejo"}
	}

	facts, held := deps.Service.MergeFacts(dashboard.Forge(forge), fullName, number)
	if held {
		return facts, nil
	}

	return dashboard.MergeFacts{
		Forge: dashboard.Forge(forge), FullName: fullName, Number: number,
		Explanation: "This pull request is not waiting on a merge status, a conflict check or CI " +
			"right now, or the dashboard doesn't list it, so there is nothing to diagnose.",
	}, nil
}

// handlePullRequestMergeState serves mergeStateFor over HTTP. Read-only, and
// answered from what the last refreshes saw: no forge call.
func handlePullRequestMergeState(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		number, err := strconv.Atoi(r.URL.Query().Get("number"))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("number must be an integer"))

			return
		}

		facts, serr := mergeStateFor(deps, r.URL.Query().Get("forge"), r.URL.Query().Get("fullName"), number)
		if serr != nil {
			serr.write(w, r)

			return
		}

		writeJSON(w, http.StatusOK, facts)
	}
}
