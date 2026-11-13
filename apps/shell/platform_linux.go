package main

import (
	_ "embed"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// The id names the desktop file (app.mishu.shell.desktop), which is how GNOME and KDE match the window to its icon and name.
const linuxApplicationID = "app.mishu.shell"

//go:embed assets/linux/mishu-256.png
var linuxAppIcon []byte

func platformOptions(options *application.Options) {
	options.Icon = linuxAppIcon
	options.Linux = application.LinuxOptions{ApplicationID: linuxApplicationID, ProgramName: linuxApplicationID}
}

func installMenu(*application.App) {}

func installPlatform(app *application.App, window *application.WebviewWindow, _ *visibility, pageLoaded func()) {
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		e.Cancel()
		app.Quit()
	})
	window.OnWindowEvent(events.Linux.WindowLoadFinished, func(*application.WindowEvent) { pageLoaded() })
}
