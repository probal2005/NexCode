/* Included by workspace.c. Mutations are restricted to moves between the
 * descriptor-scoped workspace and its private operation vault. */
#include <sys/file.h>
#include <linux/fs.h>

#define VAULT ".nexcode-edits"

static int edit_vault(int root, int create) {
    if (create && mkdirat(root, VAULT, 0700) && errno != EEXIST) return -1;
    int fd = open_scoped(root, VAULT, O_RDONLY | O_DIRECTORY);
    if (fd < 0) return -1;
    struct stat info;
    if (fstat(fd, &info) || info.st_uid != geteuid() || (info.st_mode & 0777) != 0700 ||
        (create && fsync(root))) {
        close(fd);
        errno = EPERM;
        return -1;
    }
    return fd;
}

static int valid_component(const char *name) {
    return *name && strcmp(name, ".") && strcmp(name, "..") && strcmp(name, VAULT);
}

static int edit_parent(int root, const char *path, char *buffer, const char **name) {
    size_t size = strlen(path);
    if (!size || size > 512 || path[0] == '/') { errno = EINVAL; return -1; }
    memcpy(buffer, path, size + 1);
    char *part = buffer;
    char *slash;
    while ((slash = strchr(part, '/'))) {
        *slash = 0;
        if (!valid_component(part)) { errno = EINVAL; return -1; }
        *slash = '/';
        part = slash + 1;
    }
    if (!valid_component(part)) { errno = EINVAL; return -1; }
    *name = part;
    if (part != buffer) part[-1] = 0;
    return open_scoped(root, part == buffer ? "." : buffer, O_RDONLY | O_DIRECTORY);
}

static int valid_slot(const char *slot) {
    size_t length = strlen(slot);
    return length >= 38 && length <= 48 &&
        strspn(slot, "0123456789abcdef-") == length;
}

static int edit_fd_matches(int fd, const char *identity) {
    struct stat info;
    char id[80];
    if (fstat(fd, &info)) return 0;
    snprintf(id, sizeof(id), "%llu:%llu", (unsigned long long)info.st_dev, (unsigned long long)info.st_ino);
    return !strcmp(id, identity) && info.st_uid == geteuid() &&
        (S_ISDIR(info.st_mode) || (S_ISREG(info.st_mode) && info.st_nlink == 1 && !(info.st_mode & 07000)));
}

static int edit_inspect(int parent, const char *name) {
    int fd = open_scoped(parent, name, O_PATH);
    if (fd < 0) return errno == ENOENT ? 3 : 2;
    struct stat info;
    if (fstat(fd, &info) || info.st_uid != geteuid()) return 2;
    if (S_ISREG(info.st_mode) && info.st_nlink == 1 && !(info.st_mode & 07000) &&
        info.st_size <= 32768) {
        char path[64];
        snprintf(path, sizeof(path), "/proc/self/fd/%d", fd);
        int input = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
        if (input < 0) return 2;
        char content[32769];
        size_t used = 0;
        while (used < sizeof(content)) {
            ssize_t count = read(input, content + used, sizeof(content) - used);
            if (count < 0 && errno == EINTR) continue;
            if (count < 0) return 2;
            if (!count) break;
            used += (size_t)count;
        }
        struct stat after;
        if (fstat(input, &after) || after.st_nlink != 1 || used > 32768 ||
            memchr(content, 0, used) ||
            info.st_ctim.tv_sec != after.st_ctim.tv_sec || info.st_ctim.tv_nsec != after.st_ctim.tv_nsec) return 2;
        printf("file %llu:%llu %o\n", (unsigned long long)info.st_dev,
               (unsigned long long)info.st_ino, (unsigned)(info.st_mode & 0777));
        return fwrite(content, 1, used, stdout) == used ? 0 : 2;
    }
    if (!S_ISDIR(info.st_mode)) return 2;
    int dirfd = open_scoped(parent, name, O_RDONLY | O_DIRECTORY);
    if (dirfd < 0) return 2;
    struct stat after;
    if (fstat(dirfd, &after) || after.st_ino != info.st_ino || after.st_dev != info.st_dev) return 2;
    DIR *dir = fdopendir(dirfd);
    if (!dir) return 2;
    int empty = 1;
    errno = 0;
    struct dirent *entry;
    while ((entry = readdir(dir))) {
        if (strcmp(entry->d_name, ".") && strcmp(entry->d_name, "..")) { empty = 0; break; }
    }
    if (errno) return 2;
    closedir(dir);
    printf("directory %llu:%llu %o\n%d", (unsigned long long)info.st_dev,
           (unsigned long long)info.st_ino, (unsigned)(info.st_mode & 0777), empty);
    return 0;
}

