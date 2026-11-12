package main

import (
	"context"
	_ "embed"
	"os"
	"os/signal"
	"syscall"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"github.com/w93163red/llm-client/apps/shell/internal/sessions"
)

//go:embed assets/tray-template@2x.png
var trayIcon []byte

func runWindow(f *front, signals <-chan os.Signal) error {
	var app *application.App

	gate := &quitGate{
		busy: func() (int, error) {
			url, ok := f.serverURL()
			if !ok {
				return 0, errNoServer
			}
			return sessions.Busy(context.Background(), url)
		},
		quit: func() { app.Quit() },
	}

	app = application.New(application.Options{
		Name:                        "Mishu",
		DisableDefaultSignalHandler: true,
		ShouldQuit:                  gate.ShouldQuit,
		OnShutdown:                  f.shutdown,
	})
	gate.dialog = wailsDialog{app}
	app.Menu.SetApplicationMenu(application.DefaultApplicationMenu())

	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:      "main",
		Title:     "Mishu",
		Width:     1280,
		Height:    820,
		MinWidth:  480,
		MinHeight: 360,
		URL:       f.launchURL,
	})
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		e.Cancel()
		window.Hide()
	})
	show := func() {
		window.Show()
		window.Focus()
	}
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) { show() })

	installTray(wailsTray{app, app.SystemTray.New()}, trayIcon, trayActions{show: show, quit: app.Quit})

	forceQuit := gate.Force
	go func() {
		<-signals
		forceQuit()
	}()
	go watchLocalTriggers(app.Quit, window.Close)
	go announceStartFailure(f, wailsDialog{app}, forceQuit)
	return app.Run()
}

// watchLocalTriggers lets a same-user process do what Cmd+Q and the red close button do, so the
// verify skill can reach both without an Accessibility grant. SIGUSR1 asks to quit and goes through
// the quit confirmation; SIGUSR2 closes the main window, which only hides it.
func watchLocalTriggers(quit, closeWindow func()) {
	triggers := make(chan os.Signal, 1)
	signal.Notify(triggers, syscall.SIGUSR1, syscall.SIGUSR2)
	for sig := range triggers {
		if sig == syscall.SIGUSR1 {
			quit()
		} else {
			closeWindow()
		}
	}
}

type wailsMenu struct{ menu *application.Menu }

func (m wailsMenu) Item(label string, onClick func()) {
	m.menu.Add(label).OnClick(func(*application.Context) { onClick() })
}

func (m wailsMenu) Separator() { m.menu.AddSeparator() }

type wailsTray struct {
	app  *application.App
	tray *application.SystemTray
}

func (t wailsTray) SetTemplateIcon(icon []byte) { t.tray.SetTemplateIcon(icon) }

func (t wailsTray) SetMenu(build func(menuBuilder)) {
	menu := t.app.NewMenu()
	build(wailsMenu{menu})
	t.tray.SetMenu(menu)
}

func (t wailsTray) OnClick(handler func()) { t.tray.OnClick(handler) }

type wailsDialog struct{ app *application.App }

func (d wailsDialog) Show(title, message string, quit func()) {
	dialog := d.app.Dialog.Error().SetTitle(title).SetMessage(message)
	button := dialog.AddButton("Quit")
	button.OnClick(quit)
	dialog.SetDefaultButton(button)
	dialog.Show()
}

func (d wailsDialog) Ask(q question) {
	dialog := d.app.Dialog.Question().SetTitle(q.Title).SetMessage(q.Message)
	for _, b := range q.Buttons {
		button := dialog.AddButton(b.Label)
		if b.OnClick != nil {
			button.OnClick(b.OnClick)
		}
		if b.Default {
			dialog.SetDefaultButton(button)
		}
		if b.Cancel {
			dialog.SetCancelButton(button)
		}
	}
	dialog.Show()
}
