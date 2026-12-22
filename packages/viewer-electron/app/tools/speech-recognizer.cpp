// Fixed local inference boundary: verified model, language, bounded raw PCM on stdin.
//
//   viewer-speech-recognizer <engine> <model> <language>
//       One recording: all of stdin is the audio, and one line of JSON answers it.
//   viewer-speech-recognizer <engine> <model> <language> session
//       Many utterances with the model loaded once. Each arrives as a 4-byte little-endian
//       length and that many bytes of audio, and is answered with one line of JSON. A length
//       of zero, or the end of stdin between utterances, ends the session.
//   viewer-speech-recognizer <engine> <model> <language> timed
//       A session whose answers also carry each phrase with its times, for subtitles.
//
// Audio is mono signed little-endian 16-bit PCM at 16 kHz.
#include "whisper.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <dlfcn.h>
#include <string>
#include <vector>

template <typename T> static T symbol(void *library, const char *name) {
    auto address = dlsym(library, name);
    if (!address) { std::fputs("Speech engine API mismatch.\n", stderr); std::exit(3); }
    return reinterpret_cast<T>(address);
}
static std::string json(const std::string &value) {
    std::string out = "\"";
    for (unsigned char c : value) {
        if (c == '"' || c == '\\') { out += '\\'; out += static_cast<char>(c); }
        else if (c < 32) { char text[7]; std::snprintf(text, sizeof(text), "\\u%04x", c); out += text; }
        else out += static_cast<char>(c);
    }
    return out + '"';
}
// The longest recording one run reads, and the longest utterance a session takes: two minutes
// and thirty seconds of audio.
static constexpr size_t recordingBytes = 16000 * 60 * 2;
static constexpr size_t utteranceBytes = 16000 * 30 * 2;
// A tenth of a second: less is no speech.
static constexpr size_t leastBytes = 3200;
static constexpr size_t textBytes = 48000;

struct Engine {
    decltype(&whisper_full_default_params) full_default_params;
    decltype(&whisper_full) full;
    decltype(&whisper_full_n_segments) full_n_segments;
    decltype(&whisper_full_get_segment_text) full_get_segment_text;
    decltype(&whisper_full_get_segment_t0) full_get_segment_t0;
    decltype(&whisper_full_get_segment_t1) full_get_segment_t1;
    decltype(&whisper_full_lang_id) full_lang_id;
    decltype(&whisper_lang_str) lang_str;
};

// Recognizes one stretch of audio and prints its line. Answers with the exit code of a failure,
// or zero.
static int recognize(
    const Engine &engine,
    whisper_context *context,
    const char *language,
    const std::vector<unsigned char> &bytes,
    bool timed = false
) {
    std::vector<float> samples(bytes.size() / 2);
    for (size_t i = 0; i < samples.size(); i++) {
        const auto low = static_cast<uint16_t>(bytes[2 * i]);
        const auto high = static_cast<uint16_t>(bytes[2 * i + 1]);
        samples[i] = static_cast<int16_t>(low | high << 8) / 32768.0f;
    }
    auto params = engine.full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = 4;
    params.language = language;
    params.translate = false;
    // each run stands alone: an utterance is not read in the light of the one before it
    params.no_context = true;
    params.print_realtime = false;
    params.print_progress = false;
    params.print_timestamps = false;
    params.print_special = false;
    if (engine.full(context, params, samples.data(), static_cast<int>(samples.size()))) return 5;
    std::string text;
    std::string phrases;
    for (int i = 0, count = engine.full_n_segments(context); i < count; i++) {
        const char *segment = engine.full_get_segment_text(context, i);
        if (segment) text += segment;
        if (text.size() > textBytes) return 6;
        if (!timed || !segment) continue;
        // the engine counts hundredths of a second
        const long long start = static_cast<long long>(engine.full_get_segment_t0(context, i)) * 10;
        const long long end = static_cast<long long>(engine.full_get_segment_t1(context, i)) * 10;
        if (!phrases.empty()) phrases += ',';
        phrases += "{\"start\":" + std::to_string(std::max(0LL, start)) +
            ",\"end\":" + std::to_string(std::max(0LL, end)) + ",\"text\":" + json(segment) + '}';
    }
    const char *spoken = engine.lang_str(engine.full_lang_id(context));
    std::printf(
        "{\"text\":%s,\"language\":%s%s}\n",
        json(text).c_str(),
        json(spoken ? spoken : "unknown").c_str(),
        timed ? (",\"phrases\":[" + phrases + ']').c_str() : ""
    );
    std::fflush(stdout);
    return 0;
}

