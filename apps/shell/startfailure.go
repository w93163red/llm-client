package main

const startFailureTitle = "Mishu could not start"

type startFailureDialog interface {
	Show(title, message string, quit func())
}

func announceStartFailure(f *front, dialog startFailureDialog, quit func()) {
	<-f.sup.GaveUp()
	dialog.Show(startFailureTitle, f.startupError().Error(), quit)
}
