// Show in Finder from other apps: which app macOS sends those files to (the NSFileViewer default),
// and which app sent the files Viewer is being asked to open.
#import <AppKit/AppKit.h>
#include <node_api.h>
#include <libproc.h>

static CFStringRef const fileViewerKey = CFSTR("NSFileViewer");

static napi_value fileViewerText(napi_env env, NSString *text) {
  napi_value value;
  if (text) {
    napi_create_string_utf8(env, text.UTF8String, NAPI_AUTO_LENGTH, &value);
  } else {
    napi_get_null(env, &value);
  }
  return value;
}

// fileViewer(): the bundle ID chosen for this user in every app, or null when Finder has the job.
static napi_value fileViewer(napi_env env, napi_callback_info) {
  @autoreleasepool {
    CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser,
                             kCFPreferencesAnyHost);
    id value = CFBridgingRelease(CFPreferencesCopyValue(fileViewerKey, kCFPreferencesAnyApplication,
                                                        kCFPreferencesCurrentUser,
                                                        kCFPreferencesAnyHost));
    return fileViewerText(env, [value isKindOfClass:NSString.class] ? value : nil);
  }
}

// setFileViewer(bundleID | null): null gives the job back to Finder.
static napi_value setFileViewer(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t count = 1;
    napi_value args[1], result;
    napi_valuetype type = napi_undefined;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count == 1) napi_typeof(env, args[0], &type);
    NSString *bundleID = nil;
    if (type == napi_string) {
      char text[256];
      size_t length = 0;
      napi_get_value_string_utf8(env, args[0], text, sizeof(text), &length);
      bundleID = [[NSString alloc] initWithBytes:text length:length encoding:NSUTF8StringEncoding];
    }
    if (type != napi_null && !bundleID.length) {
      napi_throw_type_error(env, nullptr, "Give a bundle ID, or null for Finder.");
      return nullptr;
    }
    CFPreferencesSetValue(fileViewerKey, (__bridge CFStringRef)bundleID,
                          kCFPreferencesAnyApplication, kCFPreferencesCurrentUser,
                          kCFPreferencesAnyHost);
    bool saved = CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser,
                                          kCFPreferencesAnyHost);
    napi_get_boolean(env, saved, &result);
    return result;
  }
}

// openSender(): the executable of the app whose request is being handled now, or null when there is
// no request or its app has already quit, as the `open` command has.
static napi_value openSender(napi_env env, napi_callback_info) {
  @autoreleasepool {
    NSAppleEventDescriptor *event = NSAppleEventManager.sharedAppleEventManager.currentAppleEvent;
    pid_t sender = [event attributeDescriptorForKeyword:keySenderPIDAttr].int32Value;
    char file[PROC_PIDPATHINFO_MAXSIZE];
    if (sender <= 0 || proc_pidpath(sender, file, sizeof(file)) <= 0) {
      return fileViewerText(env, nil);
    }
    return fileViewerText(env, [NSFileManager.defaultManager stringWithFileSystemRepresentation:file
                                                                                         length:strlen(file)]);
  }
}

static void registerFileViewer(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {
    {"fileViewer", nullptr, fileViewer, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"setFileViewer", nullptr, setFileViewer, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"openSender", nullptr, openSender, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
}
