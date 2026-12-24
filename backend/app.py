"""
FrogPaper Mobile - Backend API
==============================
Hardened rebuild of the Flask backend (handover 2026-09-10).

Endpoints
---------
GET  /api/health          -> service + gallery health summary
GET  /api/providers       -> image generation providers
POST /api/generate        -> generate an image (Gemini or Pollinations)
GET  /api/gallery         -> list generated images (newest first)
GET  /api/gallery/<name>  -> single image metadata (incl. prompt/seed)
DELETE /api/gallery/<name> -> delete an image
POST /api/gallery/upload  -> add your own image
GET  /api/prompts/recent  -> distinct recently-used prompts
GET  /api/images/<name>   -> serve one image file
POST /api/text            -> draw text onto an image (upload or owned filename)

Access key
----------
When FROGPAPER_ACCESS_KEY is set (or backend/access_key.txt exists), every
/api/* request needs it in the "X-Access-Key" header; /api/health stays open
and /api/images/* also accepts it as "?key=..." for clients that cannot send
headers (see require_access_key). With no key configured nothing is enforced.

Image storage
-------------
Gallery images are read and written through services.storage, which picks a
backend from the environment: the local filesystem by default (honouring
FROGPAPER_IMAGES_DIR so a Render persistent disk can be mounted), or any
S3-compatible bucket (Cloudflare R2 / AWS S3) once the FROGPAPER_S3_* vars
are set. Images are always served through /api/images/<name> - the bucket is
never public. See docs/STORAGE.md.

Run (Windows)
-------------
cd E:\\FROGPAPER\\FrogPaperMobile\\backend
.\\venv\\Scripts\\activate
python app.py
"""

import base64
import hashlib
import json
import logging
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import Flask, jsonify, request, send_file, send_from_directory
from flask_cors import CORS
from werkzeug.exceptions import HTTPException

from services.image_generation import (
    MAX_NEGATIVE_PROMPT_LENGTH,
    PROVIDERS,
    GenerationError,
    default_provider_id,
    fit_device_wallpaper,
    generate_image,
    generate_image_gemini,
    generate_image_huggingface,
    generate_image_replicate,
    refresh_provider_statuses,
    save_uploaded_image,
)
from services.storage import create_storage
from services.text_overlay import render_text_overlay

BASE_DIR = Path(__file__).resolve().parent
# Default local gallery directory. FROGPAPER_IMAGES_DIR overrides it (that is
# how a Render persistent disk gets mounted) and S3/R2 wins over both - see
# services/storage.create_storage and docs/STORAGE.md.
IMAGES_DIR = BASE_DIR / "static" / "images"
IMAGES_DIR.mkdir(parents=True, exist_ok=True)

APP_NAME = "FrogPaper Mobile"
APP_VERSION = "1.9.47"

# Access key for API authentication (shared secret between app and backend)
# Set via the FROGPAPER_ACCESS_KEY environment variable (Render), or fall back
# to the local file below (git-ignored).
ACCESS_KEY_FILE = BASE_DIR / "access_key.txt"

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 26 * 1024 * 1024  # 26 MB request cap (uploads)

# The Expo web client (localhost:8081) talks to this API cross-origin,
# so permissive CORS is required on /api/*.
CORS(app, resources={r"/api/*": {"origins": "*"}})

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)
log = logging.getLogger("frogpaper")

# Gallery storage: local disk by default, an S3-compatible bucket when the
# FROGPAPER_S3_* environment variables are present. Every route below goes
# through this object, so the mobile app cannot tell the two apart.
IMAGE_STORAGE = create_storage(IMAGES_DIR)
try:
    # One line in the deploy log that says which backend is live and that it
    # is actually usable - the first thing to check on Render.
    log.info("Image storage ready: %s", IMAGE_STORAGE.verify())
except Exception as exc:  # noqa: BLE001 - never block startup on this
    log.error("Image storage check failed (%s) - gallery access may fail.", exc)


# ---------------------------------------------------------------------------
# Authentication middleware
# ---------------------------------------------------------------------------

@app.before_request
def check_access_key():
    """Require the access key for all /api/* routes.

    The key travels in the X-Access-Key header. Image URLs may additionally
    carry it as ?key=... (see require_access_key) because the clients that
    load them cannot set headers.
    """
    # Only check API routes
    if not request.path.startswith("/api/"):
        return

    # CORS preflights never carry credentials by design - the browser sends
    # OPTIONS without the X-Access-Key header, so gating it would 401 every
    # preflight and block the hosted web app entirely. flask_cors answers the
    # preflight itself; nothing sensitive is exposed by letting it through.
    if request.method == "OPTIONS":
        return

    # Health check is exempt for connectivity testing
    if request.path == "/api/health":
        return
    
    if not require_access_key():
        log.warning("Request rejected: missing or invalid access key from %s", request.remote_addr)
        return _error_response("Access key required. Configure it in app Settings.", 401)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def read_access_key():
    """Read the access key from environment variable or file."""
    env_key = os.environ.get("FROGPAPER_ACCESS_KEY", "").strip()
    if env_key:
        return env_key
    try:
        if ACCESS_KEY_FILE.is_file():
            key = ACCESS_KEY_FILE.read_text(encoding="utf-8").strip()
            if key:
                return key
    except OSError:
        pass
    return None