// Reads exactly `count` bytes. False at the end of stdin or on a read error.
static bool readAll(unsigned char *into, size_t count) {
    return std::fread(into, 1, count, stdin) == count;
}

// One recording: everything on stdin.
static int recording(const Engine &engine, whisper_context *context, const char *language) {
    std::vector<unsigned char> bytes;
    unsigned char block[8192];
    while (size_t count = std::fread(block, 1, sizeof(block), stdin)) {
        if (bytes.size() + count > recordingBytes) return 2;
        bytes.insert(bytes.end(), block, block + count);
    }
    if (std::ferror(stdin) || bytes.size() < leastBytes || bytes.size() % 2) return 2;
    return recognize(engine, context, language, bytes);
}

// A session: utterances one after another until a length of zero or the end of stdin.
static int session(
    const Engine &engine,
    whisper_context *context,
    const char *language,
    bool timed
) {
    // the model is loaded: the first utterance will not wait for it
    std::fputs("{\"ready\":true}\n", stdout);
    std::fflush(stdout);
    std::vector<unsigned char> bytes;
    for (;;) {
        unsigned char header[4];
        const size_t got = std::fread(header, 1, sizeof(header), stdin);
        if (got == 0 && std::feof(stdin)) return 0;
        if (got != sizeof(header)) return 2;
        const size_t length = static_cast<size_t>(header[0]) | static_cast<size_t>(header[1]) << 8 |
            static_cast<size_t>(header[2]) << 16 | static_cast<size_t>(header[3]) << 24;
        if (length == 0) return 0;
        if (length < leastBytes || length > utteranceBytes || length % 2) return 2;
        bytes.resize(length);
        if (!readAll(bytes.data(), length)) return 2;
        if (const int failure = recognize(engine, context, language, bytes, timed)) return failure;
    }
}

int main(int argc, char **argv) {
    const std::string mode = argc == 5 ? argv[4] : "";
    const bool timed = mode == "timed";
    const bool live = timed || mode == "session";
    if (argc != 4 && !live) return 2;
    void *library = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!library) { std::fputs("Speech engine could not load.\n", stderr); return 3; }
#define API(name) auto name##_fn = symbol<decltype(&name)>(library, #name)
    API(whisper_context_default_params); API(whisper_init_from_file_with_params);
    API(whisper_full_default_params); API(whisper_full); API(whisper_full_n_segments);
    API(whisper_full_get_segment_text); API(whisper_full_get_segment_t0);
    API(whisper_full_get_segment_t1); API(whisper_full_lang_id); API(whisper_lang_str);
    API(whisper_lang_id); API(whisper_free);
    if (std::string(argv[3]) != "auto" && whisper_lang_id_fn(argv[3]) < 0) return 2;
    const Engine engine = {
        whisper_full_default_params_fn,
        whisper_full_fn,
        whisper_full_n_segments_fn,
        whisper_full_get_segment_text_fn,
        whisper_full_get_segment_t0_fn,
        whisper_full_get_segment_t1_fn,
        whisper_full_lang_id_fn,
        whisper_lang_str_fn,
    };
    auto context_params = whisper_context_default_params_fn();
    // CPU/Accelerate avoids shader compilation and keeps per-utterance ownership predictable.
    context_params.use_gpu = false;
    auto *context = whisper_init_from_file_with_params_fn(argv[2], context_params);
    if (!context) return 4;
    const int status = live
        ? session(engine, context, argv[3], timed)
        : recording(engine, context, argv[3]);
    whisper_free_fn(context);
    dlclose(library);
    return status;
}
