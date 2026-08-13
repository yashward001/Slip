# Pose model

`pose_landmarker_lite.task` (~5MB) goes here. It is gitignored — it is a
binary blob, not source.

Download it:

```bash
curl -o pose_landmarker_lite.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
```

It is served from our own origin rather than fetched from a CDN at runtime,
because MV3's content security policy blocks remote code inside the extension.