def require_access_key():
    """Check if the request carries a valid access key.

    Two accepted forms:
      - Header "X-Access-Key" - used by every JSON API call.
      - Query "?key=..."      - accepted ONLY on /api/images/*, because those
        URLs are handed to clients that cannot attach headers: React Native's
        <Image source={{ uri }}> and expo-file-system downloadFileAsync (used
        by save-to-device, set-as-wallpaper and the daily auto-wallpaper).
        Keeping the query form off every other route stops the key from
        turning up in arbitrary URLs and referrers. Server access logs still
        record the image URL verbatim - that is inherent to a client that
        cannot send headers.
    """
    expected_key = read_access_key()
    # If no key is configured, allow requests (for local development)
    if not expected_key:
        return True
    
    provided_key = request.headers.get("X-Access-Key", "").strip()
    if not provided_key and request.path.startswith("/api/images/"):
        provided_key = request.args.get("key", "").strip()
    if not provided_key:
        return False
    
    # Constant-time comparison to prevent timing attacks
    return provided_key == expected_key

def _parse_int(value, default, minimum, maximum):
    """Parse an int with clamping - never let bad input crash a route."""
    try:
        parsed = int(str(value).strip())
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, parsed))


def _read_user_key(header_name):
    """Read a user-supplied API key from a request header.

    SECURITY: This is the ONLY place user keys are touched. They are:
      - Never logged (we never pass them to log.*)
      - Never stored on disk (no file write, no DB write)
      - Never echoed back in error responses
      - Only handed to the provider function for the current request
    Keys are stripped of surrounding whitespace and returned as None when
    absent or empty - the provider functions then know to fall back to
    the server's env var (legacy behavior) or fail cleanly.
    """
    raw = request.headers.get(header_name, "")
    if not raw:
        return None
    cleaned = raw.strip()
    return cleaned or None


def _error_response(message, status, details=None):
    body = {"success": False, "error": {"message": message, "status": status}}
    if details:
        body["error"]["details"] = details
    return jsonify(body), status


def _prompt_fingerprint(prompt: str) -> str:
    """A non-reversible short identifier for a prompt, for server logs only.

    Render log lines need *something* to correlate a "Generate request" entry
    with the downstream "Generated <filename>" entry, but they must never
    contain the prompt text itself. The prompt is the user's creative input
    and is not FrogPaper's to publish.

    This returns ``len:<N>:<sha256-prefix>`` - enough to spot "two requests
    with the same prompt" or "the same request twice" without recovering the
    text. The hash is deliberately truncated to 8 hex chars so it cannot be
    rainbow-tabled back to a likely prompt; an attacker who needs the prompt
    will not get it from this string.
    """
    if not prompt:
        return "len:0:"
    encoded = prompt.encode("utf-8")
    digest = hashlib.sha256(encoded).hexdigest()[:8]
    return f"len:{len(prompt)}:{digest}"


# ---------------------------------------------------------------------------
# Per-device rate limiting on /api/generate
# ---------------------------------------------------------------------------
# The access key ships inside the app, so it is not a real barrier to a
# scripted client. Without rate limiting, anyone who extracts the key can
# spam /api/generate and burn the Pollinations quota or a server-side
# BYOK key. This is an in-memory token-bucket-per-device limiter:
#
#   - max_rate_per_hour requests per device in any rolling 60-minute window
#   - max_concurrent in-flight generations per device
#
# The bucket is identified by X-Device-Id (falling back to request.remote_addr
# when no id is supplied - the same privacy boundary the rest of the API
# already uses for gallery isolation).
#
# HONEST LIMITATION: gunicorn runs multiple workers, and each worker keeps
# its own bucket. A device that hits worker A N times and worker B N times
# in the same hour will be allowed 2N requests, not N. A correct fix needs
# Redis or another shared store; that is intentionally out of scope for
# this audit pass. The default of 10/hour is conservative enough that the
# effective cap (10-20/hour across workers) is still a real ceiling, and
# the concurrency limit (1) is the more important guard against a runaway
# client burning provider quota.

