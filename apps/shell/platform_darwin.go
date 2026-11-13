package main

import (
	_ "embed"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed assets/tray-template@2x.png
var trayIcon []byte

func platformOptions(*application.Options) {}

func installMenu(app *application.App) {
	app.Menu.SetApplicationMenu(application.DefaultApplicationMenu())
}

func installPlatform(app *application.App, window *application.WebviewWindow, shown *visibility, pageLoaded func()) {
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		e.Cancel()
		shown.Hide()
	})
	window.OnWindowEvent(events.Mac.WebViewDidFinishNavigation, func(*application.WindowEvent) { pageLoaded() })
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) { shown.Show() })
	installTray(wailsTray{app, app.SystemTray.New()}, trayIcon, trayActions{show: shown.Show, quit: app.Quit})
}