static int edit_stage(int vault, const char *slot, const char *kind, const char *mode_text) {
    if (!*mode_text || strlen(mode_text) > 3 || strspn(mode_text, "01234567") != strlen(mode_text)) return 2;
    unsigned mode = (unsigned)strtoul(mode_text, NULL, 8);
    if (!strcmp(kind, "directory")) {
        if (mkdirat(vault, slot, mode)) return 2;
        int dir = open_scoped(vault, slot, O_RDONLY | O_DIRECTORY);
        return dir < 0 || fchmod(dir, mode) || fsync(dir) || fsync(vault) ? 2 : 0;
    }
    if (strcmp(kind, "file")) return 2;
    int fd = openat(vault, ".", O_TMPFILE | O_WRONLY | O_CLOEXEC, 0600);
    if (fd < 0) return 2;
    char buffer[32769];
    size_t total = 0;
    for (;;) {
        ssize_t n = read(STDIN_FILENO, buffer, sizeof(buffer));
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) return 2;
        if (!n) break;
        total += (size_t)n;
        if (total > 32768 || memchr(buffer, 0, (size_t)n)) return 2;
        size_t written = 0;
        while (written < (size_t)n) {
            ssize_t out = write(fd, buffer + written, (size_t)n - written);
            if (out < 0 && errno == EINTR) continue;
            if (out <= 0) return 2;
            written += (size_t)out;
        }
    }
    if (fchmod(fd, mode) || fsync(fd)) return 2;
    char proc[64];
    snprintf(proc, sizeof(proc), "/proc/self/fd/%d", fd);
    return linkat(AT_FDCWD, proc, vault, slot, AT_SYMLINK_FOLLOW) || fsync(vault) ? 2 : 0;
}

static int edit_parent_current(int root, const char *path, int parent) {
    char buffer[513];
    const char *name;
    int current = edit_parent(root, path, buffer, &name);
    if (current < 0) return 0;
    struct stat a, b;
    int equal = !fstat(current, &a) && !fstat(parent, &b) &&
        a.st_dev == b.st_dev && a.st_ino == b.st_ino;
    close(current);
    return equal;
}

static int edit_command(int root, int argc, char **argv) {
    if (!strcmp(argv[1], "edit-lock") && argc == 2) {
        int vault = edit_vault(root, 1);
        if (vault < 0 || flock(vault, LOCK_EX | LOCK_NB)) return 2;
        if (puts("locked") < 0 || fflush(stdout)) return 2;
        char byte;
        ssize_t result;
        do { result = read(STDIN_FILENO, &byte, 1); } while (result < 0 && errno == EINTR);
        return result == 0 ? 0 : 2;
    }
    char buffer[513];
    const char *name;
    if (!strcmp(argv[1], "edit-inspect") && argc == 3) {
        int parent = edit_parent(root, argv[2], buffer, &name);
        return parent < 0 ? (errno == ENOENT ? 3 : 2) : edit_inspect(parent, name);
    }
    if (argc < 3 || !valid_slot(argv[2])) return 2;
    int vault = edit_vault(root, 0);
    if (vault < 0) return 2;
    if (!strcmp(argv[1], "edit-slot") && argc == 3) return edit_inspect(vault, argv[2]);
    if (!strcmp(argv[1], "edit-stage") && argc == 5) return edit_stage(vault, argv[2], argv[3], argv[4]);
    if (argc != 6 || strcmp(argv[1], "edit-move")) return 2;
    int parent = edit_parent(root, argv[3], buffer, &name);
    if (parent < 0) return 2;
    int park = !strcmp(argv[4], "park");
    if (!park && strcmp(argv[4], "publish")) return 2;
    int from = park ? parent : vault, to = park ? vault : parent;
    const char *source = park ? name : argv[2], *destination = park ? argv[2] : name;
    int current = open_scoped(from, source, O_PATH);
    if (current < 0 || !edit_fd_matches(current, argv[5])) return 2;
    if (!edit_parent_current(root, argv[3], parent)) return 2;
    if (syscall(SYS_renameat2, from, source, to, destination, RENAME_NOREPLACE)) return 2;
    int moved = open_scoped(to, destination, O_PATH);
    int matched = moved >= 0 && edit_fd_matches(moved, argv[5]);
    if (!matched) {
        /* If a racing entry was parked, restore only by a no-clobber move. */
        if (park) (void)syscall(SYS_renameat2, to, destination, from, source, RENAME_NOREPLACE);
        (void)fsync(from);
        (void)fsync(to);
        return 2;
    }
    if (fsync(from) || fsync(to)) return 2;
    return edit_parent_current(root, argv[3], parent) ? 0 : 2;
}
