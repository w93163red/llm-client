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
	Start   string
}

type folderDialog interface {
	ChooseFolder(r folderRequest) (path string, chosen bool, err error)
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
	return func(start string) (string, bool, error) {
		return d.ChooseFolder(folderRequest{Title: folderTitle, Message: folderMessage, Button: folderButton, Start: startFolder(start)})
	}
}

type lateFolderPicker struct {
	picker atomic.Pointer[proxy.FolderPicker]
}

func (l *lateFolderPicker) set(pick proxy.FolderPicker) { l.picker.Store(&pick) }

func (l *lateFolderPicker) pick(start string) (string, bool, error) {
	pick := l.picker.Load()
	if pick == nil {
		return "", false, proxy.ErrNoPicker
	}
	return (*pick)(start)
}
