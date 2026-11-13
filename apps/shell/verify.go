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

	verifyBrowseScript = `(function () {
  document.querySelector('[data-testid="folder-browse"]').click();
})()`

	verifyDragScript = `(function () {
  var bar = document.querySelector('.titlebar-drag');
  bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1, buttons: 1, view: window }));
  bar.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, view: window }));
  bar.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, view: window }));
})()`
)

func verifyHooksOn(env func(string) string) bool { return env(verifyHooksEnv) == "1" }

// Verify scripts use these signals in place of mouse and keyboard input, which need an Accessibility grant.
func watchVerifySignals(quit, closeWindow, poke func()) {
	routes := map[os.Signal]func(){verifyQuitSignal: quit, syscall.SIGUSR2: closeWindow}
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

// A signal carries no argument, so the script writes the command to path before it sends the signal.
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

// A synthetic press carries no native mouse event, so the drag gesture is sent only in full screen, where Wails ignores a drag.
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
