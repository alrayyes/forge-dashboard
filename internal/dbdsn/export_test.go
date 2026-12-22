package dbdsn

// ConfigureWithIdleTime is Configure with a short idle time, so a test does not
// wait five minutes to see an idle connection expire.
var ConfigureWithIdleTime = configure
