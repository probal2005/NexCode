#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

static int open_scoped(int root, const char *name, unsigned long flags) {
    struct open_how how = {
        .flags = flags | O_CLOEXEC | ((flags & O_PATH) ? 0 : O_NONBLOCK),
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV
    };
    return syscall(SYS_openat2, root, name, &how, sizeof(how));
}

#include "edit.h"

static int excluded_dir(const char *name) {
    return name[0] == '.' || !strcmp(name, "node_modules") ||
           !strcmp(name, "vendor") || !strcmp(name, "dist") ||
           !strcmp(name, "build") || !strcmp(name, "secrets") ||
           !strcmp(name, "credentials");
}

static void inventory(int root, int fd, const char *prefix, unsigned depth, unsigned *remaining) {
    DIR *dir = fdopendir(fd);
    if (!dir) { close(fd); return; }
    struct dirent *entry;
    while (*remaining && (entry = readdir(dir))) {
        if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, "..")) continue;
        --*remaining;
        char path[4096];
        int count = snprintf(path, sizeof(path), "%s%s%s", prefix, *prefix ? "/" : "", entry->d_name);
        if (count < 0 || (size_t)count >= sizeof(path)) continue;
        int child = open_scoped(root, path, O_PATH);
        if (child < 0) continue;
        struct stat info;
        if (!fstat(child, &info)) {
            if (S_ISREG(info.st_mode) && info.st_nlink == 1) {
                fwrite(path, 1, (size_t)count + 1, stdout);
            } else if (depth < 12 && S_ISDIR(info.st_mode) && !excluded_dir(entry->d_name)) {
                int nested = open_scoped(root, path, O_RDONLY | O_DIRECTORY);
                if (nested >= 0) inventory(root, nested, path, depth + 1, remaining);
            }
        }
        close(child);
    }
    closedir(dir);
}

int main(int argc, char **argv) {
    int root = 3;
    if (argc > 1 && !strncmp(argv[1], "edit-", 5)) return edit_command(root, argc, argv);
    if (argc == 2 && !strcmp(argv[1], "list")) {
        int fd = open_scoped(root, ".", O_RDONLY | O_DIRECTORY);
        if (fd < 0) return 2;
        unsigned remaining = 4000;
        inventory(root, fd, "", 0, &remaining);
        return ferror(stdout) ? 2 : 0;
    }
    if (argc == 2 && !strcmp(argv[1], "git-root")) {
        int fd = open_scoped(root, ".git", O_PATH | O_DIRECTORY);
        if (fd < 0) return 2;
        close(fd);
        return 0;
    }
    if (argc != 3 || strcmp(argv[1], "read")) return 2;
    int fd = open_scoped(root, argv[2], O_PATH);
    if (fd < 0) return 2;
    struct stat info;
    if (fstat(fd, &info) || !S_ISREG(info.st_mode) || info.st_nlink != 1 ||
        info.st_size > 32768) return 2;

    // Reopen the pinned regular inode, never the workspace pathname.
    char descriptor[64];
    snprintf(descriptor, sizeof(descriptor), "/proc/self/fd/%d", fd);
    int input = open(descriptor, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    if (input < 0) return 2;
    char buffer[32769];
    size_t used = 0;
    while (used < sizeof(buffer)) {
        ssize_t count = read(input, buffer + used, sizeof(buffer) - used);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) return 2;
        if (!count) break;
        used += (size_t)count;
    }
    close(input);
    close(fd);
    if (used > 32768 || memchr(buffer, 0, used)) return 2;
    return fwrite(buffer, 1, used, stdout) == used ? 0 : 2;
}