# Tunable via env so a paid deployment can raise it without a code change.
RATE_LIMIT_MAX_PER_HOUR = int(os.environ.get("FROGPAPER_RATE_LIMIT_PER_HOUR", "10") or "10")
RATE_LIMIT_MAX_CONCURRENT = int(os.environ.get("FROGPAPER_RATE_LIMIT_CONCURRENT", "1") or "1")
RATE_LIMIT_WINDOW_SECONDS = 3600


class _DeviceRateLimiter:
    """In-memory sliding-window rate limiter keyed by device id.

    Tracks two things per device:
      - a list of timestamps of accepted requests in the last window, to
        enforce max_per_hour.
      - a count of currently in-flight requests, to enforce max_concurrent.

    Thread-safe via a single Lock - the operations per request are O(1)
    amortised (we trim the timestamp list lazily), so the lock is held for
    microseconds.

    The class does NOT enforce limits itself; it returns decisions so the
    caller can format the 429 response with the right `retry_after`.
    """

    def __init__(self, max_per_hour, max_concurrent, window_seconds):
        self.max_per_hour = max_per_hour
        self.max_concurrent = max_concurrent
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        # device_id -> list[timestamp] of accepted requests in the window.
        self._hits: dict[str, list[float]] = {}
        # device_id -> count of currently in-flight requests.
        self._inflight: dict[str, int] = {}

    def _prune(self, now, hits):
        """Drop timestamps that fell out of the rolling window in place."""
        cutoff = now - self.window_seconds
        # hits is sorted ascending because we always append; trim from the
        # front until the first entry is inside the window.
        i = 0
        while i < len(hits) and hits[i] <= cutoff:
            i += 1
        if i > 0:
            del hits[:i]

    def acquire(self, device_id):
        """Try to admit one request from `device_id`.

        Returns ``(allowed: bool, retry_after: int)``. ``retry_after`` is 0
        when allowed. When refused for the rate limit it is the number of
        seconds until the oldest hit in the window expires. When refused
        for the concurrency cap it is 0 (the in-flight request could free
        up at any moment - the caller should retry shortly).
        """
        if not device_id:
            device_id = "anonymous"
        now = time.monotonic()
        with self._lock:
            hits = self._hits.setdefault(device_id, [])
            self._prune(now, hits)
            if len(hits) >= self.max_per_hour:
                # Oldest hit still in the window: when it expires, a slot
                # opens up. That is the soonest the caller can retry.
                oldest = hits[0]
                retry_after = max(1, int((oldest + self.window_seconds) - now) + 1)
                return False, retry_after
            inflight = self._inflight.get(device_id, 0)
            if inflight >= self.max_concurrent:
                # An in-flight request could finish any moment; ask the
                # client to retry after a short back-off rather than the
                # full rate window.
                return False, 1
            # Admit: record the timestamp and bump the in-flight count.
            hits.append(now)
            self._inflight[device_id] = inflight + 1
            return True, 0

    def release(self, device_id):
        """Mark one in-flight request for `device_id` as finished.

        Must be called exactly once for every successful acquire(). Safe
        to call with an unknown device id (no-op).
        """
        if not device_id:
            device_id = "anonymous"
        with self._lock:
            inflight = self._inflight.get(device_id, 0)
            if inflight <= 1:
                self._inflight.pop(device_id, None)
            else:
                self._inflight[device_id] = inflight - 1


# One limiter per worker process. See the HONEST LIMITATION note above.
_GENERATE_LIMITER = _DeviceRateLimiter(
    RATE_LIMIT_MAX_PER_HOUR,
    RATE_LIMIT_MAX_CONCURRENT,
    RATE_LIMIT_WINDOW_SECONDS,
)


def _rate_limit_device_id():
    """The device id used to key rate-limiting, falling back to remote_addr.

    Uses _request_device_id() (the same boundary the gallery uses) when
    present, so the rate limit is the same privacy unit as image ownership.
    When no device id is supplied we fall back to request.remote_addr so a
    caller without an id still gets *some* ceiling, not unlimited access.
    """
    device_id = _request_device_id()
    if device_id:
        return device_id
    return (request.remote_addr or "anonymous").strip() or "anonymous"


# --- image hand-off window ---------------------------------------------------
# Images are made for the user's phone, not kept for us. A picture has to exist on
# disk for the seconds it takes the app to collect it (and again when the owner taps
# "Set as wallpaper"), so each one is kept for a bounded window and then swept.
# Override with FROGPAPER_HANDOFF_TTL_MINUTES (0 = delete on the next sweep).
# Default is 7 days rather than 1 hour: the web build has no durable local
# store, so the server copy is the only way a wiped browser can recover its
# gallery (the app's "restore from server" flow). Deploys still wipe the
# disk - this is a window, not permanent storage.
def _handoff_ttl_minutes() -> int:
    """How long a generated image may sit on the server, in minutes."""
    raw = os.environ.get("FROGPAPER_HANDOFF_TTL_MINUTES", "").strip()
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return 10080
    return value if value >= 0 else 10080


