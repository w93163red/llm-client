package main

import (
	"testing"
	"time"
)

func TestAQuitStuckBehindADialogEndsTheShellAfterTheDelay(t *testing.T) {
	old := quitWatchdogDelay
	quitWatchdogDelay = 20 * time.Millisecond
	defer func() { quitWatchdogDelay = old }()

	exited := make(chan struct{})
	armQuitWatchdog(func() { close(exited) })
	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		t.Fatal("the watchdog never ended the shell")
	}
}
