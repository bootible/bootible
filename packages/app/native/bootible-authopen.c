/*
 * bootible-authopen: open a whole USB drive through macOS's authopen, then run
 * the writer with the open drive as file descriptor 3.
 *
 *   bootible-authopen /dev/rdiskN <program> [args...]
 *
 * authopen (/usr/libexec/authopen) asks for an administrator's password itself
 * and, with -stdoutpipe, passes the opened descriptor back over a socket. The
 * writer then runs as the person, not as root, and writes through that
 * descriptor (BOOTIBLE_RAW_FD, for BOOTIBLE_RAW_DEVICE).
 *
 * The drive's volumes are unmounted first: macOS won't open a drive for writing
 * while one of its volumes is mounted.
 *
 * Exit codes: 2 when authopen gave no descriptor (the prompt was cancelled or
 * macOS refused), 1 for anything else that stopped it before the writer ran.
 */
#include <errno.h>
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

static int run_wait(char *const argv[]) {
  pid_t pid;
  if (posix_spawn(&pid, argv[0], NULL, NULL, argv, environ) != 0) return -1;
  int status = 0;
  while (waitpid(pid, &status, 0) < 0) {
    if (errno != EINTR) return -1;
  }
  return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
}

/* The descriptor authopen sends, or -1. */
static int receive_fd(int sock) {
  char byte;
  struct iovec iov = {.iov_base = &byte, .iov_len = 1};
  union {
    struct cmsghdr hdr;
    char buf[CMSG_SPACE(sizeof(int))];
  } control;
  memset(&control, 0, sizeof(control));
  struct msghdr msg = {0};
  msg.msg_iov = &iov;
  msg.msg_iovlen = 1;
  msg.msg_control = control.buf;
  msg.msg_controllen = sizeof(control.buf);
  ssize_t n;
  do {
    n = recvmsg(sock, &msg, 0);
  } while (n < 0 && errno == EINTR);
  if (n <= 0) return -1;
  for (struct cmsghdr *c = CMSG_FIRSTHDR(&msg); c; c = CMSG_NXTHDR(&msg, c)) {
    if (c->cmsg_level == SOL_SOCKET && c->cmsg_type == SCM_RIGHTS) {
      int fd;
      memcpy(&fd, CMSG_DATA(c), sizeof(fd));
      return fd;
    }
  }
  return -1;
}

int main(int argc, char *argv[]) {
  if (argc < 3 || strncmp(argv[1], "/dev/rdisk", 10) != 0) {
    fprintf(stderr, "usage: bootible-authopen /dev/rdiskN <program> [args...]\n");
    return 1;
  }
  const char *device = argv[1];

  char whole[64];
  snprintf(whole, sizeof(whole), "/dev/%s", device + 6); /* /dev/rdiskN -> /dev/diskN */
  char *unmount[] = {"/usr/sbin/diskutil", "unmountDisk", "force", whole, NULL};
  if (run_wait(unmount) != 0) {
    fprintf(stderr, "Couldn't unmount %s before opening it.\n", whole);
    return 1;
  }

  int sv[2];
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, sv) != 0) {
    perror("socketpair");
    return 1;
  }
  posix_spawn_file_actions_t actions;
  posix_spawn_file_actions_init(&actions);
  posix_spawn_file_actions_adddup2(&actions, sv[1], STDOUT_FILENO);
  posix_spawn_file_actions_addclose(&actions, sv[0]);
  char flags[16];
  snprintf(flags, sizeof(flags), "%d", O_RDWR);
  char *authopen[] = {"/usr/libexec/authopen", "-stdoutpipe", "-o", flags, (char *)device, NULL};
  pid_t pid;
  int spawned = posix_spawn(&pid, authopen[0], &actions, NULL, authopen, environ);
  posix_spawn_file_actions_destroy(&actions);
  close(sv[1]);
  if (spawned != 0) {
    fprintf(stderr, "Couldn't start authopen: %s\n", strerror(spawned));
    return 1;
  }
  int fd = receive_fd(sv[0]);
  close(sv[0]);
  int status = 0;
  while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
  }
  if (fd < 0) {
    fprintf(stderr, "authopen gave no descriptor for %s (exit %d).\n", device,
            WIFEXITED(status) ? WEXITSTATUS(status) : -1);
    return 2;
  }
  if (fd != 3) {
    if (dup2(fd, 3) < 0) {
      perror("dup2");
      return 1;
    }
    close(fd);
  }
  setenv("BOOTIBLE_RAW_FD", "3", 1);
  setenv("BOOTIBLE_RAW_DEVICE", device, 1);
  execv(argv[2], &argv[2]);
  perror("execv");
  return 1;
}
