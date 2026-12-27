# What makes camera games hard, and what Loft does about it

Research done December 2026. Reddit and most product pages could not be opened directly from the build environment, so claims about them come from search summaries of the linked pages. Treat those as leads, not measurements. The MediaPipe finding was read from its source code.

## 1. Lag

The delay you feel is a chain: camera exposure and transfer, body tracking, drawing, then the TV.

- TVs: Reviewed.com found nearly every TV it tested goes from under 15 ms to over 80 ms [when motion smoothing is on](https://reviewed.com/televisions/features/how-to-prevent-game-lag-in-3-easy-steps). RTINGS measures [about 10 ms in game mode](https://www.rtings.com/tv/learn/research/gaming-motion-interpolation-gta-vi) on current sets.
- For comparison, studies put the original Kinect's skeleton delay at [roughly 70 to 140 ms](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7472493/).
- Nex publishes no latency figure. Reviews disagree: some report very little lag, [one reports noticeable lag](https://techreviews.echologai.com/reviews/nex-playground).
- Tapo over the network: one unverified benchmark gives [960 ms for the small RTSP stream and 320 ms through go2rtc WebRTC](https://hometechops.com/cameras/go2rtc-low-latency-live-view).

What Loft does:

| Step | Approach |
|---|---|
| Stale frames | One frame being processed, one waiting, older ones thrown away. A queue never builds. |
| Blocking | MediaPipe's web calls [block the page](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/web_js), so tracking runs in a worker. |
| Slow PCs | Starts on the accurate GPU model and steps down to lighter ones if it can't keep up. |
| Unknown delay | The lag test flashes the screen, films it, and times the round trip. That one number covers TV and camera together. |
| Seeing yourself late | Joints are drawn where they should be *now*, by predicting ahead. |
| Missing a fair hit | Hits are checked against where the balloon was *on screen when you swung*, as online shooters do. A late swing can even save a balloon that has just touched down. |

Measured in `tests/core.test.ts`, with simulated players and a 30 fps camera:

| Camera + TV lag | Quick jabs credited, no compensation | With compensation |
|---|---|---|
| 50 ms | 100% | 100% |
| 100 ms | 100% | 100% |
| 200 ms | 68% | 100% |
| 350 ms | 0% | 100% |

So below about 100 ms, forgiving hit areas are enough. Compensation matters on slow TVs and Wi-Fi cameras.

Prediction has a ceiling. It cuts the visible error of a fast-waving hand by about 36%. Pushed harder, hands overshoot when they stop. Microsoft's Kinect guidance [reached the same conclusion](https://learn.microsoft.com/en-us/previous-versions/windows/kinect-1.8/jj131429(v=ieb.10)).

## 2. Jitter

Smoothing removes shake but adds lag. Loft smooths still hands and lets fast ones through, after the [One Euro filter](https://cristal.univ-lille.fr/~casiez/1euro). A first version made still hands *shakier*, because prediction amplifies noise; prediction now fades out when a hand is nearly still.

## 3. More than one person

Reviewers' most common tracking complaint about Nex is here: [actions given to the wrong player](https://techreviews.echologai.com/reviews/nex-playground), and spectators or passers-by being picked up.

MediaPipe has two undocumented-feeling traps ([source](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/pose_landmarker/pose_landmarker_graph.cc)):

- With more than one person, its built-in smoothing is switched off. Loft does its own.
- If it finds fewer people than you asked for, it re-runs the slower person detector on every frame. Loft asks for exactly as many people as are playing.

It also gives people no ids. Loft matches bodies between frames by position, movement, size and shirt colour. You join on purpose by raising both hands, so someone walking past can't take your character. If you leave, you get it back by returning in the same shirt or raising a hand.

Known limit: two people in the same colour shirt who hug or fully overlap can still swap.

## 4. Rooms and bodies

- Nex's own advice is [good front light, no busy patterns, no colours that match the wall](https://support.nexplayground.com/en/articles/13146668-my-movements-are-not-being-detected-properly), and [no mirrors](https://www.nexplayground.com/en-za/blog/the-complete-guide-to-setting-up-nex-playground). Loft warns on screen when it's too dark, too close, too far or the frame rate drops.
- Webcams [lower their frame rate in dim light](https://www.pcgamer.com/does-lighting-affect-fps-on-webcams/). "Sharp motion" locks a short exposure on cameras that allow it.
- Everything is measured in torso lengths, so a small child has the same reach as an adult.
- A jump and a step toward the camera both move you in the picture. Loft tells them apart by speed.
- If your legs are out of view, it draws calm ones instead of guessing.

## Not yet proven

Built and tested without a physical camera, GPU or Windows PC. Real people in recorded video were tracked correctly, but through a CPU only. Still to check on real hardware: true end-to-end lag, frame rate on your GPU, a real Tapo, the Windows launcher, the exposure control, and how the difficulty feels to actual kids.
