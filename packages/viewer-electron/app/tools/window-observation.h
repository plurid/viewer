// Window selection stays in the main process. ScreenCaptureKit receives a single-window filter.
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <Vision/Vision.h>
#include "window-controls.h"

struct ViewerObservation {
  napi_deferred deferred;
  napi_async_work work;
  NSString *action;
  NSDictionary *source;
  NSDictionary *area;
  NSData *image;
  NSString *output;
  NSString *problem;
};
static NSArray<SCWindow *> *viewerVisibleWindows() {
  dispatch_semaphore_t ready = dispatch_semaphore_create(0);
  __block NSArray<SCWindow *> *windows = nil;
  [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES
      completionHandler:^(SCShareableContent *content, NSError *error) {
        if (!error) windows = content.windows;
        dispatch_semaphore_signal(ready);
      }];
  if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC))) return nil;
  return windows;
}
static NSDictionary *viewerWindowKey(SCWindow *window) {
  SCRunningApplication *owner = window.owningApplication;
  CGSize size = window.frame.size;
  if (!owner || !owner.bundleIdentifier.length || !owner.applicationName.length ||
      owner.processID == getpid() || !window.onScreen || window.windowLayer != 0 ||
      size.width < 32 || size.height < 32 || size.width > 32768 || size.height > 32768 ||
      window.title.length > 1024 || owner.applicationName.length > 255) return nil;
  NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:owner.processID];
  if (!application.launchDate || ![application.bundleIdentifier isEqual:owner.bundleIdentifier]) return nil;
  return @{@"number": @(window.windowID), @"pid": @(owner.processID),
      @"launch": @(llround(application.launchDate.timeIntervalSince1970 * 1000)),
      @"identity": owner.bundleIdentifier, @"application": owner.applicationName,
      @"title": window.title ?: @"", @"width": @(size.width), @"height": @(size.height)};
}
static SCWindow *viewerSelectedWindow(NSDictionary *source) {
  for (SCWindow *window in viewerVisibleWindows()) {
    if (window.windowID != [source[@"number"] unsignedIntValue]) continue;
    if ([viewerWindowKey(window) isEqualToDictionary:source]) return window;
  }
  return nil;
}
static NSData *viewerSnapshot(SCWindow *window) {
  SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
  SCStreamConfiguration *config = [SCStreamConfiguration new];
  config.showsCursor = NO;
  config.ignoreShadowsSingleWindow = YES;
  config.capturesAudio = NO;
  if (@available(macOS 14.2, *)) config.includeChildWindows = NO;
  const CGSize size = window.frame.size;
  const double scale = std::min<double>(filter.pointPixelScale, 2048.0 / std::max(size.width, size.height));
  if (!std::isfinite(scale) || scale <= 0) return nil;
  config.width = std::max<NSInteger>(1, lround(size.width * scale));
  config.height = std::max<NSInteger>(1, lround(size.height * scale));
  dispatch_semaphore_t ready = dispatch_semaphore_create(0);
  __block NSData *data = nil;
  [SCScreenshotManager captureImageWithFilter:filter configuration:config
      completionHandler:^(CGImageRef image, NSError *error) {
        @autoreleasepool {
          if (!error && image && CGImageGetWidth(image) == config.width && CGImageGetHeight(image) == config.height) {
            NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:image];
            data = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
          }
          dispatch_semaphore_signal(ready);
        }
      }];
  if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 6 * NSEC_PER_SEC))) return nil;
  return data;
}
static NSString *viewerReadRegion(NSData *picture) {
  VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
  request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
  request.usesLanguageCorrection = NO;
  VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithData:picture options:@{}];
  if (![handler performRequests:@[request] error:nil]) return nil;
  NSMutableString *result = [NSMutableString string];
  for (VNRecognizedTextObservation *line in request.results) {
    NSString *value = [line topCandidates:1].firstObject.string;
    if (value.length) [result appendFormat:@"%@%@", result.length ? @"\n" : @"", value];
    if (result.length >= 20000) break;
  }
  return [result stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

static void viewerObserve(napi_env, void *data) {
  @autoreleasepool {
    auto task = static_cast<ViewerObservation *>(data);
    @try {
      if ([task->action isEqual:@"text"]) {
        task->output = viewerReadRegion(task->image);
        task->image = nil;
        if (!task->output) task->problem = @"Could not recognize text in this region.";
        return;
      }
      if ([task->action isEqual:@"windows"]) {
        NSArray *visible = viewerVisibleWindows();
        if (!visible) {
          task->problem = @"Allow Viewer to record the screen in System Settings → Privacy & Security, then try again.";
          return;
        }
        NSMutableArray *keys = [NSMutableArray array];
        for (SCWindow *window in visible) {
          NSDictionary *key = viewerWindowKey(window);
          if (key) [keys addObject:key];
          if (keys.count >= 200) break;
        }
        NSData *bytes = [NSJSONSerialization dataWithJSONObject:keys options:0 error:nil];
        task->output = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
        return;
      }
      SCWindow *window = CGPreflightScreenCaptureAccess() ? viewerSelectedWindow(task->source) : nil;
      if (window) {
        if ([task->action isEqual:@"capture"]) task->image = viewerSnapshot(window);
        else if ([task->action isEqual:@"controls"]) {
          task->output = viewerControls(window, task->area);
          if (!task->output) {
            task->problem = @"Visible controls require Accessibility access and a uniquely identifiable window.";
            return;
          }
        }
      }
      if ((!task->image.length && !task->output) || !CGPreflightScreenCaptureAccess() || !viewerSelectedWindow(task->source))
        task->problem = @"The window changed or is no longer available. Choose it again.";
    } @catch (NSException *) {
      task->problem = @"Could not read the selected region.";
    }
  }
}
static void viewerObservationDone(napi_env env, napi_status status, void *data) {
  auto task = static_cast<ViewerObservation *>(data);
  if (status != napi_ok || task->problem || (!task->image.length && !task->output)) {
    napi_value error;
    napi_create_error(env, nullptr, text(env, task->problem ?: @"Could not read the selected region."), &error);
    napi_reject_deferred(env, task->deferred, error);
  } else {
    napi_value value;
    if (task->image) napi_create_buffer_copy(env, task->image.length, task->image.bytes, nullptr, &value);
    else value = text(env, task->output);
    napi_resolve_deferred(env, task->deferred, value);
  }
  napi_delete_async_work(env, task->work);
  delete task;
}

static napi_value viewerWindowObservation(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t count = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    NSString *action = count ? stringArg(env, args[0]) : nil;
    NSDictionary *request = nil;
    NSData *image = nil;
    if ([action isEqual:@"text"] && count == 2) {
      void *bytes = nullptr;
      size_t length = 0;
      if (napi_get_buffer_info(env, args[1], &bytes, &length) != napi_ok || !length || length > 4000000)
        return invalid(env);
      image = [NSData dataWithBytes:bytes length:length];
    } else if (([action isEqual:@"capture"] || [action isEqual:@"controls"]) && count == 2) {
      NSString *json = stringArg(env, args[1]);
      if (!json) return invalid(env);
      request = [NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
      if (![request isKindOfClass:NSDictionary.class] || ![request[@"source"] isKindOfClass:NSDictionary.class]) return invalid(env);
    } else if (![action isEqual:@"windows"] || count != 1) return invalid(env);
    auto task = new ViewerObservation{};
    task->action = action;
    task->image = image;
    task->source = request[@"source"];
    task->area = request[@"area"];
    napi_value promise;
    napi_create_promise(env, &task->deferred, &promise);
    if (napi_create_async_work(env, nullptr, text(env, @"Viewer region"), viewerObserve, viewerObservationDone,
                               task, &task->work) != napi_ok || napi_queue_async_work(env, task->work) != napi_ok) {
      if (task->work) napi_delete_async_work(env, task->work);
      delete task;
      napi_throw_error(env, nullptr, "Could not capture the selection.");
      return nullptr;
    }
    return promise;
  }
}
static void registerWindowObservation(napi_env env, napi_value exports) {
  napi_property_descriptor method = {"windowObservation", nullptr, viewerWindowObservation, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method);
}
