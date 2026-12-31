// A terminal's own text layer, never a screenshot. Keep all buffers in
// memory for this request. Vision may make transcription mistakes.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Vision/Vision.h>

size_t tabnip_terminal_text(const uint8_t *bits, size_t width, size_t height,
                            uint8_t *out, size_t capacity) {
    @autoreleasepool {
        @try {
            if (!bits || !out || !width || !height || width > 2048 ||
                height > 2048 || width * height > 1310720 || !capacity) return 0;
            // Ordinary invocations of the CLI never need the recognition
            // framework. Load it only in the host, for a canvas request.
            NSBundle *vision = [NSBundle bundleWithPath:@"/System/Library/Frameworks/Vision.framework"];
            if (![vision load]) return 0;
            Class handlerClass = NSClassFromString(@"VNImageRequestHandler");
            Class requestClass = NSClassFromString(@"VNRecognizeTextRequest");
            if (!handlerClass || !requestClass) return 0;
            size_t scale = width < 1200 && height < 900 ? 2 : 1;
            size_t w = width * scale, h = height * scale;
            NSMutableData *bitmap = [NSMutableData dataWithLength:w * h];
            uint8_t *dst = bitmap.mutableBytes;
            for (size_t y = 0; y < h; y++) {
                for (size_t x = 0; x < w; x++) {
                    size_t i = (y / scale) * width + x / scale;
                    dst[y * w + x] = (bits[i >> 3] & (1u << (i & 7))) ? 0 : 255;
                }
            }
            CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)bitmap);
            if (!provider) return 0;
            CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
            if (!gray) {
                CGDataProviderRelease(provider);
                return 0;
            }
            CGImageRef image = CGImageCreate(w, h, 8, 8, w, gray, (CGBitmapInfo)kCGImageAlphaNone,
                                               provider, NULL, false, kCGRenderingIntentDefault);
            CGColorSpaceRelease(gray);
            CGDataProviderRelease(provider);
            if (!image) return 0;
            VNImageRequestHandler *handler = [[handlerClass alloc] initWithCGImage:image options:@{}];
            CGImageRelease(image);
            VNRecognizeTextRequest *recognize = [requestClass new];
            // The accurate multilingual model can take longer to initialize
            // than a native request. Never stall interactive tasks on it.
            recognize.recognitionLevel = VNRequestTextRecognitionLevelFast;
            recognize.usesLanguageCorrection = NO;
            recognize.recognitionLanguages = @[@"en-US"];
            if (![handler performRequests:@[recognize] error:NULL]) return 0;
            NSMutableArray<NSString *> *lines = [NSMutableArray array];
            for (VNRecognizedTextObservation *row in recognize.results) {
                NSString *text = [row topCandidates:1].firstObject.string;
                if (text.length) [lines addObject:text];
            }
            NSData *utf8 = [[lines componentsJoinedByString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding];
            if (!utf8.length || utf8.length > capacity) return 0;
            memcpy(out, utf8.bytes, utf8.length);
            return utf8.length;
        } @catch (NSException *error) {
            return 0;
        }
    }
}