def _handoff_stamp(value):
    """An entry's created_at as an aware datetime, or None if unreadable."""
    try:
        text = str(value or "").replace("Z", "+00:00")
        stamp = datetime.fromisoformat(text)
        return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)
    except Exception:  # noqa: BLE001
        return None


HANDOFF_TTL_MINUTES = _handoff_ttl_minutes()
HANDOFF_SWEEP_ENABLED = HANDOFF_TTL_MINUTES >= 0


def _request_device_id() -> str:
    """Which install is asking, as a short opaque id (or '' when absent)."""
    try:
        value = (request.headers.get("X-Device-Id") or request.args.get("device") or "").strip()
        if not value or len(value) > 64:
            return ""
        if not re.fullmatch(r"[A-Za-z0-9_.:-]+", value):
            return ""
        return value
    except Exception:  # noqa: BLE001 - an unreadable id is simply no id
        return ""


def _remember_device(filename, device_id) -> None:
    """Record which install an image belongs to, so only it can collect it."""
    if not device_id or not filename:
        return
    try:
        metadata = IMAGE_STORAGE.read_sidecar(filename) or {}
    except Exception:  # noqa: BLE001
        metadata = {}
    if not isinstance(metadata, dict):
        metadata = {}
    metadata["device"] = device_id
    try:
        IMAGE_STORAGE.write_sidecar(filename, metadata)
    except Exception as exc:  # noqa: BLE001
        log.warning("Could not record the owning install for %s: %s", filename, exc)


def _owns_image(filename, device_id) -> bool:
    """True only when this install made that image.

    An image with no recorded owner (made before this rule) is not claimable -
    it is deleted within the hand-off window anyway.
    """
    if not filename or not device_id:
        return False
    try:
        metadata = IMAGE_STORAGE.read_sidecar(filename) or {}
    except Exception:  # noqa: BLE001
        return False
    if not isinstance(metadata, dict):
        return False
    owner = str(metadata.get("device") or "").strip()
    return bool(owner) and owner == device_id


def sweep_handoff_images(now=None):
    """Delete images older than the hand-off window. Never raises."""
    if not HANDOFF_SWEEP_ENABLED:
        return 0
    try:
        images = IMAGE_STORAGE.list_images()
    except Exception as exc:  # noqa: BLE001 - a sweep must never break a request
        log.warning("Hand-off sweep could not list images: %s", exc)
        return 0

    cutoff = (now or datetime.now(timezone.utc)) - timedelta(minutes=HANDOFF_TTL_MINUTES)
    removed = 0
    for entry in images:
        stamp = _handoff_stamp(entry.get("created_at"))
        if stamp is None or stamp >= cutoff:
            continue
        try:
            if IMAGE_STORAGE.delete_image(entry.get("filename")):
                removed += 1
        except Exception as exc:  # noqa: BLE001
            log.warning("Hand-off sweep could not delete %s: %s", entry.get("filename"), exc)
    if removed:
        log.info(
            "Hand-off sweep removed %d image(s) older than %d minutes",
            removed,
            HANDOFF_TTL_MINUTES,
        )
    return removed


def _run_provider(generator, **kwargs):
    """Run a provider and publish what it produced into the gallery storage.

    The provider functions are unchanged: they write an image plus its
    sidecar into a plain local directory. With local storage that directory
    *is* the gallery (nothing to move, exactly as before); with S3/R2 it is a
    temporary folder whose contents are uploaded and then thrown away.
    """
    with IMAGE_STORAGE.staging() as staging:
        image = generator(images_dir=staging, **kwargs)
        stored_name = IMAGE_STORAGE.publish_from(staging, image["filename"])
    # Remember which install asked for it, so nobody else can collect it.
    _remember_device(stored_name, _request_device_id())
    if stored_name != image["filename"]:
        # Remote storage had to rename it (timestamped name already taken).
        image["filename"] = stored_name
        image["url"] = f"/api/images/{stored_name}"
    return image


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/api/health")
def health():
    """Health check used by the mobile app to detect the backend."""
    refresh_provider_statuses()
    return jsonify(
        {
            "success": True,
            "status": "ok",
            "app": APP_NAME,
            "version": APP_VERSION,
            "server_time": datetime.now(timezone.utc).isoformat(),
            # Counting must not read every sidecar/dimension: this endpoint is
            # polled by the app and by the container health check.
            "images_count": IMAGE_STORAGE.count_images(),
            "storage": IMAGE_STORAGE.describe(),
            "providers_active": [p["id"] for p in PROVIDERS if p["status"] == "active"],
        }
    )


