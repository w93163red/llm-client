package main

import (
	_ "embed"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// The id names the desktop file (app.mishu.shell.desktop), which is how GNOME and KDE match the window to its icon and name.
const linuxApplicationID = "app.mishu.shell"

//go:embed assets/linux/mishu-256.png
var linuxAppIcon []byte

var quitWatchdogDelay = 3 * time.Second

// A GTK dialog runs a nested main loop, so Quit cannot finish while the quit question is open. A termination signal must not wait for a person to answer it.
func armQuitWatchdog(exit func()) { time.AfterFunc(quitWatchdogDelay, exit) }

func platformOptions(options *application.Options) {
	options.Icon = linuxAppIcon
	options.Linux = application.LinuxOptions{ApplicationID: linuxApplicationID, ProgramName: linuxApplicationID}
}

// A menu bar inside the window would take a row from the page, and WebKitGTK handles copy and paste without one.
func installMenu(*application.App) {}

// Most desktops have no tray to bring a hidden window back from, so closing the window quits through the same busy-session check as any quit. The window starts hidden and is shown once the page has loaded.
func installPlatform(_ *application.App, window *application.WebviewWindow, _ *visibility, pageLoaded func()) {
	window.OnWindowEvent(events.Linux.WindowLoadFinished, func(*application.WindowEvent) { pageLoaded() })
}
