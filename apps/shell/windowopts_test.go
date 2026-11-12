package main

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestMainWindowHasNoTitleBarStrip(t *testing.T) {
	opts := mainWindowOptions("http://127.0.0.1:1/enter")
	bar := opts.Mac.TitleBar

	if !bar.AppearsTransparent {
		t.Error("AppearsTransparent = false, want true")
	}
	if !bar.HideTitle {
		t.Error("HideTitle = false, want true")
	}
	if !bar.FullSizeContent {
		t.Error("FullSizeContent = false, want true")
	}
	if bar.Hide {
		t.Error("Hide = true, want false: the traffic lights must stay")
	}
	if !bar.UseToolbar || !bar.HideToolbarSeparator {
		t.Errorf("UseToolbar = %v, HideToolbarSeparator = %v, want both true", bar.UseToolbar, bar.HideToolbarSeparator)
	}
	if bar.ToolbarStyle != application.MacToolbarStyleUnified {
		t.Errorf("ToolbarStyle = %d, want %d (unified)", bar.ToolbarStyle, application.MacToolbarStyleUnified)
	}
	if opts.Frameless {
		t.Error("Frameless = true, want false: a frameless window has no traffic lights")
	}
	if opts.Mac.InvisibleTitleBarHeight != 0 {
		t.Errorf("InvisibleTitleBarHeight = %d, want 0: the page marks its own drag regions", opts.Mac.InvisibleTitleBarHeight)
	}
}

func TestMainWindowKeepsItsSizeAndPage(t *testing.T) {
	opts := mainWindowOptions("http://127.0.0.1:1/enter")

	if opts.Name != "main" || opts.Title != "Mishu" {
		t.Errorf("Name = %q, Title = %q, want main and Mishu", opts.Name, opts.Title)
	}
	if opts.Width != 1280 || opts.Height != 820 || opts.MinWidth != 480 || opts.MinHeight != 360 {
		t.Errorf("size = %dx%d min %dx%d, want 1280x820 min 480x360", opts.Width, opts.Height, opts.MinWidth, opts.MinHeight)
	}
	if opts.URL != "http://127.0.0.1:1/enter" {
		t.Errorf("URL = %q", opts.URL)
	}
	if !opts.Hidden {
		t.Error("Hidden = false, want true: Wails would show the window on every finished navigation, even after the user closed it")
	}
}
