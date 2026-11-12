package main

import "github.com/wailsapp/wails/v3/pkg/application"

const (
	mainWindowWidth  = 1280
	mainWindowHeight = 820
)

// The unified toolbar style, with the toolbar and its separator hidden, is what moves the traffic lights down to the middle of the 52 px web top row.
func mainWindowOptions(launchURL string) application.WebviewWindowOptions {
	return application.WebviewWindowOptions{
		Name:      "main",
		Title:     "Mishu",
		Width:     mainWindowWidth,
		Height:    mainWindowHeight,
		MinWidth:  480,
		MinHeight: 360,
		URL:       launchURL,
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHiddenInsetUnified,
		},
	}
}
