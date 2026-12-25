package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
)

// A reset board takes SetupCodeTries codes from an address, then one more every
// SetupCodeWait.
const (
	SetupCodeTries = 5
	SetupCodeWait  = 5 * time.Minute
)

// The codes of components.schemas.Error for the setup code.
const (
	codeSetupCodeRefused  = "setup_code_refused"
	codeSetupCodeRequired = "setup_code_required"
)

// maxSetupCodeBody is far more than a code and its JSON take.
const maxSetupCodeBody = 1024

// setupCodeRequest matches components.schemas.SetupCodeRequest.
type setupCodeRequest struct {
	Code string `json:"code"`
}

// writeSetupRequired answers err when it says the setup code is missing, and
// reports whether it did.
func writeSetupRequired(w http.ResponseWriter, err error) bool {
	if !errors.Is(err, auth.ErrSetupCodeRequired) {
		return false
	}
	writeJSON(w, http.StatusForbidden, map[string]string{
		"error": "enter the setup code first",
		"code":  codeSetupCodeRequired,
	})

	return true
}

// handleSetupCode is unauthenticated: the new owner of a reset board has no
// session yet. A right code is used up and buys this browser the setup cookie.
func handleSetupCode(store *auth.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req setupCodeRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSetupCodeBody)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		pass, err := store.AcceptSetupCode(r.Context(), req.Code, time.Now())
		if errors.Is(err, auth.ErrSetupCodeRefused) {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": "that code didn't work",
				"code":  codeSetupCodeRefused,
			})

			return
		}
		if err != nil {
			serverError(w, r, err, "could not check the setup code")

			return
		}
		auth.SetSetupCookie(w, pass, auth.IsHTTPS(r))
		w.WriteHeader(http.StatusNoContent)
	}
}

// limitSetupCodes keeps the guessing of a code to a few tries per address. It
// stands in front of the check, so a right code waits too.
func limitSetupCodes(deps Deps, next http.Handler) http.Handler {
	return limitClient(deps.SetupCodeLimiter, deps.TrustedProxies, next, func(w http.ResponseWriter, _ *http.Request, seconds int) {
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		writeJSON(w, http.StatusTooManyRequests, errorBody("too many tries, try again in "+secondsText(seconds)))
	})
}
