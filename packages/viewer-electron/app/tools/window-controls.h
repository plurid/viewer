// Read labels only for controls that fit completely inside the selected window region.
#import <ApplicationServices/ApplicationServices.h>

static id viewerAXValue(AXUIElementRef element, CFStringRef field) {
  CFTypeRef value = nullptr;
  if (AXUIElementCopyAttributeValue(element, field, &value) != kAXErrorSuccess || !value) return nil;
  return CFBridgingRelease(value);
}
static CGRect viewerAXFrame(AXUIElementRef element) {
  id position = viewerAXValue(element, kAXPositionAttribute);
  id size = viewerAXValue(element, kAXSizeAttribute);
  CGRect frame = CGRectZero;
  if (!position || !size ||
      CFGetTypeID((__bridge CFTypeRef)position) != AXValueGetTypeID() ||
      CFGetTypeID((__bridge CFTypeRef)size) != AXValueGetTypeID() ||
      !AXValueGetValue((__bridge AXValueRef)position, kAXValueTypeCGPoint, &frame.origin) ||
      !AXValueGetValue((__bridge AXValueRef)size, kAXValueTypeCGSize, &frame.size)) return CGRectNull;
  return frame;
}
static NSArray *viewerAXChildren(AXUIElementRef element, CFStringRef key, CFIndex max) {
  CFIndex count = 0;
  if (AXUIElementGetAttributeValueCount(element, key, &count) != kAXErrorSuccess || count < 1) return @[];
  CFArrayRef list = nullptr;
  if (AXUIElementCopyAttributeValues(element, key, 0, std::min(max, count), &list) != kAXErrorSuccess || !list)
    return @[];
  return CFBridgingRelease(list);
}
static NSString *viewerControls(SCWindow *window, NSDictionary *area) {
  if (!AXIsProcessTrusted()) return nil;
  pid_t pid = window.owningApplication.processID;
  id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
  if (!app) return nil;
  AXUIElementRef application = (__bridge AXUIElementRef)app;
  AXUIElementSetMessagingTimeout(application, 0.1);
  CGRect frame = window.frame;
  const CGRect box = CGRectMake(frame.origin.x + frame.size.width * [area[@"x"] doubleValue],
                                frame.origin.y + frame.size.height * [area[@"y"] doubleValue],
                                frame.size.width * [area[@"width"] doubleValue],
                                frame.size.height * [area[@"height"] doubleValue]);
  if (CGRectIsEmpty(box) || !CGRectContainsRect(frame, box)) return nil;
  // A title and bounds must identify exactly one window in this process.
  id root = nil;
  for (id item in viewerAXChildren(application, kAXWindowsAttribute, 128)) {
    AXUIElementRef element = (__bridge AXUIElementRef)item;
    if (!CGRectEqualToRect(viewerAXFrame(element), frame)) continue;
    if (![viewerAXValue(element, kAXTitleAttribute) isEqual:window.title ?: @""]) continue;
    if (root) return nil;
    root = item;
  }
  if (!root) return nil;
  const CFAbsoluteTime deadline = CFAbsoluteTimeGetCurrent() + 1.5;
  NSMutableArray *pending = [NSMutableArray arrayWithObject:root];
  NSMutableArray<NSString *> *labels = [NSMutableArray array];
  NSSet *allowed = [NSSet setWithArray:@[@"AXButton", @"AXCheckBox", @"AXRadioButton", @"AXStaticText",
      @"AXLink", @"AXPopUpButton", @"AXMenuButton", @"AXTab", @"AXHeading", @"AXDisclosureTriangle"]];
  for (NSUInteger i = 0; i < pending.count && i < 384 && labels.count < 64; ++i) {
    if (CFAbsoluteTimeGetCurrent() > deadline) break;
    AXUIElementRef item = (__bridge AXUIElementRef)pending[i];
    pid_t owner = 0;
    if (AXUIElementGetPid(item, &owner) != kAXErrorSuccess || owner != pid) continue;
    AXUIElementSetMessagingTimeout(item, 0.1);
    NSString *role = viewerAXValue(item, kAXRoleAttribute);
    if (!role || [role isEqual:@"AXTextField"] || [role isEqual:@"AXTextArea"] ||
        [viewerAXValue(item, kAXSubroleAttribute) isEqual:@"AXSecureTextField"]) continue;
    CGRect bounds = viewerAXFrame(item);
    if (!CGRectIsNull(bounds) && !CGRectIsEmpty(bounds) && !CGRectIntersectsRect(box, bounds)) continue;
    if ([allowed containsObject:role] && !CGRectIsEmpty(bounds) && CGRectContainsRect(box, bounds)) {
      NSString *name = viewerAXValue(item, kAXTitleAttribute);
      if (![name isKindOfClass:NSString.class] || !name.length)
        name = viewerAXValue(item, kAXDescriptionAttribute);
      if ([name isKindOfClass:NSString.class] && name.length && name.length <= 160)
        [labels addObject:[NSString stringWithFormat:@"%@ · %@", [role substringFromIndex:2], name]];
    }
    if (pending.count < 384)
      [pending addObjectsFromArray:viewerAXChildren(item, kAXChildrenAttribute, 384 - pending.count)];
  }
  return [labels componentsJoinedByString:@"\n"];
}
