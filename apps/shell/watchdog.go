package main

import "time"

var quitWatchdogDelay = 3 * time.Second

// A GTK dialog runs a nested main loop, so Quit cannot finish while the quit question is open.
func armQuitWatchdog(exit func()) { time.AfterFunc(quitWatchdogDelay, exit) }
