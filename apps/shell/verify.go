package main

import (
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const verifyHooksEnv = "MISHU_VERIFY_HOOKS"

const verifyCommandFile = "verify-command"

const verifyReportPrefix = "mishu-verify:"

// The page runs these inside the real WebKit view. Both answer through the same bridge the titlebar uses, so a report
// at all means the bridge exists.
const (
	verifyReportScript = `(function () {
  var ext = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.external;
  var side = document.querySelector('aside[aria-label="Sessions"] .titlebar-drag');
  ext.postMessage('` + verifyReportPrefix + `' + JSON.stringify({
    bridge: typeof ext.postMessage,
    shell: document.documentElement.dataset.shell || '',
    fullscreen: document.documentElement.hasAttribute('data-fullscreen'),
    path: location.pathname,
    sidebarPadLeft: side ? getComputedStyle(side).paddingLeft : ''
  }));
})()`

	verifyDoubleClickScript = `(function () {
  var bar = document.querySelector('.titlebar-drag');
  bar.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
})()`

	verifyReloadScript = `location.reload()`

	verifyDragScript = `(function () {
  var bar = document.querySelector('.titlebar-drag');
  bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1, buttons: 1, view: window }));
  bar.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, view: window }));
  bar.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, view: window }));
})()`
)

func verifyHooksOn(env func(string) string) bool { return env(verifyHooksEnv) == "1" }

// watchVerifySignals are the local triggers a verify script uses in place of mouse and keyboard input, which need an
// Accessibility grant. SIGUSR1 and SIGUSR2 always work, as they match Cmd+Q and the red button. SIGWINCH exists only
// when MISHU_VERIFY_HOOKS=1 is in the environment of the app, and runs the command named in the poke file.
func watchVerifySignals(quit, closeWindow, poke func()) {
	routes := map[os.Signal]func(){syscall.SIGUSR1: quit, syscall.SIGUSR2: closeWindow}
	if poke != nil {
		routes[syscall.SIGWINCH] = poke
	}
	triggers := make(chan os.Signal, 4)
	for sig := range routes {
		signal.Notify(triggers, sig)
	}
	for sig := range triggers {
		routes[sig]()
	}
}

// pokeFromFile runs the verify command that a script wrote to path before it sent the signal. A signal carries no
// argument, and one file keeps the number of signals the app listens for at one.
func pokeFromFile(path string, commands map[string]func()) func() {
	return func() {
		raw, err := os.ReadFile(path)
		if err != nil {
			return
		}
		if run, ok := commands[strings.TrimSpace(string(raw))]; ok {
			run()
		}
	}
}

// gestureScript is the double click that zooms the window. In full screen it is the press and move that start a drag,
// because Wails ignores a drag there and so a synthetic press, which carries no native mouse event, starts nothing.
func gestureScript(fullscreen bool) string {
	if fullscreen {
		return verifyDragScript
	}
	return verifyDoubleClickScript
}

func logPageReport(log *slog.Logger) func(application.Window, string, *application.OriginInfo) {
	return func(_ application.Window, message string, origin *application.OriginInfo) {
		log.Info("page report", "origin", origin.Origin, "message", message)
	}
}