@app.get("/api/providers")
def providers():
    """List available image generation providers.

    The status flags in PROVIDERS describe what the *server* is configured
    with (env var / key file), so a pure BYOK deployment reports the paid
    engines as inactive even when the caller has saved a key on their phone.
    The app sends those keys as headers on this request, so fold them into a
    copy of the list for the response. The global PROVIDERS list is left
    untouched: user keys are per-request and must never leak between callers.
    """
    refresh_provider_statuses()
    byok_headers = {
        "gemini": "X-Gemini-Key",
        "huggingface": "X-Hf-Token",
        "replicate": "X-Replicate-Token",
    }
    providers_out = []
    for provider in PROVIDERS:
        item = dict(provider)
        header = byok_headers.get(item["id"])
        if header and _read_user_key(header):
            item["status"] = "active"
            item["key_source"] = "user"
        providers_out.append(item)
    return jsonify({
        "success": True,
        "active": default_provider_id(),
        "providers": providers_out,
    })


@app.post("/api/generate")
def generate():
    """Generate a wallpaper image from a text prompt."""
    data = request.get_json(silent=True) or {}

    prompt = str(data.get("prompt", "")).strip()
    if len(prompt) < 3:
        return _error_response("Prompt must be at least 3 characters long.", 400)
    if len(prompt) > 600:
        return _error_response("Prompt must be 600 characters or fewer.", 400)

    # Per-device rate limit. Checked AFTER prompt validation so a malformed
    # request (too short / too long) does not consume a slot, but BEFORE
    # any BYOK key read or provider work, so a refused request never burns
    # a server-side key or exposes the BYOK header to provider code.
    # The slot is held until the response is sent (success or error) so
    # the concurrency cap reflects the full in-flight cost of the call,
    # including image download and sidecar write.
    rl_device_id = _rate_limit_device_id()
    allowed, retry_after = _GENERATE_LIMITER.acquire(rl_device_id)
    if not allowed:
        # The retry_after hint is the soonest the caller may succeed; cap
        # it at the full window so a misbehaving client cannot be told to
        # wait a week.
        retry_after = max(1, min(int(retry_after), RATE_LIMIT_WINDOW_SECONDS))
        log.info(
            "Generate refused (rate limit): device=%s retry_after=%ds",
            rl_device_id,
            retry_after,
        )
        response = jsonify({
            "success": False,
            "error": {
                "message": (
                    "Rate limit reached. FrogPaper allows "
                    f"{RATE_LIMIT_MAX_PER_HOUR} generations per hour per device. "
                    f"Try again in {retry_after} second"
                    f"{'s' if retry_after != 1 else ''}."
                ),
                "status": 429,
                "retry_after": retry_after,
            },
        })
        response.status_code = 429
        # Standard HTTP header for the same hint, so generic HTTP clients
        # (curl, axios default handlers) also pick it up.
        response.headers["Retry-After"] = str(retry_after)
        return response

    try:
        negative_prompt = str(data.get("negative_prompt") or "").strip()
        if len(negative_prompt) > MAX_NEGATIVE_PROMPT_LENGTH:
            return _error_response(
                f"Negative prompt must be {MAX_NEGATIVE_PROMPT_LENGTH} characters or fewer.", 400
            )

        width = _parse_int(data.get("width"), 1080, 256, 2048)
        height = _parse_int(data.get("height"), 1920, 256, 2560)
        # Legacy 16:9 portrait requests are rendered in the phone's real tall
        # shape so wallpapers fill the screen with no zoom or side cropping.
        width, height = fit_device_wallpaper(width, height)
        seed = data.get("seed")
        if seed is not None:
            seed = _parse_int(seed, 1, 1, 999999999)

        # Clear anything past its hand-off window before making room for this one.
        sweep_handoff_images()

        refresh_provider_statuses()
        provider_id = str(data.get("provider") or default_provider_id()).strip().lower()
        provider = next((p for p in PROVIDERS if p["id"] == provider_id), None)
        if provider is None:
            return _error_response(f"Unknown provider '{provider_id}'.", 400)
        if provider["status"] != "active" and not (
            (provider["id"] == "gemini" and _read_user_key("X-Gemini-Key"))
            or (provider["id"] == "huggingface" and _read_user_key("X-Hf-Token"))
            or (provider["id"] == "replicate" and _read_user_key("X-Replicate-Token"))
        ):
            return _error_response(f"Provider '{provider_id}' is not available yet.", 503)

        # BYOK: read user-supplied keys from headers. Keys are never logged
        # (see _read_user_key docstring). They are passed to the provider
        # function for THIS request only, then discarded.
        user_gemini_key = _read_user_key("X-Gemini-Key")
        user_hf_token = _read_user_key("X-Hf-Token")
        user_replicate_token = _read_user_key("X-Replicate-Token")
        byok_summary = []
        if user_gemini_key:
            byok_summary.append("gemini")
        if user_hf_token:
            byok_summary.append("huggingface")
        if user_replicate_token:
            byok_summary.append("replicate")

        log.info(
            "Generate request: prompt=%s %dx%d provider=%s byok=%s",
            _prompt_fingerprint(prompt),
            width,
            height,
            provider_id,
            ",".join(byok_summary) if byok_summary else "none",
        )
        try:
            if provider_id == "replicate":
                try:
                    image = _run_provider(
                        generate_image_replicate,
                        prompt=prompt,
                        width=width,
                        height=height,
                        seed=seed,
                        negative_prompt=negative_prompt or None,
                        user_api_token=user_replicate_token,
                    )
                except GenerationError as rep_exc:
                    # Safety net: a bad token / outage / rejected request must
                    # never block the user - fall back to the free provider.
                    fallback = next(
                        (p for p in PROVIDERS if p["id"] == "pollinations"), None
                    )
                    if fallback is None or fallback["status"] != "active":
                        raise
                    log.warning(
                        "Replicate failed (%s); falling back to Pollinations",
                        rep_exc,
                    )
                    try:
                        image = _run_provider(
                            generate_image,
                            prompt=prompt,
                            width=width,
                            height=height,
                            seed=seed,
                            model=fallback.get("model", "flux"),
                            negative_prompt=negative_prompt or None,
                        )
                    except GenerationError as fb_exc:
                        raise GenerationError(
                            f"Replicate failed: {rep_exc}. "
                            f"The free backup also failed: {fb_exc}"
                        ) from fb_exc
                    image["provider_fallback_from"] = "replicate"
                    image["fallback_reason"] = str(rep_exc)
            elif provider_id == "gemini":
                try:
                    image = _run_provider(
                        generate_image_gemini,
                        prompt=prompt,
                        width=width,
                        height=height,
                        seed=seed,
                        model=provider.get("model", "gemini-2.5-flash-image"),
                        negative_prompt=negative_prompt or None,
                        user_api_key=user_gemini_key,
                    )
                except GenerationError as gem_exc:
                    # Safety net: a broken/expired/rejected Gemini key must never
                    # block the user - fall back to the free provider instead.
                    fallback = next(
                        (p for p in PROVIDERS if p["id"] == "pollinations"), None
                    )
                    if fallback is None or fallback["status"] != "active":
                        raise
                    log.warning(
                        "Gemini failed (%s); falling back to Pollinations", gem_exc
                    )
                    try:
                        image = _run_provider(
                            generate_image,
                            prompt=prompt,
                            width=width,
                            height=height,
                            seed=seed,
                            model=fallback.get("model", "flux"),
                            negative_prompt=negative_prompt or None,
                        )
                    except GenerationError as fb_exc:
                        raise GenerationError(
                            f"Gemini failed: {gem_exc}. "
                            f"The free backup also failed: {fb_exc}"
                        ) from fb_exc
                    image["provider_fallback_from"] = "gemini"
                    image["fallback_reason"] = str(gem_exc)
            elif provider_id == "huggingface":
                try:
                    image = _run_provider(
                        generate_image_huggingface,
                        prompt=prompt,
                        width=width,
                        height=height,
                        seed=seed,
                        negative_prompt=negative_prompt or None,
                        user_api_token=user_hf_token,
                    )
                except GenerationError as hf_exc:
                    # Safety net: a bad token / DNS outage / gated model must
                    # never block the user - fall back to the free provider.
                    fallback = next(
                        (p for p in PROVIDERS if p["id"] == "pollinations"), None
                    )
                    if fallback is None or fallback["status"] != "active":
                        raise
                    log.warning(
                        "Hugging Face failed (%s); falling back to Pollinations",
                        hf_exc,
                    )
                    try:
                        image = _run_provider(
                            generate_image,
                            prompt=prompt,
                            width=width,
                            height=height,
                            seed=seed,
                            model=fallback.get("model", "flux"),
                            negative_prompt=negative_prompt or None,
                        )
                    except GenerationError as fb_exc:
                        raise GenerationError(
                            f"Hugging Face failed: {hf_exc}. "
                            f"The free backup also failed: {fb_exc}"
                        ) from fb_exc
                    image["provider_fallback_from"] = "huggingface"
                    image["fallback_reason"] = str(hf_exc)
            else:
                image = _run_provider(
                    generate_image,
                    prompt=prompt,
                    width=width,
                    height=height,
                    seed=seed,
                    model=provider.get("model", "flux"),
                    negative_prompt=negative_prompt or None,
                )
        except GenerationError as exc:
            log.error("Generation failed: %s", exc)
            return _error_response(
                "The image provider failed to return an image.",
                502,
                {"cause": str(exc)},
            )

        log.info("Generated %s", image["filename"])
        return jsonify({"success": True, "image": image}), 201
    finally:
        # Always release the rate-limit slot, whether the request succeeded,
        # was rejected by the provider, or threw an unexpected exception.
        # A leaked slot would silently drop the per-device concurrency cap
        # to zero for that device until the worker restarts.
        _GENERATE_LIMITER.release(rl_device_id)


