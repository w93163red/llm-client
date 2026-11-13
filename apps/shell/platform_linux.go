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

// A GTK dialog runs a nested main loop, so Quit cannot finish while the quit question is open.
func armQuitWatchdog(exit func()) { time.AfterFunc(quitWatchdogDelay, exit) }

func platformOptions(options *application.Options) {
	options.Icon = linuxAppIcon
	options.Linux = application.LinuxOptions{ApplicationID: linuxApplicationID, ProgramName: linuxApplicationID}
}

func installMenu(*application.App) {}

// Most desktops have no tray to bring a hidden window back from, so closing the window quits through the same busy-session check as any quit.
func installPlatform(_ *application.App, window *application.WebviewWindow, _ *visibility, pageLoaded func()) {
	window.OnWindowEvent(events.Linux.WindowLoadFinished, func(*application.WindowEvent) { pageLoaded() })
}
