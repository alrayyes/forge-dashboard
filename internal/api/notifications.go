package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/push"
)

// NotificationsResponse matches components.schemas.NotificationsResponse: the
// key a browser subscribes with and the choices every device shares (#8043).
type NotificationsResponse struct {
	VAPIDPublicKey string           `json:"vapidPublicKey"`
	Events         push.Preferences `json:"events"`
}

// notificationSubscriptionRequest matches components.schemas.PushSubscription,
// the shape a browser's PushSubscription.toJSON() gives.
type notificationSubscriptionRequest struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// notificationDeviceRequest matches components.schemas.PushDevice.
type notificationDeviceRequest struct {
	Endpoint string `json:"endpoint"`
}

func notificationsUnavailable(w http.ResponseWriter) {
	writeJSON(w, http.StatusServiceUnavailable, errorBody("notifications are not available"))
}

func handleNotificationsGet(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if deps.Push == nil {
			notificationsUnavailable(w)

			return
		}
		cfg, err := deps.Push.Config(r.Context())
		if err != nil {
			serverError(w, r, err, "could not load notification settings")

			return
		}

		writeJSON(w, http.StatusOK, NotificationsResponse{VAPIDPublicKey: cfg.VAPIDPublicKey, Events: cfg.Events})
	}
}

func handleNotificationsPut(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if deps.Push == nil {
			notificationsUnavailable(w)

			return
		}
		current, err := deps.Push.Config(r.Context())
		if err != nil {
			serverError(w, r, err, "could not load notification settings")

			return
		}
		// Decoded over the saved choices, so a kind an older page doesn't know
		// of keeps its setting.
		events := current.Events
		if err := json.NewDecoder(r.Body).Decode(&events); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if err := deps.Push.SetPreferences(r.Context(), events); err != nil {
			serverError(w, r, err, "could not save notification settings")

			return
		}
		cfg, err := deps.Push.Config(r.Context())
		if err != nil {
			serverError(w, r, err, "could not load notification settings")

			return
		}

		writeJSON(w, http.StatusOK, NotificationsResponse{VAPIDPublicKey: cfg.VAPIDPublicKey, Events: cfg.Events})
	}
}

func handleNotificationSubscriptionPut(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if deps.Push == nil {
			notificationsUnavailable(w)

			return
		}
		var req notificationSubscriptionRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		err := deps.Push.Subscribe(r.Context(), push.Subscription{Endpoint: req.Endpoint, P256dh: req.Keys.P256dh, Auth: req.Keys.Auth})
		if errors.Is(err, push.ErrInvalidSubscription) {
			writeJSON(w, http.StatusBadRequest, errorBody("not a push subscription"))

			return
		}
		if errors.Is(err, push.ErrTooManyDevices) {
			writeJSON(w, http.StatusConflict, errorBody("too many devices: turn one off first"))

			return
		}
		if err != nil {
			serverError(w, r, err, "could not save this device")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

func handleNotificationSubscriptionDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if deps.Push == nil {
			notificationsUnavailable(w)

			return
		}
		var req notificationDeviceRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Endpoint == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if err := deps.Push.Unsubscribe(r.Context(), req.Endpoint); err != nil {
			serverError(w, r, err, "could not remove this device")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

func handleNotificationTest(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if deps.Push == nil {
			notificationsUnavailable(w)

			return
		}
		var req notificationDeviceRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Endpoint == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		err := deps.Push.SendTest(r.Context(), req.Endpoint)
		if errors.Is(err, push.ErrUnknownDevice) {
			writeJSON(w, http.StatusNotFound, errorBody("this device is not subscribed"))

			return
		}
		if err != nil {
			serverError(w, r, err, "could not send the test notification")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}
