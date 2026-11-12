package main

import (
	"context"
	_ "embed"
	"log/slog"
	"os"
	"path/filepath"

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

	bar := &titlebar{preference: titlebarDoubleClickPreference, settle: realSettling, done: func(outcome string) { f.log.Info("title bar double click", "outcome", outcome) }}
	reportPage := func(application.Window, string, *application.OriginInfo) {}
	verify := verifyHooksOn(os.Getenv)
	options := application.Options{
		Name:                        "Mishu",
		DisableDefaultSignalHandler: true,
		ShouldQuit:                  gate.ShouldQuit,
		OnShutdown:                  f.shutdown,
	}
	if verify {
		options.LogLevel = slog.LevelDebug
		reportPage = logPageReport(f.log)
	}
	options.RawMessageHandler = routeRawMessages(func() { go bar.DoubleClick() }, reportPage)
	app = application.New(options)
	dialog := wailsDialog{app: app, log: f.log}
	gate.dialog = dialog
	app.Menu.SetApplicationMenu(application.DefaultApplicationMenu())

	window := app.Window.NewWithOptions(mainWindowOptions(f.launchURL))
	dialog.window = window
	f.folders.set(folderPicker(dialog))
	bar.attach(wailsFrameWindow{window})
	windowVisibility := &visibility{
		hide:  func() { window.Hide() },
		show:  func() { window.Show() },
		focus: window.Focus,
	}
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		e.Cancel()
		windowVisibility.Hide()
	})
	window.OnWindowEvent(events.Mac.WebViewDidFinishNavigation, func(*application.WindowEvent) {
		f.log.Info("page loaded", "shown", windowVisibility.PageLoaded())
	})
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) { windowVisibility.Show() })

	link := fullscreenNotice{run: window.ExecJS, fullscreen: window.IsFullscreen}
	window.OnWindowEvent(events.Common.WindowFullscreen, func(*application.WindowEvent) { link.TellFullscreen() })
	window.OnWindowEvent(events.Common.WindowUnFullscreen, func(*application.WindowEvent) { link.TellFullscreen() })
	window.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) { link.TellFullscreen() })

	installTray(wailsTray{app, app.SystemTray.New()}, trayIcon, trayActions{show: windowVisibility.Show, quit: app.Quit})

	go func() {
		<-signals
		gate.Force()
	}()
	var poke func()
	if verify {
		poke = pokeFromFile(filepath.Join(f.cfg.dataDir, verifyCommandFile), map[string]func(){
			"fullscreen": window.ToggleFullscreen,
			"report":     func() { window.ExecJS(verifyReportScript) },
			"gesture":    func() { window.ExecJS(gestureScript(window.IsFullscreen())) },
			"reload":     func() { window.ExecJS(verifyReloadScript) },
			"browse":     func() { window.ExecJS(verifyBrowseScript) },
		})
	}
	go watchVerifySignals(app.Quit, window.Close, poke)
	go announceStartFailure(f, dialog, gate.Force)
	return app.Run()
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

type wailsDialog struct {
	app    *application.App
	window application.Window
	log    *slog.Logger
}

func (d wailsDialog) ChooseFolder(r folderRequest) (string, bool, error) {
	dialog := d.app.Dialog.OpenFile().
		CanChooseDirectories(true).
		CanChooseFiles(false).
		CanCreateDirectories(true).
		SetTitle(r.Title).
		SetMessage(r.Message).
		SetButtonText(r.Button).
		AttachToWindow(d.window)
	if r.Start != "" {
		dialog.SetDirectory(r.Start)
	}
	d.log.Info("folder chooser opened", "hasStart", r.Start != "")
	path, err := dialog.PromptForSingleSelection()
	d.log.Info("folder chooser closed", "chosen", path != "", "failed", err != nil)
	return path, path != "", err
}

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
