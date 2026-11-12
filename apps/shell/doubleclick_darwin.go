package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Foundation
#import <Foundation/Foundation.h>

static const char* doubleClickPreference(void) {
	NSString *action = [[NSUserDefaults standardUserDefaults] stringForKey:@"AppleActionOnDoubleClick"];
	return action == nil ? "" : [action UTF8String];
}
*/
import "C"

// NSUserDefaults also answers the command line form -AppleActionOnDoubleClick <value>, so a run can try each choice without touching the user's setting.
func titlebarDoubleClickPreference() string {
	return C.GoString(C.doubleClickPreference())
}
