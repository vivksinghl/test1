# Status

## Works, with evidence

All 15 acceptance requirements, and Deploy (T16), pass on Linux. The [test report](docs/TEST_REPORT.md) lists every check and is written by `npm run report`.

A first start from a fresh `git clone` with no tools installed also works on Linux.

## Not tested

| What | Risk |
|---|---|
| **A real Mac** | The Mac downloads exist and match their checksums. The emulator is a signed arm64 program and the lockfile holds the Mac build binaries. Nothing has been run on macOS. |
| **Real hardware** | No board, sensor or servo was involved. The pins are proposed, not tried. |
| **Deploy to a real board** | Tested with a stand-in for the board's USB drive and serial port. The drive name and board code it looks for come from ST and Mbed conventions. If it does not find your board, Export, BIN still works. |
| Safari and Firefox | The browser tests use Chromium. |

## If the first start fails on the Mac

1. Read the last lines in the terminal. The installer names the tool that failed.
2. Delete `.tools/` and run `./start.sh` again.
3. If the page says the emulator did not start, run `.tools/renode/Renode.app/Contents/MacOS/renode --version`. If macOS blocks it, allow it under System Settings, Privacy & Security.

## Next steps

1. Run `./start.sh` on the Mac, then `npm test`.
2. With only the NUCLEO connected, press Deploy. Expect a confirmed build and a fault for each missing part.
3. Compare [the wiring table](docs/WIRING.md) with your modules, then follow the power-up checklist one part at a time.
4. Correct the simulator wherever the board disagrees. The likeliest places are listed in [limitations](docs/LIMITATIONS.md).

## Moving to its own repository

From the root of the current repository:

```
git subtree split --prefix=flight-computer-sim -b flight-computer-sim-only
git push <new repository URL> flight-computer-sim-only:main
```

The folder depends on nothing outside itself, and its history comes along.
