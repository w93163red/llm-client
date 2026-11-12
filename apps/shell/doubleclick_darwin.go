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

func titlebarDoubleClickPreference() string {
	return C.GoString(C.doubleClickPreference())
}