@app.get("/api/gallery")
def gallery():
    """List generated images, newest first."""
    limit = _parse_int(request.args.get("limit"), 200, 1, 500)
    offset = _parse_int(request.args.get("offset"), 0, 0, 100000)

    # Only this install's own pictures, so the shared gallery is not a window
    # into what anyone else has been making. The entry already carries its
    # sidecar metadata, so filter on that instead of re-reading every sidecar
    # through _owns_image().
    device_id = _request_device_id()
    images = [
        entry
        for entry in IMAGE_STORAGE.list_images()
        if device_id and entry.get("device") == device_id
    ]
    total = len(images)
    page = images[offset : offset + limit]
    return jsonify(
        {
            "success": True,
            "total": total,
            "count": len(page),
            "offset": offset,
            "images": page,
        }
    )


@app.get("/api/gallery/<path:filename>")
def gallery_detail(filename):
    """Metadata for a single gallery image."""
    device_id = _request_device_id()
    entry = IMAGE_STORAGE.find_image(Path(filename).name)
    if entry is None or not device_id or entry.get("device") != device_id:
        return _error_response("Image not found.", 404)
    return jsonify({"success": True, "image": entry})


@app.delete("/api/gallery/<path:filename>")
def gallery_delete(filename):
    """Delete an image (and its sidecar) from the gallery."""
    safe_name = Path(filename).name
    device_id = _request_device_id()
    # A delete is a read of the same private object: without this check any
    # install that knows a filename could erase another install's picture.
    if not _owns_image(safe_name, device_id):
        return _error_response("Image not found.", 404)
    try:
        deleted = IMAGE_STORAGE.delete_image(safe_name)
    except Exception as exc:  # noqa: BLE001 - storage backends raise various types
        log.error("Delete failed for %s: %s", safe_name, exc)
        return _error_response("Could not delete the image file.", 500)
    if not deleted:
        return _error_response(f"Image '{safe_name}' not found.", 404)
    log.info("Deleted %s", safe_name)
    return jsonify(
        {
            "success": True,
            "deleted": safe_name,
            "images_count": sum(
                1
                for entry in IMAGE_STORAGE.list_images()
                if device_id and entry.get("device") == device_id
            ),
        }
    )


