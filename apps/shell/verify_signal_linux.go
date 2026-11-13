package main

import "syscall"

// WebKit's JavaScript engine takes SIGUSR1 for its garbage collector and replaces any handler installed before it, so a SIGUSR1 sent to the shell would crash it.
const verifyQuitSignal = syscall.SIGHUP
