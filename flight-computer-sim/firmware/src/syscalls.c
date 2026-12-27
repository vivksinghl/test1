/* newlib hooks. Output goes through console.cpp, so stdio has nowhere to go. */
#include <errno.h>
#include <sys/stat.h>
int _close(int f) { (void)f; return -1; }
int _fstat(int f, struct stat* s) { (void)f; s->st_mode = S_IFCHR; return 0; }
int _getpid(void) { return 1; }
int _isatty(int f) { (void)f; return 1; }
int _kill(int p, int s) { (void)p; (void)s; errno = EINVAL; return -1; }
int _lseek(int f, int o, int w) { (void)f; (void)o; (void)w; return 0; }
int _read(int f, char* b, int n) { (void)f; (void)b; (void)n; return 0; }
int _write(int f, const char* b, int n) { (void)f; (void)b; return n; }