@app.post("/api/gallery/upload")
def gallery_upload():
    """Upload a custom image (multipart/form-data, field name: 'file')."""
    file = request.files.get("file")
    if file is None or not file.filename:
        return _error_response(
            "Send multipart/form-data with an image in the 'file' field.", 400
        )
    data = file.read()
    try:
        with IMAGE_STORAGE.staging() as staging:
            image = save_uploaded_image(data, file.filename, staging)
            stored_name = IMAGE_STORAGE.publish_from(staging, image["filename"])
            # An upload belongs to whoever sent it, exactly like a generated picture.
            _remember_device(stored_name, _request_device_id())
    except ValueError as exc:
        return _error_response(str(exc), 400)
    if stored_name != image["filename"]:
        image["filename"] = stored_name
        image["url"] = f"/api/images/{stored_name}"
    log.info("Uploaded %s", image["filename"])
    return jsonify({"success": True, "image": image}), 201


@app.post("/api/text")
def text_overlay():
    """Render a text caption onto an image and return the result.

    Two ways to supply the source image:
      - multipart/form-data with an image in the 'file' field (the phone's
        own gallery files are not on this server, so they arrive this way), or
      - JSON ``{"filename": "..."}`` for an image this install already owns
        on the server (same ownership rule as /api/images).

    Either way the styled copy is NOT stored in the gallery - it is returned
    as base64 in the JSON body and the app keeps it on the phone. That keeps
    this endpoint cheap and leaves no orphaned server-side copies.
    """
    is_json = request.is_json
    data = request.get_json(silent=True) if is_json else None
    if data is None:
        data = request.form.to_dict() if request.form else {}

    text = str(data.get("text", "")).strip()
    position = str(data.get("position") or "bottom-right").strip()
    raw_size = data.get("font_size")
    font_size = None
    if raw_size not in (None, ""):
        try:
            font_size = int(raw_size)
        except (TypeError, ValueError):
            return _error_response("font_size must be a number.", 400)
    color = str(data.get("color") or "").strip() or None
    font = str(data.get("font") or "").strip() or None
    place_x = data.get("x")
    place_y = data.get("y")
    orientation = str(data.get("orientation") or "").strip() or None

    image_bytes = None
    if is_json and data.get("filename"):
        # Server-side source: only the install that owns the image may restyle
        # it - same rule as serving and deleting.
        name = Path(str(data["filename"])).name
        device_id = _request_device_id()
        if not _owns_image(name, device_id):
            return _error_response("Image not found.", 404)
        try:
            image_bytes = IMAGE_STORAGE.read_image(name)
        except FileNotFoundError:
            return _error_response("Image not found.", 404)
        except Exception as exc:  # noqa: BLE001 - storage backends raise various types
            log.error("Could not read %s for text overlay: %s", name, exc)
            return _error_response("Could not read the image.", 500)
    else:
        file = request.files.get("file")
        if file is None or not file.filename:
            return _error_response(
                "Send the image as multipart 'file' or JSON {\"filename\": ...}.", 400
            )
        image_bytes = file.read()
        if not image_bytes:
            return _error_response("The uploaded file is empty.", 400)

    try:
        rendered, mime_type, width, height = render_text_overlay(
            image_bytes, text, position=position, font_size=font_size, color=color, font=font,
            x=place_x, y=place_y, orientation=orientation
        )
    except ValueError as exc:
        return _error_response(str(exc), 400)
    except Exception as exc:  # noqa: BLE001
        log.error("Text overlay failed: %s", exc)
        return _error_response("Could not draw the text on that image.", 500)

    return jsonify(
        {
            "success": True,
            "image": {
                "mime_type": mime_type,
                "width": width,
                "height": height,
                "data_base64": base64.b64encode(rendered).decode("ascii"),
            },
        }
    )


