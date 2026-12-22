// Viewer's items in the macOS Services menu: open the chosen files, or start a text from the
// selection. The menu itself is declared in Info.plist (tools/services.ts). A service only hands
// Viewer what the person chose: nothing is written back to the other app's pasteboard.
#import <AppKit/AppKit.h>
#include <node_api.h>

static const NSUInteger viewerServiceFiles = 100;
static const NSUInteger viewerServiceText = 1000000;

struct ViewerServiceRequest {
  NSArray<NSString *> *files;
  NSString *text;
};

static napi_threadsafe_function viewerServiceNotify = nullptr;

static void viewerServiceJS(napi_env env, napi_value callback, void *, void *data) {
  auto request = static_cast<ViewerServiceRequest *>(data);
  if (env && callback) {
    napi_value receiver, files, text;
    napi_get_undefined(env, &receiver);
    napi_create_array(env, &files);
    uint32_t index = 0;
    for (NSString *file in request->files) {
      napi_value item;
      napi_create_string_utf8(env, file.UTF8String, NAPI_AUTO_LENGTH, &item);
      napi_set_element(env, files, index++, item);
    }
    if (request->text) {
      napi_create_string_utf8(env, request->text.UTF8String, NAPI_AUTO_LENGTH, &text);
    } else {
      napi_get_null(env, &text);
    }
    napi_value args[] = {files, text};
    napi_call_function(env, receiver, callback, 2, args, nullptr);
  }
  request->files = nil;
  request->text = nil;
  delete request;
}

static BOOL viewerServiceSend(NSArray<NSString *> *files, NSString *text) {
  if (!viewerServiceNotify) return NO;
  auto request = new ViewerServiceRequest{files, text};
  if (napi_call_threadsafe_function(viewerServiceNotify, request, napi_tsfn_nonblocking) == napi_ok) {
    return YES;
  }
  request->files = nil;
  request->text = nil;
  delete request;
  return NO;
}

@interface ViewerServices : NSObject
@end

@implementation ViewerServices
- (void)openInViewer:(NSPasteboard *)pasteboard
            userData:(NSString *)data
               error:(NSString **)error {
  NSArray<NSURL *> *chosen =
      [pasteboard readObjectsForClasses:@[NSURL.class]
                                options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
  NSMutableArray<NSString *> *files = [NSMutableArray array];
  for (NSURL *url in chosen) {
    // Finder may send a file reference URL, which has no path of its own.
    NSString *path = url.filePathURL.path;
    if (path.isAbsolutePath) [files addObject:path];
  }
  if (!files.count) {
    *error = @"Viewer received no files to open.";
  } else if (files.count > viewerServiceFiles) {
    *error = @"Viewer opens up to 100 files at a time.";
  } else if (!viewerServiceSend(files, nil)) {
    *error = @"Viewer could not open the files.";
  }
}

- (void)newTextInViewer:(NSPasteboard *)pasteboard
               userData:(NSString *)data
                  error:(NSString **)error {
  NSString *text = [pasteboard stringForType:NSPasteboardTypeString];
  if (!text.length) {
    *error = @"Viewer received no text.";
  } else if (text.length > viewerServiceText) {
    *error = @"The selected text is too long for a new text in Viewer.";
  } else if (!viewerServiceSend(@[], text)) {
    *error = @"Viewer could not open the text.";
  }
}
@end

static ViewerServices *viewerServices = nil;

// provideServices(callback): callback(files, text) runs for each use of a Services item.
static napi_value provideServices(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t count = 1;
    napi_value args[1], name, result;
    napi_valuetype type = napi_undefined;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count == 1) napi_typeof(env, args[0], &type);
    if (!NSThread.isMainThread || type != napi_function || viewerServices) {
      napi_throw_type_error(env, nullptr, "Services are provided once, from the main process.");
      return nullptr;
    }
    napi_create_string_utf8(env, "Viewer Services menu", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, args[0], nullptr, name, 0, 1, nullptr, nullptr,
                                        nullptr, viewerServiceJS, &viewerServiceNotify) != napi_ok) {
      viewerServiceNotify = nullptr;
      napi_throw_error(env, nullptr, "Could not provide Viewer's Services.");
      return nullptr;
    }
    // Waiting for a service must not keep Viewer from quitting.
    napi_unref_threadsafe_function(env, viewerServiceNotify);
    viewerServices = [ViewerServices new];
    NSApp.servicesProvider = viewerServices;
    napi_get_undefined(env, &result);
    return result;
  }
}

static void registerServices(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {
    {"provideServices", nullptr, provideServices, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
}
