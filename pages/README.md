# StrideLab browser app

Static, responsive GitHub Pages app. Video files remain in the browser and are never uploaded.

The pinned MediaPipe Tasks Vision 0.10.21 JavaScript runtime, WebAssembly files, and Pose Landmarker Lite model are hosted in this Pages site. Video decoding and inference stay in the browser; the selected video is never uploaded. Third-party asset attribution and license are in `vendor/README.md` and `vendor/LICENSE`.

## Use

1. Open the public Pages URL in a modern mobile or desktop browser.
2. Select a video file. Set its frame rate in the player controls (the default is 30 fps; use the source's frame rate for best timing).
3. Wait while the browser processes the video. Keep the tab open.
4. Review the skeleton and angles, correct contact/takeoff events, and optionally calibrate the image using a known track distance.
5. Export CSV, text report, or a WebM recording with annotations.

Use MP4/H.264 for widest browser support. iPhone videos recorded as HEVC/H.265 may not decode in some Android browsers or desktop browsers; export as "Most Compatible" or convert to H.264 MP4 if the preview fails. Frames are sampled at the FPS entered by the user. Constant-frame-rate recordings work best; variable-frame-rate video may have timing drift. Spatial measurements are single-camera 2-D estimates, not 3-D biomechanics.

All runtime and model assets are served from the same Pages origin, avoiding third-party CDN access at runtime.

## Publish

The repository's GitHub Actions workflow deploys this directory to GitHub Pages after pushes to `main`. Enable **Settings → Pages → Build and deployment → GitHub Actions** once for the repository if it is not already enabled.
