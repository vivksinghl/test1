# Loft

A living-room balloon game you play with your whole body. A camera watches you, a garden sprite copies you, and you keep balloons off the grass with hands, head and feet. No controllers.

Loft is an original game. It shares the "camera sees you move" idea with consoles like Nex Playground, but its name, characters, art, rules, levels and sound are its own.

- **Lantern Night** (1 to 4 players, together): bop balloons into paper lanterns. Light them all to reach the next night, which brings more balloons, wind, heavy melons and tiny ones.
- **Over the Hedge** (2 to 4 players, two sides): don't let it land on your half. First to 7.

## Run it on Windows

1. Install [Node.js LTS](https://nodejs.org) (22.12 or newer).
2. Plug in a USB webcam and put it at the TV, at about chest height.
3. Double-click `start-windows.bat`. The first run installs packages, so it needs internet. After that it doesn't.
4. Allow the camera, stand 2 to 3 metres back, and **raise both hands to join**.
5. Open Settings (`S`) and run **Measure lag automatically** once per camera and TV.

Pick menu items by holding a hand over them. Keys: `S` settings, `F` full screen, `M` mute, `Esc` menu.

## Run it on a Mac

Install Node.js LTS and Google Chrome, then double-click `start-mac.command`. If macOS blocks it, run `bash start-mac.command` from Terminal in this folder. When asked, allow Chrome to use the camera (System Settings > Privacy & Security > Camera). The built-in camera works; so does a USB webcam. Everything from step 4 above is the same.

On Linux: `npm ci && npm run build && npm start`, then open http://localhost:5180 in Chrome.

## Put it on a website

`npm run build` makes a plain static site in `dist/` that works on any host with `https` (browsers block cameras without it). `.github/workflows/loft-website.yml` publishes it to GitHub Pages from `main` once Pages is set to "GitHub Actions" in the repository settings. Video still stays on each player's own device. Wi-Fi cameras through go2rtc are best used with the local version.

### Getting it to feel fast

| Do this | Why |
|---|---|
| Turn on the TV's **Game Mode** | Usually the biggest single win. Picture processing can add 60 ms or more. |
| Use a USB webcam that does 60 fps | Fresher frames. Resolution hardly matters. |
| Light the room from the front | In dim light webcams quietly slow down and fast hands blur. |
| Clear mirrors and spectators out of view | They look like extra players. |

## Using a Tapo (or other Wi-Fi) camera

Tapo cameras send video over Wi-Fi, not USB, and compress it first, so expect several hundred milliseconds of delay. Loft can hide up to 450 ms when judging hits, but your character will still visibly trail you. **A cheap USB webcam will feel much better.** To try the Tapo anyway:

1. In the Tapo app, create a Camera Account (Settings > Advanced > Camera Account).
2. Download `go2rtc` for Windows from [its releases page](https://github.com/AlexxIT/go2rtc/releases) into this folder.
3. Copy `go2rtc.example.yaml` to `go2rtc.yaml`, fill in the account and the camera's IP address, and run `go2rtc.exe`.
4. In Loft: Settings > Use a Tapo or other Wi-Fi camera > Connect. Then measure the lag.

## Development

- `npm run dev`, `npm test`, `npm run build`
- `?sim` plays without a camera: `A`/`D` to step, `W` to jump, mouse for the hand. `?sim=bot` and `?sim=bot2` play themselves.
- `npx vite-node scripts/tune-filter.ts` prints the smoothing trade-offs.

| Folder | What's in it |
|---|---|
| `src/vision` | Camera, tracking worker, player identity, smoothing and prediction, lag estimate |
| `src/game` | Balloon physics and hit rewinding, rules, characters, garden, synthesised sound |

`src/vision` never imports from `src/game`, so it can be reused for other motion games. [RESEARCH.md](RESEARCH.md) explains the problems and how each one is handled.

The pose models in `public/models` are Google's MediaPipe Pose Landmarker (Apache 2.0). Fonts are Bagel Fat One and Figtree (SIL OFL).
