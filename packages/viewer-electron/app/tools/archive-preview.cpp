// Read one already-open descriptor using the macOS SDK's libarchive. No entry is written to disk.
// The SDK exports the library without the headers. These declarations use its public read ABI.
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <clocale>
#include <sys/resource.h>
#include <mach/mach.h>
#include <thread>
#include <sys/stat.h>
#include <unistd.h>

struct archive;
struct archive_entry;
extern "C" {
archive *archive_read_new();
int archive_read_free(archive *);
int archive_read_support_format_7zip(archive *);
int archive_read_support_format_rar(archive *);
int archive_read_support_format_rar5(archive *);
int archive_read_support_format_cpio(archive *);
int archive_read_support_format_ar(archive *);
int archive_read_support_format_xar(archive *);
int archive_read_support_format_iso9660(archive *);
int archive_read_support_format_cab(archive *);
int archive_read_support_format_raw(archive *);
int archive_read_support_filter_bzip2(archive *);
int archive_read_support_filter_xz(archive *);
int archive_filter_count(archive *);
int archive_read_open_fd(archive *, int, size_t);
int archive_read_next_header(archive *, archive_entry **);
ssize_t archive_read_data(archive *, void *, size_t);
mode_t archive_entry_filetype(archive_entry *);
const char *archive_entry_pathname_utf8(archive_entry *);
const char *archive_entry_hardlink(archive_entry *);
const char *archive_entry_symlink(archive_entry *);
int archive_entry_is_encrypted(archive_entry *);
int archive_entry_size_is_set(archive_entry *);
int64_t archive_entry_size(archive_entry *);
}

constexpr int64_t entryLimit = 32'000'000;
constexpr int indexLimit = 20'000;
constexpr int archiveEOF = 1;

static bool copyData(archive *reader, size_t max, bool exact) {
    char buffer[65536];
    size_t total = 0;
    for (;;) {
        auto n = archive_read_data(reader, buffer, sizeof(buffer));
        if (n < 0) return false;
        if (!n) return !exact || total == max;
        total += n;
        if (total > max || fwrite(buffer, 1, n, stdout) != static_cast<size_t>(n)) return false;
    }
}

static bool expand(archive *reader, const char *kind, size_t limit) {
    // Decline filters which would require external tools.
    int status = !strcmp(kind, "xz") ? archive_read_support_filter_xz(reader)
                                     : archive_read_support_filter_bzip2(reader);
    if (status != 0 || archive_read_support_format_raw(reader) != 0 ||
        archive_read_open_fd(reader, 3, 65536) != 0 || archive_filter_count(reader) != 2)
        return false;
    archive_entry *entry = nullptr;
    return archive_read_next_header(reader, &entry) == 0 &&
           copyData(reader, limit, false) && archive_read_next_header(reader, &entry) == archiveEOF;
}

static bool browse(archive *reader, int wanted) {
    archive_read_support_format_7zip(reader);
    archive_read_support_format_rar(reader);
    archive_read_support_format_rar5(reader);
    archive_read_support_format_cpio(reader);
    archive_read_support_format_ar(reader);
    archive_read_support_format_xar(reader);
    archive_read_support_format_iso9660(reader);
    archive_read_support_format_cab(reader);
    if (archive_read_open_fd(reader, 3, 65536) != 0) return false;
    for (int i = 0; i <= indexLimit; ++i) {
        archive_entry *entry = nullptr;
        auto code = archive_read_next_header(reader, &entry);
        if (code == archiveEOF) return wanted < 0 && putchar(0) != EOF;
        if (code != 0) return false;
        if (i == indexLimit) return wanted < 0 && putchar(1) != EOF;
        if (wanted >= 0 && i != wanted) continue;
        auto type = archive_entry_filetype(entry);
        bool encrypted = archive_entry_is_encrypted(entry);
        bool regular = type == S_IFREG && !archive_entry_hardlink(entry) &&
                       !archive_entry_symlink(entry) && !encrypted;
        int64_t size = archive_entry_size_is_set(entry) ? archive_entry_size(entry) : -1;
        bool readable = regular && size >= 0 && size <= entryLimit;
        if (i == wanted) return readable && copyData(reader, size, true);

        // A tag (2 = file, 3 = folder, 4 = unavailable, 5 = encrypted), little-endian size and
        // name length, followed by exactly that many UTF-8 bytes. Keep ordinals even for unnamed
        // entries.
        const char *name = archive_entry_pathname_utf8(entry);
        size_t length = name ? strnlen(name, 4097) : 0;
        if (length > 4096) length = 0;
        const uint16_t count = length;
        if (putchar(readable ? 2 : type == S_IFDIR ? 3 : encrypted ? 5 : 4) == EOF ||
            fwrite(&size, sizeof(size), 1, stdout) != 1 ||
            fwrite(&count, sizeof(count), 1, stdout) != 1 ||
            (count && fwrite(name, 1, count, stdout) != count)) return false;
    }
    return false;
}

// macOS rejects RLIMIT_DATA. Stop the disposable reader if codec buffers grow too large.
static void watchMemory() {
    for (;;) {
        mach_task_basic_info_data_t info;
        mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
        if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO,
                      reinterpret_cast<task_info_t>(&info), &count) != KERN_SUCCESS ||
            info.resident_size > (384UL << 20))
            _exit(1);
        usleep(10000);
    }
}

int main(int argc, char **argv) {
    if (argc != 3) return 1;
    struct stat input;
    if (fstat(3, &input) != 0 || !S_ISREG(input.st_mode)) return 1;
    const rlimit cpu = {12, 12};
    if (setrlimit(RLIMIT_CPU, &cpu)) return 1;
    std::thread(watchMemory).detach();
    setlocale(LC_CTYPE, "en_US.UTF-8");
    auto reader = archive_read_new();
    if (!reader) return 1;
    bool ok = false;
    char *end = nullptr;
    long limit = strtol(argv[2], &end, 10);
    if (end != argv[2] && !*end) {
        if (!strcmp(argv[1], "browse") && limit >= -1 && limit < static_cast<long>(indexLimit))
            ok = browse(reader, limit);
        if ((!strcmp(argv[1], "xz") || !strcmp(argv[1], "bz2")) && limit > 0 && limit <= 134217728)
            ok = expand(reader, argv[1], limit);
    }
    return archive_read_free(reader) == 0 && ok && !fflush(stdout) ? 0 : 1;
}
