"""Quick RTSP connectivity check.

Camera URLs contain credentials, so they are read from the environment instead of
being stored in source. Separate multiple URLs with commas, e.g. (PowerShell):

    $env:TEST_CAMERA_URLS = "rtsp://user:pass@host:8557/Streaming/Channels/101,rtsp://..."
    python test_cam.py
"""
import os
import sys

os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "rtsp_transport;tcp"

import cv2

urls = [u.strip() for u in os.getenv("TEST_CAMERA_URLS", "").split(",") if u.strip()]
if not urls:
    sys.exit("Set TEST_CAMERA_URLS to one or more comma-separated RTSP URLs.")

CAMERAS = [{"name": f"Camera {i}", "url": url} for i, url in enumerate(urls, start=1)]

for camera in CAMERAS:
    print(f"Testing {camera['name']}...")

    cap = cv2.VideoCapture(camera["url"], cv2.CAP_FFMPEG)

    if not cap.isOpened():
        print(f"{camera['name']}: Failed to open stream")
        cap.release()
        continue

    ret, frame = cap.read()

    if ret and frame is not None:
        print(f"{camera['name']}: Stream working, frame size: {frame.shape}")
        cv2.imshow(camera["name"], frame)
        cv2.waitKey(1000)
    else:
        print(f"{camera['name']}: Connected, but unable to read a frame")

    cap.release()

cv2.destroyAllWindows()