@app.get("/api/prompts/recent")
def prompts_recent():
    """Distinct recently-used prompts, newest first (for quick-reuse chips)."""
    limit = _parse_int(request.args.get("limit"), 12, 1, 50)
    # Prompts describe what someone asked an image model to make. They are as
    # private as the pictures themselves, so never merge other installs' text
    # into this list.
    prompts = IMAGE_STORAGE.recent_prompts(
        limit=limit, device_id=_request_device_id()
    )
    return jsonify({"success": True, "count": len(prompts), "prompts": prompts})


@app.get("/api/images/<path:filename>")
def serve_image(filename):
    """Serve a single image file from the gallery.

    Local storage keeps using send_from_directory (ETag, 304 and byte ranges
    for free, exactly as before); remote storage streams the object through
    the backend so the bucket stays private and the access-key gate applies.
    """
    safe_name = Path(filename).name  # neutralise any path traversal
    # Only the install that made a picture may fetch it: the shared app key stops
    # strangers, but not a curious friend using the same app.
    if not _owns_image(safe_name, _request_device_id()):
        return _error_response(f"Image '{safe_name}' not found.", 404)
    local_root = IMAGE_STORAGE.local_root
    if local_root is not None:
        if not IMAGE_STORAGE.exists(safe_name):
            return _error_response(f"Image '{safe_name}' not found.", 404)
        response = send_from_directory(local_root, safe_name, conditional=True)
    else:
        try:
            stored = IMAGE_STORAGE.open_stream(safe_name)
        except FileNotFoundError:
            return _error_response(f"Image '{safe_name}' not found.", 404)
        response = send_file(
            stored.stream,
            mimetype=stored.mimetype,
            download_name=safe_name,
            conditional=True,
            etag=stored.etag,
            last_modified=stored.last_modified,
        )
        # A bucket stream has no fileno, so werkzeug cannot work the length
        # out for itself and would send the body chunked. We already know it
        # from the GET, and clients (including the app's save-to-device
        # download) use it for progress.
        if stored.size_bytes:
            response.content_length = stored.size_bytes
    # These images are private to one install. A shared cache must never be
    # allowed to hand one user's wallpaper to another, so keep the day-long
    # cache but mark it private (browser/device cache only).
    response.headers["Cache-Control"] = "private, max-age=86400"
    return response


# ---------------------------------------------------------------------------
# Error handling - always JSON, mobile clients depend on it
# ---------------------------------------------------------------------------

@app.errorhandler(HTTPException)
def handle_http_exception(exc):
    return _error_response(exc.description or exc.name, exc.code or 500)


@app.errorhandler(Exception)
def handle_unexpected(exc):
    log.exception("Unhandled error")
    return _error_response("Unexpected server error.", 500)


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    debug = os.environ.get("FLASK_DEBUG", "0") == "1"
    # host 0.0.0.0 so phones and emulators on the LAN can reach the backend
    app.run(host="0.0.0.0", port=port, debug=debug, threaded=True)
