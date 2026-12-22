// What one folder's own items take on disk, for the Sizes view. One bulk read answers for the whole
// folder. It only reads directory entries: it opens no file, follows no link, enters no mounted disk
// and never opens a folder whose contents iCloud still holds, so nothing is downloaded.
#include <sys/attr.h>
#include <sys/vnode.h>
#include <string>
#include <vector>

struct UsageFolder { std::string name; int state; }; // 0 to read, 1 not downloaded, 2 another disk
struct UsageItem { std::string name; double bytes; };
struct UsageWork {
  napi_async_work work; napi_deferred deferred;
  std::string folder;
  bool detailed = false;
  int error = 0;
  int32_t device = 0;
  double bytes = 0, files = 0, unread = 0, absent = 0;
  std::vector<UsageFolder> folders;
  std::vector<std::pair<uint64_t, double>> links;
  std::vector<UsageItem> items;
};
template <typename T> static bool usageRead(const char *&at, const char *end, T &value) {
  if ((size_t)(end - at) < sizeof(T)) return false;
  memcpy(&value, at, sizeof(T)); at += sizeof(T); return true;
}
static void usageExecute(napi_env, void *data) {
  UsageWork *task = static_cast<UsageWork *>(data);
  int descriptor = open(task->folder.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NONBLOCK);
  if (descriptor < 0) { task->error = errno; return; }
  struct stat info{};
  if (fstat(descriptor, &info) != 0) { task->error = errno; close(descriptor); return; }
  task->device = info.st_dev;
  struct attrlist wanted{};
  wanted.bitmapcount = ATTR_BIT_MAP_COUNT;
  wanted.commonattr = ATTR_CMN_RETURNED_ATTRS | ATTR_CMN_NAME | ATTR_CMN_ERROR | ATTR_CMN_OBJTYPE | ATTR_CMN_FLAGS | ATTR_CMN_FILEID;
  wanted.dirattr = ATTR_DIR_MOUNTSTATUS;
  wanted.fileattr = ATTR_FILE_LINKCOUNT | ATTR_FILE_ALLOCSIZE;
  // one for each thread: a disk has hundreds of thousands of folders
  thread_local std::vector<uint64_t> storage(128 * 1024 / sizeof(uint64_t));
  char *buffer = reinterpret_cast<char *>(storage.data());
  const size_t capacity = storage.size() * sizeof(uint64_t);
  for (;;) {
    int count = getattrlistbulk(descriptor, &wanted, buffer, capacity, 0);
    if (count < 0) { task->error = errno; break; }
    if (!count) break;
    const char *record = buffer, *limit = buffer + capacity;
    for (int index = 0; index < count; ++index) {
      const char *at = record;
      uint32_t length = 0;
      attribute_set_t returned{};
      if (!usageRead(at, limit, length) || length < sizeof(length) + sizeof(returned) || length > (size_t)(limit - record)) { task->error = EIO; break; }
      const char *end = record + length;
      usageRead(at, end, returned);
      // each value is there only when the volume returned it, in this order
      uint32_t failed = 0;
      if (returned.commonattr & ATTR_CMN_ERROR) usageRead(at, end, failed);
      std::string name;
      if (returned.commonattr & ATTR_CMN_NAME) {
        const char *base = at;
        attrreference_t reference{};
        if (usageRead(at, end, reference) && reference.attr_length > 1) {
          int64_t start = (base - record) + (int64_t)reference.attr_dataoffset;
          if (start > 0 && (uint64_t)start + reference.attr_length <= length)
            name.assign(record + start, strnlen(record + start, reference.attr_length));
        }
      }
      fsobj_type_t type = VNON;
      uint32_t flags = 0, mount = 0, linkCount = 1;
      uint64_t inode = 0;
      off_t allocated = 0;
      if (returned.commonattr & ATTR_CMN_OBJTYPE) usageRead(at, end, type);
      if (returned.commonattr & ATTR_CMN_FLAGS) usageRead(at, end, flags);
      if (returned.commonattr & ATTR_CMN_FILEID) usageRead(at, end, inode);
      if (returned.dirattr & ATTR_DIR_MOUNTSTATUS) usageRead(at, end, mount);
      if (returned.fileattr & ATTR_FILE_LINKCOUNT) usageRead(at, end, linkCount);
      if (returned.fileattr & ATTR_FILE_ALLOCSIZE) usageRead(at, end, allocated);
      record = end;
      if (failed || name.empty() || type == VNON) { task->unread++; continue; }
      const bool absent = (flags & SF_DATALESS) != 0;
      if (type == VDIR) {
        // a trigger is a disk that mounts when it is opened
        const int state = (mount & (DIR_MNTSTATUS_MNTPOINT | DIR_MNTSTATUS_TRIGGER)) ? 2 : absent ? 1 : 0;
        task->folders.push_back({name, state});
        continue;
      }
      if (absent) task->absent++;
      task->files++;
      if (linkCount > 1) task->links.push_back({inode, (double)allocated});
      else task->bytes += (double)allocated;
      if (task->detailed) task->items.push_back({name, (double)allocated});
    }
    if (task->error) break;
  }
  close(descriptor);
}
static napi_value usageNumber(napi_env env, double value) { napi_value result; napi_create_double(env, value, &result); return result; }
static napi_value usageName(napi_env env, const std::string &value) { napi_value result; napi_create_string_utf8(env, value.data(), value.size(), &result); return result; }
static void usageSet(napi_env env, napi_value target, const char *name, napi_value value) { napi_set_named_property(env, target, name, value); }
static napi_value usagePair(napi_env env, napi_value first, napi_value second) {
  napi_value pair; napi_create_array_with_length(env, 2, &pair);
  napi_set_element(env, pair, 0, first); napi_set_element(env, pair, 1, second); return pair;
}
static void usageComplete(napi_env env, napi_status status, void *data) {
  UsageWork *task = static_cast<UsageWork *>(data);
  if (status != napi_ok || task->error) {
    napi_value message, code, error;
    const char *reason = task->error == EACCES ? "EACCES" : task->error == EPERM ? "EPERM" : task->error == ENOENT ? "ENOENT" : task->error == ENOTDIR ? "ENOTDIR" : task->error == ENOTSUP ? "ENOTSUP" : task->error == EINVAL ? "EINVAL" : "EIO";
    napi_create_string_utf8(env, "Could not read the folder.", NAPI_AUTO_LENGTH, &message);
    napi_create_string_utf8(env, reason, NAPI_AUTO_LENGTH, &code);
    napi_create_error(env, code, message, &error);
    napi_reject_deferred(env, task->deferred, error);
  } else {
    napi_value result, folders, links, items; napi_create_object(env, &result);
    usageSet(env, result, "device", usageName(env, std::to_string(task->device)));
    usageSet(env, result, "bytes", usageNumber(env, task->bytes));
    usageSet(env, result, "files", usageNumber(env, task->files));
    usageSet(env, result, "unread", usageNumber(env, task->unread));
    usageSet(env, result, "notDownloaded", usageNumber(env, task->absent));
    napi_create_array_with_length(env, task->folders.size(), &folders);
    for (size_t index = 0; index < task->folders.size(); ++index)
      napi_set_element(env, folders, index, usagePair(env, usageName(env, task->folders[index].name), usageNumber(env, task->folders[index].state)));
    usageSet(env, result, "folders", folders);
    napi_create_array_with_length(env, task->links.size(), &links);
    for (size_t index = 0; index < task->links.size(); ++index)
      napi_set_element(env, links, index, usagePair(env, usageName(env, std::to_string(task->links[index].first)), usageNumber(env, task->links[index].second)));
    usageSet(env, result, "links", links);
    napi_create_array_with_length(env, task->items.size(), &items);
    for (size_t index = 0; index < task->items.size(); ++index)
      napi_set_element(env, items, index, usagePair(env, usageName(env, task->items[index].name), usageNumber(env, task->items[index].bytes)));
    usageSet(env, result, "items", items);
    napi_resolve_deferred(env, task->deferred, result);
  }
  napi_delete_async_work(env, task->work); delete task;
}
static napi_value folderUsage(napi_env env, napi_callback_info info) {
  size_t count = 2; napi_value args[2]; napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  size_t length = 0;
  if (count < 1 || napi_get_value_string_utf8(env, args[0], nullptr, 0, &length) != napi_ok || !length || length > 64 * 1024) {
    napi_throw_type_error(env, nullptr, "Give a folder."); return nullptr;
  }
  UsageWork *task = new UsageWork{};
  task->folder.resize(length + 1);
  napi_get_value_string_utf8(env, args[0], &task->folder[0], length + 1, &length);
  task->folder.resize(length);
  if (count > 1) napi_get_value_bool(env, args[1], &task->detailed);
  napi_value promise, name;
  if (task->folder[0] != '/' || task->folder.find('\0') != std::string::npos) {
    delete task; napi_throw_type_error(env, nullptr, "Give a folder."); return nullptr;
  }
  napi_create_string_utf8(env, "Viewer folder usage", NAPI_AUTO_LENGTH, &name);
  if (napi_create_promise(env, &task->deferred, &promise) != napi_ok ||
      napi_create_async_work(env, nullptr, name, usageExecute, usageComplete, task, &task->work) != napi_ok) {
    delete task; napi_throw_error(env, nullptr, "Could not start reading the folder."); return nullptr;
  }
  if (napi_queue_async_work(env, task->work) != napi_ok) {
    napi_delete_async_work(env, task->work); delete task;
    napi_throw_error(env, nullptr, "Could not start reading the folder."); return nullptr;
  }
  return promise;
}
static void registerFolderUsage(napi_env env, napi_value exports) {
  napi_property_descriptor method = {"folderUsage", nullptr, folderUsage, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method);
}
