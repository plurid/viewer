// Lettering for the values and texts Viewer puts into a copy of a PDF. Core Text finds a font for
// every script and Quartz embeds the letters used, so "ș" and "日本" show in any reader. The result
// is a PDF of its own, one page for each item, which pdf-fill.ts copies its drawings from.
#import <CoreText/CoreText.h>

struct LettersWork {
  napi_async_work work; napi_deferred deferred;
  NSData *json = nil;
  NSData *result = nil;
  NSString *error = nil;
};
static CTFontRef lettersFont(double size) { return CTFontCreateWithName(CFSTR("Helvetica"), size, nullptr); }
static NSAttributedString *lettersString(NSString *text, double size, NSArray *color, int align, bool wrap) {
  CTFontRef font = lettersFont(size);
  const double leading = size * 1.2;
  CTTextAlignment alignment = align == 1 ? kCTTextAlignmentCenter : align == 2 ? kCTTextAlignmentRight : kCTTextAlignmentLeft;
  CTLineBreakMode mode = wrap ? kCTLineBreakByWordWrapping : kCTLineBreakByClipping;
  CTParagraphStyleSetting settings[] = {
    {kCTParagraphStyleSpecifierAlignment, sizeof(alignment), &alignment},
    {kCTParagraphStyleSpecifierLineBreakMode, sizeof(mode), &mode},
    {kCTParagraphStyleSpecifierMinimumLineHeight, sizeof(leading), &leading},
    {kCTParagraphStyleSpecifierMaximumLineHeight, sizeof(leading), &leading},
  };
  CTParagraphStyleRef style = CTParagraphStyleCreate(settings, 4);
  CGColorRef ink = CGColorCreateGenericRGB([color[0] doubleValue], [color[1] doubleValue], [color[2] doubleValue], 1);
  NSAttributedString *value = [[NSAttributedString alloc] initWithString:text attributes:@{
    (id)kCTFontAttributeName: (__bridge id)font, (id)kCTParagraphStyleAttributeName: (__bridge id)style,
    (id)kCTForegroundColorAttributeName: (__bridge id)ink}];
  CGColorRelease(ink); CFRelease(style); CFRelease(font);
  return value;
}
// One line at its baseline: where a browser puts the same line in a box 1.2 times its size high.
static void lettersLine(CGContextRef page, NSAttributedString *text, double x, double top, double size) {
  CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)text);
  CTFontRef font = lettersFont(size);
  const double ascent = CTFontGetAscent(font), descent = CTFontGetDescent(font);
  CFRelease(font);
  CGContextSetTextPosition(page, x, top - (size * 1.2 - ascent - descent) / 2 - ascent);
  CTLineDraw(line, page); CFRelease(line);
}
static double lettersWidth(NSAttributedString *text) {
  CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)text);
  const double width = CTLineGetTypographicBounds(line, nullptr, nullptr, nullptr); CFRelease(line);
  return width;
}
static CGSize lettersFit(NSAttributedString *text, double width) {
  CTFramesetterRef setter = CTFramesetterCreateWithAttributedString((__bridge CFAttributedStringRef)text);
  CGSize size = CTFramesetterSuggestFrameSizeWithConstraints(setter, CFRangeMake(0, 0), nullptr, CGSizeMake(width, CGFLOAT_MAX), nullptr);
  CFRelease(setter); return size;
}
static void lettersPage(CGContextRef pdf, NSDictionary *item) {
  NSString *text = item[@"text"]; NSArray *color = item[@"color"];
  double size = [item[@"size"] doubleValue], width = [item[@"width"] doubleValue], height = [item[@"height"] doubleValue];
  const int align = [item[@"align"] intValue], comb = [item[@"comb"] intValue];
  const bool wrap = [item[@"wrap"] boolValue], free = width <= 0;
  const double inset = free ? 0 : 2;
  NSArray<NSString *> *lines = [text componentsSeparatedByString:@"\n"];
  auto measured = [&](double at) {
    double widest = 0;
    for (NSString *line in lines) widest = std::max(widest, lettersWidth(lettersString(line, at, color, 0, false)));
    return widest;
  };
  if (free) {
    // a text on the page: its box is as large as it is
    width = std::max(1.0, ceil(measured(size) * 100) / 100); height = size * 1.2 * lines.count;
  } else if (size <= 0) {
    // "auto" in the form: as large as the field takes, as other readers do
    if (wrap) for (size = 12; size > 4 && lettersFit(lettersString(text, size, color, align, true), width - 2 * inset).height > height - 2 * inset; size -= 0.5);
    else {
      size = std::min(std::max(4.0, (height - 2 * inset) / 1.2), 24.0);
      const double needed = comb ? 0 : measured(size);
      if (needed > width - 2 * inset) size = std::max(4.0, size * (width - 2 * inset) / needed);
    }
  }
  CGRect box = CGRectMake(0, 0, width, height);
  CGPDFContextBeginPage(pdf, (__bridge CFDictionaryRef)@{(id)kCGPDFContextMediaBox: [NSData dataWithBytes:&box length:sizeof(box)]});
  CGContextSetTextMatrix(pdf, CGAffineTransformIdentity);
  if (!free) CGContextClipToRect(pdf, box);
  if (wrap) {
    CTFramesetterRef setter = CTFramesetterCreateWithAttributedString((__bridge CFAttributedStringRef)lettersString(text, size, color, align, true));
    CGPathRef area = CGPathCreateWithRect(CGRectInset(box, inset, inset), nullptr);
    CTFrameRef frame = CTFramesetterCreateFrame(setter, CFRangeMake(0, 0), area, nullptr);
    CTFrameDraw(frame, pdf); CFRelease(frame); CGPathRelease(area); CFRelease(setter);
  } else if (comb > 0) {
    // a character in each of the field's boxes
    __block int index = 0;
    const double cell = width / comb, top = (height + size * 1.2) / 2;
    [text enumerateSubstringsInRange:NSMakeRange(0, text.length) options:NSStringEnumerationByComposedCharacterSequences
      usingBlock:^(NSString *part, NSRange, NSRange, BOOL *stop) {
        if (index >= comb) { *stop = YES; return; }
        NSAttributedString *character = lettersString(part, size, color, 0, false);
        lettersLine(pdf, character, cell * index + (cell - lettersWidth(character)) / 2, top, size); index++;
      }];
  } else {
    const double leading = size * 1.2;
    double top = free ? height : (height + leading * lines.count) / 2;
    for (NSString *line in lines) {
      NSAttributedString *value = lettersString(line, size, color, 0, false);
      const double room = width - 2 * inset - lettersWidth(value);
      lettersLine(pdf, value, inset + (align == 1 ? room / 2 : align == 2 ? room : 0), top, size);
      top -= leading;
    }
  }
  CGPDFContextEndPage(pdf);
}
static void lettersExecute(napi_env, void *data) {
  LettersWork *task = static_cast<LettersWork *>(data);
  @autoreleasepool { @try {
    NSArray *items = [NSJSONSerialization JSONObjectWithData:task->json options:0 error:nil];
    if (![items isKindOfClass:NSArray.class] || !items.count) { task->error = @"There is no text to draw."; return; }
    NSMutableData *bytes = [NSMutableData data];
    CGDataConsumerRef consumer = CGDataConsumerCreateWithCFData((__bridge CFMutableDataRef)bytes);
    CGContextRef pdf = CGPDFContextCreate(consumer, nullptr, nullptr);
    CGDataConsumerRelease(consumer);
    if (!pdf) { task->error = @"macOS could not draw the text."; return; }
    for (NSDictionary *item in items) @autoreleasepool { lettersPage(pdf, item); }
    CGPDFContextClose(pdf); CGContextRelease(pdf);
    task->result = bytes;
  } @catch (NSException *) { task->error = @"macOS could not draw the text."; } }
}
static void lettersComplete(napi_env env, napi_status status, void *data) {
  LettersWork *task = static_cast<LettersWork *>(data);
  if (status != napi_ok || task->error || !task->result) {
    napi_value error; napi_create_error(env, nullptr, text(env, task->error ?: @"macOS could not draw the text."), &error);
    napi_reject_deferred(env, task->deferred, error);
  } else {
    napi_value result; void *copy;
    napi_create_buffer_copy(env, task->result.length, task->result.bytes, &copy, &result);
    napi_resolve_deferred(env, task->deferred, result);
  }
  napi_delete_async_work(env, task->work); delete task;
}
static napi_value pdfLetters(napi_env env, napi_callback_info info) {
  size_t count = 1; napi_value args[1]; napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  void *bytes = nullptr; size_t length = 0; bool buffer = false;
  if (count != 1 || napi_is_buffer(env, args[0], &buffer) != napi_ok || !buffer ||
      napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || !length || length > 16 * 1024 * 1024) return invalid(env);
  LettersWork *task = new LettersWork{}; task->json = [NSData dataWithBytes:bytes length:length];
  napi_value promise;
  if (napi_create_promise(env, &task->deferred, &promise) != napi_ok ||
      napi_create_async_work(env, nullptr, text(env, @"Viewer PDF letters"), lettersExecute, lettersComplete, task, &task->work) != napi_ok) {
    delete task; napi_throw_error(env, nullptr, "Could not start drawing the text."); return nullptr;
  }
  if (napi_queue_async_work(env, task->work) != napi_ok) {
    napi_delete_async_work(env, task->work); delete task;
    napi_throw_error(env, nullptr, "Could not start drawing the text."); return nullptr;
  }
  return promise;
}
static void registerPDFLetters(napi_env env, napi_value exports) {
  napi_property_descriptor method = {"pdfLetters", nullptr, pdfLetters, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method);
}
