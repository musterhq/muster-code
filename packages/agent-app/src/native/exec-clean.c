/* #1264: start a program with only stdin, stdout and stderr open.
 * On Linux, node-pty forks and execs without closing anything, and libuv's spawn closes only its own
 * (close-on-exec) descriptors. Muster's other descriptors (Chromium's sockets, the debugging port,
 * profile and cache files) would reach every terminal and command. Usage: muster-exec <program> [args...] */
#ifdef __linux__
#define _GNU_SOURCE
#endif
#ifdef __APPLE__
#define _DARWIN_C_SOURCE
#endif
#include <dirent.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/syscall.h>
#endif

static void close_above_stderr(void) {
#if defined(__linux__) && defined(SYS_close_range)
  if (syscall(SYS_close_range, 3U, ~0U, 0U) == 0) return;
#endif
#ifdef __APPLE__
  DIR *dir = opendir("/dev/fd");
#else
  DIR *dir = opendir("/proc/self/fd");
#endif
  if (dir) {
    int own = dirfd(dir);
    struct dirent *entry;
    while ((entry = readdir(dir)) != NULL) {
      char *end;
      long fd = strtol(entry->d_name, &end, 10);
      if (*end == '\0' && end != entry->d_name && fd > 2 && fd != own) close((int)fd);
    }
    closedir(dir);
    return;
  }
  long max = sysconf(_SC_OPEN_MAX);
  if (max < 0 || max > 65536) max = 65536;
  for (long fd = 3; fd < max; fd++) close((int)fd);
}

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "Usage: muster-exec <program> [args...]\n");
    return 2;
  }
  close_above_stderr();
  execvp(argv[1], &argv[1]);
  int error = errno;
  fprintf(stderr, "%s: %s\n", argv[1], strerror(error));
  return error == ENOENT ? 127 : 126;
}
