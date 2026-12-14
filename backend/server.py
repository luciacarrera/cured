import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading

import cv2
import numpy as np
import onnxruntime as ort

LIMIT = 8 * 1024 * 1024
LOCK = threading.Lock()
MODEL_PATH = os.environ.get('CURED_DEPTH_MODEL')
session = None
ALLOWED_ORIGINS = frozenset(
    origin.strip() for origin in
    os.environ.get('CURED_ALLOWED_ORIGINS', 'https://luciacarrera.github.io,http://localhost:5173,http://127.0.0.1:5173').split(',')
    if origin.strip()
)


def decode(value, flags):
    prefix, data = value.split(',', 1)
    if prefix not in ('data:image/jpeg;base64', 'data:image/png;base64', 'data:image/webp;base64'):
        raise ValueError('Unsupported image')
    image = cv2.imdecode(np.frombuffer(base64.b64decode(data, validate=True), dtype=np.uint8), flags)
    if image is None or image.shape[0] * image.shape[1] > 20_000_000:
        raise ValueError('Invalid image dimensions')
    return image

# Printed markers by ArUco id: the 30 mm marker and the 1¼ in (31.75 mm) marker.
# Neither id decodes as a marker when mirrored, so a flipped photo can't swap sizes.
MARKER_SIDES_MM = {23: 30.0, 24: 31.75}
PLACEMENT_MARKER_ID = 23
MARKERS = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))

# Placement sheet coordinates relative to the 30 mm marker's upper-left.
# The finger guide spans x=94–122 mm; the marker starts at x=140 mm.
PLACEMENT_MM = np.float32([
    [-46, 72], [-46, 15], [-44, 7], [-39, 2], [-32, 0],
    [-25, 2], [-20, 7], [-18, 15], [-18, 72],
])

def find_markers(photo):
    for mirrored in (False, True):
        corners, ids, _ = MARKERS.detectMarkers(cv2.flip(photo, 1) if mirrored else photo)
        if ids is None:
            continue
        ids = ids.ravel()
        found = []
        for index, marker_id in enumerate(ids):
            if marker_id in MARKER_SIDES_MM and np.count_nonzero(ids == marker_id) == 1:
                quad = corners[index].reshape(4, 2)
                if mirrored:
                    # Keep the printed corner order, but return coordinates in the original image.
                    quad[:, 0] = photo.shape[1] - 1 - quad[:, 0]
                found.append((int(marker_id), quad))
        if found:
            return found
    return []

def marker_scale(photo, mask):
    y, x = np.nonzero(mask[:, :, 3] >= 45)
    if not len(x):
        return None
    center = np.array([x.mean(), y.mean()])
    best = None
    for marker_id, quad in find_markers(photo):
        sides = np.linalg.norm(quad - np.roll(quad, 1, axis=0), axis=1)
        if sides.min() < 40:
            continue
        if np.linalg.norm(center - quad.mean(axis=0)) > 2.2 * sides.mean():
            continue
        side = MARKER_SIDES_MM[marker_id]
        physical = np.float32([[0, 0], [side, 0], [side, side], [0, side]])
        transform = cv2.getPerspectiveTransform(quad.astype(np.float32), physical)
        probes = center + np.array([[0, 0], [1, 0], [0, 1]])
        mapped = cv2.perspectiveTransform(probes[None], transform)[0]
        scales = np.linalg.svd(mapped[1:] - mapped[0], compute_uv=False)
        if not np.isfinite(scales).all() or scales[1] <= 0 or scales[0] / scales[1] > 1.12:
            continue
        result = dict(mmPerPixel=float(scales.mean()), validCoverage=1.0, method='marker',
                      markerSideMM=side)
        if marker_id == PLACEMENT_MARKER_ID:
            cx, cy = mapped[0]
            guide = cv2.perspectiveTransform(PLACEMENT_MM[None], np.linalg.inv(transform))[0]
            result['placement'] = dict(aligned=bool(-44 <= cx <= -20 and -4 <= cy <= 28),
                                       points=guide.tolist())
        # With both markers in view, trust the one that covers more pixels.
        if best is None or sides.mean() > best[0]:
            best = (sides.mean(), result)
    return None if best is None else best[1]


def estimate(payload):
    global session
    photo = decode(payload['photo'], cv2.IMREAD_COLOR)
    mask = decode(payload['mask'], cv2.IMREAD_UNCHANGED)
    if mask.ndim != 3 or mask.shape[2] != 4 or mask.shape[:2] != photo.shape[:2]:
        raise ValueError('Mask does not match photo')
    calibrated = marker_scale(photo, mask)
    if calibrated is not None:
        return calibrated
    if not MODEL_PATH:
        raise ValueError("A visible 30 mm or 1¼ in marker is required")
    width, height = 644, 364
    pixels = cv2.cvtColor(cv2.resize(photo, (width, height)), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
    pixels -= np.array([.485, .456, .406], dtype=np.float32)
    pixels /= np.array([.229, .224, .225], dtype=np.float32)
    with LOCK:
        if session is None:
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            options.inter_op_num_threads = 1
            session = ort.InferenceSession(MODEL_PATH, options, providers=['CPUExecutionProvider'])
        depth, intrinsics = session.run(['depth', 'out_K'], {
            'image': np.ascontiguousarray(pixels.transpose(2, 0, 1)[None]),
        })
    depth = depth.squeeze()
    region = cv2.resize(mask[:, :, 3], depth.shape[::-1], interpolation=cv2.INTER_NEAREST) >= 45
    valid = region & np.isfinite(depth) & (depth > 0)
    count = np.count_nonzero(valid)
    coverage = count / max(1, np.count_nonzero(region))
    focal = np.asarray(intrinsics).reshape(-1)
    focal = (focal[0] * photo.shape[1] / width + focal[4] * photo.shape[0] / height) / 2
    if count < 20 or coverage < .6 or not np.isfinite(focal) or focal <= 0:
        raise ValueError('Insufficient depth at the selected nail')
    distance = np.median(depth[valid]) * 1000
    return dict(mmPerPixel=float(distance/focal), cameraDistanceMM=float(distance),
                focalLengthPixels=float(focal), validCoverage=float(coverage))

class Handler(BaseHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Vary', 'Origin')
        origin = self.headers.get('Origin')
        if origin in ALLOWED_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
        super().end_headers()

    def do_GET(self):
        if self.path != '/healthz':
            return self.send_error(404)
        self.send_response(200)
        self.end_headers()

    def do_OPTIONS(self):
        if self.path != '/api/scale':
            return self.send_error(404)
        if self.headers.get('Origin') not in ALLOWED_ORIGINS:
            return self.send_error(403)
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_POST(self):
        if self.path != '/api/scale':
            return self.send_error(404)
        origin = self.headers.get('Origin')
        if origin and origin not in ALLOWED_ORIGINS:
            return self.send_error(403)
        try:
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= LIMIT or self.headers.get_content_type() != 'application/json':
                return self.send_error(400)
            payload = json.loads(self.rfile.read(length))
            result = json.dumps(estimate(payload), allow_nan=False).encode()
        except Exception as error:
            print('Scale estimate failed:', type(error).__name__, flush=True)
            return self.send_error(422, 'Physical scale unavailable')
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(result)))
        self.end_headers()
        self.wfile.write(result)

if __name__ == '__main__':
    print('Scale service ready', flush=True)
    address = os.environ.get('CURED_BIND', '127.0.0.1')
    port = int(os.environ.get('PORT', '8792'))
    ThreadingHTTPServer((address, port), Handler).serve_forever()
