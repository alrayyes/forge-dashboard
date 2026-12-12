package dashboard

import "errors"

type notSentError struct{ error }

func (e notSentError) Unwrap() error { return e.error }

// NotSent marks err as met before a write reached the forge, such as a read
// that had to come first. It reads and unwraps as err does.
func NotSent(err error) error {
	if err == nil {
		return nil
	}

	return notSentError{err}
}

// Sent says whether a write that answered err was put to the forge.
func Sent(err error) bool {
	var notSent notSentError

	return !errors.As(err, &notSent)
}
