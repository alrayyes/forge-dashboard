package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/alrayyes/forge-dashboard/internal/auth"
)

// CredentialInfo matches components.schemas.Credential — one passkey's
// own display metadata, never the credential itself.
type CredentialInfo struct {
	ID        string    `json:"id"`
	Label     string    `json:"label"`
	CreatedAt time.Time `json:"createdAt"`
}

func credentialInfoOf(c *auth.Credential) CredentialInfo {
	return CredentialInfo{ID: c.ID, Label: c.Label, CreatedAt: c.CreatedAt}
}

func handleCredentialsGet(store *auth.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		creds, err := store.ListCredentials(r.Context())
		if err != nil {
			serverError(w, r, err, "could not load passkeys")

			return
		}

		out := make([]CredentialInfo, 0, len(creds))
		for _, c := range creds {
			out = append(out, credentialInfoOf(c))
		}
		writeJSON(w, http.StatusOK, out)
	}
}

// handleCredentialsAddBegin starts a ceremony to add another passkey to
// the signed-in account (#355) — the authenticated counterpart to
// handleRegisterBegin, which only ever works for a brand-new account.
func handleCredentialsAddBegin(svc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := auth.UserFromContext(r.Context())
		if !ok {
			serverError(w, r, errNoUser, "no authenticated user in context")

			return
		}

		creation, err := svc.BeginAddCredential(r.Context(), u)
		if writeSetupRequired(w, err) {
			return
		}
		if err != nil {
			serverError(w, r, err, "could not start passkey registration")

			return
		}
		writeJSON(w, http.StatusOK, creation)
	}
}

func handleCredentialsAddFinish(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := auth.UserFromContext(r.Context())
		if !ok {
			serverError(w, r, errNoUser, "no authenticated user in context")

			return
		}

		label := strings.TrimSpace(r.URL.Query().Get("label"))
		if label == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("label is required"))

			return
		}

		if passkeyNameTooLong(label) {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("label", passkeyNameTooLongMessage))

			return
		}

		cred, err := deps.AuthService.FinishAddCredential(r.Context(), u, label, r)
		if errors.Is(err, auth.ErrPasskeyRegistered) {
			auth.WritePasskeyRequired(w)

			return
		}
		if writeSetupRequired(w, err) {
			return
		}
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("passkey registration failed"))

			return
		}

		writeJSON(w, http.StatusCreated, credentialInfoOf(cred))
	}
}

// maxPasskeyNameRunes is the longest name a passkey can have. Characters, not
// bytes, so a name in any script gets the same room.
const maxPasskeyNameRunes = 64

const passkeyNameTooLongMessage = "the name can be at most 64 characters"

func passkeyNameTooLong(label string) bool {
	return utf8.RuneCountInString(label) > maxPasskeyNameRunes
}

func handleCredentialsRename(store *auth.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Label *string `json:"label"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON with a string label"))

			return
		}
		label := ""
		if body.Label != nil {
			label = strings.TrimSpace(*body.Label)
		}
		if label == "" {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("label", "give the passkey a name"))

			return
		}
		if passkeyNameTooLong(label) {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("label", passkeyNameTooLongMessage))

			return
		}

		cred, err := store.RenameCredential(r.Context(), r.PathValue("id"), label)
		if err != nil {
			if errors.Is(err, auth.ErrCredentialNotFound) {
				writeJSON(w, http.StatusNotFound, errorBody("no such passkey"))

				return
			}
			serverError(w, r, err, "could not rename passkey")

			return
		}

		writeJSON(w, http.StatusOK, credentialInfoOf(cred))
	}
}

func handleCredentialsDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		kind, err := sessionKindOf(r, deps.AuthStore)
		if err != nil {
			serverError(w, r, err, "could not read session")

			return
		}

		if err := deps.AuthStore.RemoveCredential(r.Context(), r.PathValue("id"), kind); err != nil {
			if writeWayInRefusal(r.Context(), w, deps, "", err) {
				return
			}
			serverError(w, r, err, "could not remove passkey")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}
