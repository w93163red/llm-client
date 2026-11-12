package main

import (
	"os"
	"path/filepath"
	"sync/atomic"

	"github.com/w93163red/llm-client/apps/shell/internal/proxy"
)

const (
	folderTitle   = "Choose a folder"
	folderMessage = "Mishu runs the agent in this folder."
	folderButton  = "Choose"
)

type folderRequest struct {
	Title   string
	Message string
	Button  string
	// Start is empty when the panel should open where macOS last left it.
	Start string
}

type folderDialog interface {
	ChooseFolder(r folderRequest) (string, error)
}

func startFolder(start string) string {
	if !filepath.IsAbs(start) {
		return ""
	}
	if info, err := os.Stat(start); err != nil || !info.IsDir() {
		return ""
	}
	return filepath.Clean(start)
}

func folderPicker(d folderDialog) proxy.FolderPicker {
	return func(start string) (string, error) {
		return d.ChooseFolder(folderRequest{Title: folderTitle, Message: folderMessage, Button: folderButton, Start: startFolder(start)})
	}
}

// The front door exists before the window and its dialog do, and a headless shell never gets one.
type lateFolderPicker struct {
	picker atomic.Pointer[proxy.FolderPicker]
}

func (l *lateFolderPicker) set(pick proxy.FolderPicker) { l.picker.Store(&pick) }

func (l *lateFolderPicker) pick(start string) (string, error) {
	pick := l.picker.Load()
	if pick == nil {
		return "", proxy.ErrNoPicker
	}
	return (*pick)(start)
}
