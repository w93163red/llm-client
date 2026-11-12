package main

import "github.com/wailsapp/wails/v3/pkg/application"

const (
	mainWindowWidth  = 1280
	mainWindowHeight = 820
)

func mainWindowOptions(launchURL string) application.WebviewWindowOptions {
	return application.WebviewWindowOptions{
		Name:      "main",
		Title:     "Mishu",
		Width:     mainWindowWidth,
		Height:    mainWindowHeight,
		MinWidth:  480,
		MinHeight: 360,
		URL:       launchURL,
		Hidden:    true,
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHiddenInsetUnified,
		},
	}
}
