package main

import (
	"context"
	"fmt"
	"os"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"github.com/w93163red/llm-client/apps/shell/internal/sessions"
)

func runWindow(f *front, signals <-chan os.Signal) error {
	var forced atomic.Bool
	var app *application.App

	shouldQuit := func() bool {
		if forced.Load() {
			return true
		}
		url, ok := f.serverURL()
		if !ok {
			return true
		}
		busy, err := sessions.Busy(context.Background(), url)
		if err != nil || busy == 0 {
			return true
		}
		go confirmQuit(app, busy, &forced)
		return false
	}

	app = application.New(application.Options{
		Name:                        "Mishu",
		DisableDefaultSignalHandler: true,
		ShouldQuit:                  shouldQuit,
		OnShutdown:                  f.shutdown,
	})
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

	tray := app.SystemTray.New()
	tray.SetLabel("Mishu")
	menu := app.NewMenu()
	menu.Add("Show Mishu").OnClick(func(*application.Context) { show() })
	menu.AddSeparator()
	menu.Add("Quit Mishu").OnClick(func(*application.Context) { app.Quit() })
	tray.SetMenu(menu)
	tray.OnClick(show)

	forceQuit := func() {
		forced.Store(true)
		app.Quit()
	}
	go func() {
		<-signals
		forceQuit()
	}()
	go announceStartFailure(f, wailsDialog{app}, forceQuit)
	return app.Run()
}

type wailsDialog struct{ app *application.App }

func (d wailsDialog) Show(title, message string, quit func()) {
	dialog := d.app.Dialog.Error().SetTitle(title).SetMessage(message)
	button := dialog.AddButton("Quit")
	button.OnClick(quit)
	dialog.SetDefaultButton(button)
	dialog.Show()
}

func confirmQuit(app *application.App, busy int, forced *atomic.Bool) {
	noun := "sessions are"
	if busy == 1 {
		noun = "session is"
	}
	dialog := app.Dialog.Question().
		SetTitle("Quit Mishu?").
		SetMessage(fmt.Sprintf("%d %s still working. Quitting stops them.", busy, noun))
	quit := dialog.AddButton("Quit")
	quit.OnClick(func() {
		forced.Store(true)
		app.Quit()
	})
	keep := dialog.AddButton("Keep Running")
	dialog.SetDefaultButton(keep)
	dialog.SetCancelButton(keep)
	dialog.Show()
}
