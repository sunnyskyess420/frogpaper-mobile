"""
Image generation service (Pollinations.ai provider).

The service layer is framework-agnostic on purpose: it raises
GenerationError on failure and returns plain dicts, so app.py stays thin.
"""

import base64
import io
import json
import logging
import math
import os
import random
import re
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import requests

from services.storage import VALID_EXTENSIONS, LocalFileStorage

try:
    from PIL import Image, ImageFilter  # optional: metadata + enhancement
except ImportError:  # pragma: no cover
    Image = None
    ImageFilter = None

log = logging.getLogger("frogpaper.generation")

POLLINATIONS_ENDPOINT = "https://image.pollinations.ai/prompt/{prompt}"
DEFAULT_MODEL = "flux"

# Phone launchers stack app icons and the dock across the lower part of the
# home screen, so a focal point painted low disappears behind them. Every
# prompt asks for the subject centred in the frame with the bottom kept calm
# instead. Gemini sends its own prompt (it does not go through
# _compose_prompt), so it appends this sentence there too.
FOCAL_PLACEMENT_SENTENCE = (
    "Main subject and focal point centered in the middle of the image, not "
    "at the bottom, with a calm uncluttered lower area so phone home-screen "
    "icons do not cover the subject."
)

# Quality boosters appended to every Pollinations prompt. The model reacts
# strongly to style guidance, and wallpapers specifically need vertical
# composition + detail cues to look good on a phone screen.
POLLINATIONS_QUALITY_SUFFIX = (
    ". Breathtaking professional phone wallpaper, one strong clear focal "
    "point. " + FOCAL_PLACEMENT_SENTENCE + " Generous negative space, rich "
    "saturated colors with cinematic color grading, dramatic atmospheric "
    "lighting, sense of depth and scale, intricate detail, masterpiece "
    "quality, 8k, clean edges suitable for a phone home screen"
)

# Subject-aware boosters. Flux renders animals inconsistently from bare
# prompts ("frog" alone is a coin flip), so popular subjects get anatomy
# and photography cues that measurably raise the hit rate.
#
# Frogs and toads used to get ONE fixed phrase each, so every frog wallpaper
# came out as the same green tree frog. Each subject now owns a pool of
# distinct breeds; the enhancer picks one per generation (deterministically
# when the request carries a seed) so the same prompt yields different frogs.
_FROG_POOL = (
    {
        "name": "red-eyed tree frog",
        "phrase": (
            "a red-eyed tree frog with vivid lime-green skin, orange toes, "
            "cobalt-blue flanks striped with cream and huge crimson eyes, "
            "clinging to a rain-wet leaf, professional wildlife macro "
            "photography, correct anatomy"
        ),
    },
    {
        "name": "blue poison dart frog",
        "phrase": (
            "a blue poison dart frog with electric-blue skin speckled with "
            "black, tiny glossy body, perched on a mossy stone, professional "
            "wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "yellow-banded poison dart frog",
        "phrase": (
            "a yellow-banded poison dart frog with bright lemon-yellow skin "
            "crossed by bold black bands, small glossy body, resting on a "
            "dark jungle leaf, professional wildlife macro photography, "
            "correct anatomy"
        ),
    },
    {
        "name": "strawberry poison dart frog",
        "phrase": (
            "a strawberry poison dart frog with a tomato-red back, blue "
            "speckled legs and a tiny round body, climbing a wet bromeliad, "
            "professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "American bullfrog",
        "phrase": (
            "an American bullfrog with a massive olive-green body, smooth wet "
            "skin, a heavy fold behind each eye and a large round tympanum, "
            "half-submerged in a pond, professional wildlife macro "
            "photography, correct anatomy"
        ),
    },
    {
        "name": "African bullfrog",
        "phrase": (
            "an African bullfrog with a huge stout olive-brown body, pale "
            "cream belly and thick muscular limbs, sitting heavily on damp "
            "soil, professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "glass frog",
        "phrase": (
            "a glass frog with translucent lime-green skin showing its tiny "
            "heart and organs, delicate slender limbs, perched on a "
            "dew-covered fern, professional wildlife macro photography, "
            "correct anatomy"
        ),
    },
    {
        "name": "tomato frog",
        "phrase": (
            "a tomato frog with a plump round bright orange-red body and "
            "short stubby limbs, sitting on a rain-soaked forest-floor leaf, "
            "professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "White's tree frog",
        "phrase": (
            "a White's tree frog with plump powder-blue to pale-green skin, a "
            "wide friendly mouth and large golden eyes, resting on a broad "
            "leaf, professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "Vietnamese mossy frog",
        "phrase": (
            "a Vietnamese mossy frog with warty moss-green skin covered in "
            "dark spikes and ridges, camouflaged like a clump of moss, "
            "gripping a wet branch, professional wildlife macro photography, "
            "correct anatomy"
        ),
    },
    {
        "name": "Amazon milk frog",
        "phrase": (
            "an Amazon milk frog with blue-grey skin and bold white banding, "
            "large round eyes and a plump body, on a jungle branch, "
            "professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "ornate horned frog",
        "phrase": (
            "an ornate horned frog with a wide gaping mouth, lime-green body "
            "patterned with orange and dark markings and fleshy horn-like eye "
            "ridges, sitting in leaf litter, professional wildlife macro "
            "photography, correct anatomy"
        ),
    },
    {
        "name": "Malayan leaf frog",
        "phrase": (
            "a Malayan leaf frog with a sharply pointed snout and a "
            "leaf-shaped brown-green camouflage body, pressed flat against a "
            "dead leaf, professional wildlife macro photography, correct "
            "anatomy"
        ),
    },
    {
        "name": "Wallace's flying frog",
        "phrase": (
            "Wallace's flying frog with emerald-green skin, black webbed "
            "feet, an orange belly and huge gold-rimmed eyes, gliding between "
            "rainforest branches, professional wildlife macro photography, "
            "correct anatomy"
        ),
    },
    {
        "name": "spring peeper",
        "phrase": (
            "a spring peeper with a tiny tan-and-pink body and a dark X "
            "marking on its back, perched on a reed, professional wildlife "
            "macro photography, correct anatomy"
        ),
    },
    {
        "name": "golden toad",
        "phrase": (
            "a golden toad with glossy brilliant orange-gold skin and slender "
            "limbs, sitting on damp moss, professional wildlife macro "
            "photography, correct anatomy"
        ),
    },
    {
        "name": "goliath frog",
        "phrase": (
            "a goliath frog, the world's largest, with dark green-brown warty "
            "skin and enormous muscular hind legs, crouched beside a "
            "rainforest stream, professional wildlife macro photography, "
            "correct anatomy"
        ),
    },
)
_TOAD_POOL = (
    {
        "name": "cane toad",
        "phrase": (
            "a cane toad with dry warty brown-grey skin, prominent poison "
            "glands behind the head and a stout body, sitting on damp ground, "
            "professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "fire-bellied toad",
        "phrase": (
            "a fire-bellied toad with a warty green-and-black mottled back "
            "and a vivid orange-red belly, small nimble body, on a wet stone, "
            "professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "spadefoot toad",
        "phrase": (
            "a spadefoot toad with smooth olive-green skin, big golden eyes "
            "and a small spade-shaped digging foot, half-buried in sandy "
            "soil, professional wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "natterjack toad",
        "phrase": (
            "a natterjack toad with olive-brown warty skin, a thin yellow "
            "dorsal stripe and short limbs, on sandy heathland, professional "
            "wildlife macro photography, correct anatomy"
        ),
    },
    {
        "name": "desert rain frog",
        "phrase": (
            "a desert rain frog with a plump round body, short stubby legs, "
            "pale sandy-ochre skin and a wide squeaky expression, sitting on "
            "coastal sand, professional wildlife macro photography, correct "
            "anatomy"
        ),
    },
)

# Species-neutral cues for prompts that already name a species: correct
# anatomy + photography guidance without forcing a different breed.
_GENERIC_FROG_CUES = (
    "correct amphibian anatomy and natural skin texture, professional "
    "wildlife macro photography, generous fine detail, correct anatomy"
)


def _normalize_words(text: str) -> str:
    """Lowercase and flatten hyphens/underscores so 'red-eyed' == 'red eyed'."""
    return re.sub(r"[\s\-_]+", " ", text.lower()).strip()


def _word_match(text: str, word: str) -> bool:
    """Whole-word match, plural-tolerant ('frog', 'frogs'), never substring
    ('cat' must not fire inside 'cathedral' or 'category')."""
    return re.search(rf"\b{re.escape(word)}s?\b", text) is not None


# Once a prompt names a breed or a recognizable frog/toad category, the
# enhancer must not swap in a different random species. Pool names are
# registered automatically (normalized) so this list cannot drift from the
# pools. Some cues ("bullfrog", "peeper", "natterjack") do not contain the
# standalone word frog/toad, so a hit here also counts as the subject.
_NAMED_SPECIES_CUES = tuple(
    _normalize_words(breed["name"]) for breed in _FROG_POOL + _TOAD_POOL
) + (
    "tree frog", "treefrog", "dart frog", "poison frog", "poison dart frog",
    "arrow frog", "bullfrog", "bull frog", "horned frog", "pacman frog",
    "leaf frog", "flying frog", "mossy frog", "milk frog", "glass frog",
    "tomato frog", "goliath frog", "spring peeper", "peeper", "golden toad",
    "cane toad", "fire bellied toad", "spadefoot", "spadefoot toad",
    "spade foot toad", "natterjack", "natterjack toad", "desert rain frog",
)

_GENERIC_ANIMAL_WORDS = (
    "cat", "kitten", "dog", "puppy", "fox", "owl", "wolf", "deer",
    "horse", "bird", "tiger", "lion", "panda", "rabbit", "bunny",
    "whale", "turtle", "fish", "koi", "dragon", "axolotl",
)


def _names_known_species(prompt_text: str) -> bool:
    """True when the prompt already names a frog/toad species.

    Such prompts must never be overridden with a different random breed.
    """
    return any(_word_match(prompt_text, cue) for cue in _NAMED_SPECIES_CUES)


def _breed_for(prompt_text: str, seed):
    """Pick a breed entry for the frog/toad in `prompt_text`, or None.

    Returns None when the prompt names no frog/toad at all, or when it already
    names a species (the user's own choice is never overridden). Otherwise
    returns the chosen pool dict (``name`` + ``phrase``). Random per request
    when `seed` is None; deterministic when a seed is given, using a private
    RNG so the module-level random state is never seeded or disturbed.
    """
    if _names_known_species(prompt_text):
        return None
    is_frog = _word_match(prompt_text, "frog")
    is_toad = _word_match(prompt_text, "toad")
    if not (is_frog or is_toad):
        return None
    if is_frog and is_toad:
        pool = _FROG_POOL + _TOAD_POOL
    elif is_frog:
        pool = _FROG_POOL
    else:
        pool = _TOAD_POOL
    rng = random.Random(seed) if seed is not None else random.Random()
    return rng.choice(pool)


def _subject_enhancer(prompt: str, seed=None) -> str:
    """Extra subject-specific phrases appended after the user's prompt.

    Frog/toad prompts draw a different breed from the pools unless the prompt
    already names a species. The pick follows `seed` when one is supplied, so
    the app's "same seed + same prompt = same image" promise still holds.
    """
    text = _normalize_words(prompt)
    if _names_known_species(text):
        return f", {_GENERIC_FROG_CUES}"
    breed = _breed_for(text, seed)
    if breed is not None:
        return f", {breed['phrase']}"
    if any(_word_match(text, word) for word in _GENERIC_ANIMAL_WORDS):
        return (
            ", adorable healthy animal with expressive eyes and correct "
            "anatomy, professional wildlife photography"
        )
    return ""


# Bare animal words a breed may stand in for. Only these exact words (never
# 'bullfrog', 'tree frog', ... - those are species names and reach this code
# only as protected prompts anyway).
_BARE_ANIMAL_RE = re.compile(r"\b(frog|frogs|toad|toads)\b", re.IGNORECASE)


def _substitute_breed_name(prompt: str, breed_name: str) -> str:
    """Swap the FIRST bare frog/toad word in `prompt` for `breed_name`.

        'a cute frog sitting on a lilypad'
            -> 'a cute tomato frog sitting on a lilypad'

    The plural form and the original capitalisation are preserved ('Frogs' ->
    'Tomato frogs'); later occurrences are left alone, so a prompt that
    contrasts two frogs keeps its meaning. Callers reach this only for
    prompts that name no species (see _breed_for), so a species the user
    typed is never rewritten.
    """
    def replace(match):
        word = match.group(0)
        name = breed_name + ("s" if word.lower().endswith("s") else "")
        if word[0].isupper():
            name = name[0].upper() + name[1:]
        return name

    return _BARE_ANIMAL_RE.sub(replace, prompt, count=1)


def _compose_prompt(prompt: str, seed) -> str:
    """The exact text handed to an image provider for `prompt`.

    Normally ``<prompt><subject enhancer><quality suffix>``. When a frog/toad
    breed was picked the breed's descriptive phrase LEADS the prompt and the
    breed's short name replaces the first bare animal word in the user's own
    sentence, because the model weights the opening words far more strongly
    than a clause buried before the long quality suffix:

        'a cute frog sitting on a lilypad'
            -> 'a tomato frog with a plump round bright orange-red body ...,
                a cute tomato frog sitting on a lilypad. Breathtaking ...'

    Prompts without a breed (no frog/toad, a named species, a different
    subject) compose exactly as before.
    """
    breed = _breed_for(_normalize_words(prompt), seed)
    if breed is not None:
        subject = _substitute_breed_name(prompt, breed["name"])
        return f"{breed['phrase']}, {subject}{POLLINATIONS_QUALITY_SUFFIX}"
    return (
        f"{prompt}{_subject_enhancer(prompt, seed=seed)}"
        f"{POLLINATIONS_QUALITY_SUFFIX}"
    )

# --- Google Gemini ("nano banana" image model) -----------------------------
GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
GEMINI_IMAGE_MODEL = "gemini-2.5-flash-image"
# Google retires image model names now and then (the 2.0 preview image
# model and even gemini-2.5-flash-image-preview were gone by Sept 2026),
# so instead of guessing names the backend ASKS Google which image
# models this key can actually see (ListModels) and works through that
# list. This static chain is only the fallback used when the model
# listing cannot be fetched - it holds the names verified live on
# 2026-09-10 (each answered 429 quota, i.e. they exist, unlike the
# retired names that answer 404).
GEMINI_IMAGE_MODEL_FALLBACKS = ["gemini-3-pro-image", "gemini-3-pro-image-preview"]
GEMINI_KEY_FILE = Path(__file__).resolve().parent.parent / "gemini_api_key.txt"
GEMINI_REQUEST_TIMEOUT = (10, 180)
GEMINI_LIST_TIMEOUT = (10, 30)
GEMINI_MODEL_CACHE_TTL = 600

# Discovered image-model names, cached for GEMINI_MODEL_CACHE_TTL seconds
# so each wallpaper generation does not re-list every time.
_GEMINI_MODEL_CACHE = {"at": 0.0, "models": None}

# Aspect ratios Gemini 2.5 Flash Image supports (name, width/height value).
_ASPECT_RATIOS = [
    ("21:9", 21 / 9),
    ("16:9", 16 / 9),
    ("3:2", 3 / 2),
    ("4:3", 4 / 3),
    ("1:1", 1.0),
    ("3:4", 3 / 4),
    ("2:3", 2 / 3),
    ("9:16", 9 / 16),
]


def read_gemini_api_key():
    """Gemini API key from the env var, or backend/gemini_api_key.txt."""
    env_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if env_key:
        return env_key
    try:
        if GEMINI_KEY_FILE.is_file():
            key = GEMINI_KEY_FILE.read_text(encoding="utf-8").strip()
            if key:
                return key
    except OSError:
        pass
    return None


def gemini_configured():
    """True when a Gemini API key is available."""
    return bool(read_gemini_api_key())


# --- Hugging Face Inference (full-quality FLUX.1 models) -------------------
# HF retired its in-house FLUX hosting: hf-inference answers HTTP 410
# "deprecated". FLUX now runs through partner providers on the HF router;
# fal-ai serves both models and was verified 2026-09 with real renders made
# by a fine-grained hf_ token. The router URL is the provider prefix plus
# fal's own model path, width/height travel inside image_size, and the reply
# is JSON with images[0].url (bytes hosted on fal.media) we download after.
HF_FAL_URL = "https://router.huggingface.co/fal-ai/{model_path}"
# Best model first; schnell is the automatic fallback when dev is gated or
# unavailable. (num_inference_steps differs per model.)
HF_IMAGE_MODELS = [
    # (hf model id for logs/errors, fal-ai path on the router, steps)
    ("black-forest-labs/FLUX.1-dev", "fal-ai/flux/dev", 28),
    ("black-forest-labs/FLUX.1-schnell", "fal-ai/flux/schnell", 4),
]
HF_TOKEN_FILE = Path(__file__).resolve().parent.parent / "huggingface_token.txt"
HF_REQUEST_TIMEOUT = (10, 180)
# FLUX renders on grids of 32 pixels. We request the biggest canvas that fits
# this budget and let _enhance_resolution upscale to the exact requested size.
HF_MAX_CANVAS_SIDE = 1280


# --- Replicate (paid FLUX renders, ~$0.003-0.025 per picture) -------------
REPLICATE_API_BASE = "https://api.replicate.com/v1"
# Best value first: FLUX.1-dev is the same engine the frog tests loved
# (~$0.025 per picture); schnell is the ultra-cheap automatic fallback
# (~$0.003 per picture).
REPLICATE_IMAGE_MODELS = [
    "black-forest-labs/flux-dev",
    "black-forest-labs/flux-schnell",
]
REPLICATE_TOKEN_FILE = (
    Path(__file__).resolve().parent.parent / "replicate_api_token.txt"
)
REPLICATE_REQUEST_TIMEOUT = (10, 60)
REPLICATE_DOWNLOAD_TIMEOUT = (10, 120)
REPLICATE_POLL_INTERVAL = 2.0
REPLICATE_POLL_LIMIT = 75  # ~150 s max wait for a finished render
# Aspect ratios FLUX models accept on Replicate. Live-verified from the
# flux-dev openapi schema on 2026-09-10: the model accepts all 11 values,
# including the tall 9:21 that matches modern phone screens.
_REPLICATE_RATIOS = [
    ("16:9", 16 / 9),
    ("3:2", 3 / 2),
    ("4:3", 4 / 3),
    ("5:4", 5 / 4),
    ("1:1", 1.0),
    ("4:5", 4 / 5),
    ("3:4", 3 / 4),
    ("2:3", 2 / 3),
    ("9:16", 9 / 16),
    ("9:21", 9 / 21),
]


def read_replicate_api_token():
    """Replicate token from env vars, or backend/replicate_api_token.txt."""
    for env_name in ("REPLICATE_API_TOKEN", "REPLICATE_TOKEN"):
        env_key = (os.environ.get(env_name) or "").strip()
        if env_key:
            return env_key
    try:
        if REPLICATE_TOKEN_FILE.is_file():
            token = REPLICATE_TOKEN_FILE.read_text(encoding="utf-8").strip()
            if token:
                return token
    except OSError:
        pass
    return None


def replicate_configured():
    """True when a Replicate API token is available."""
    return bool(read_replicate_api_token())


def read_huggingface_token():
    """Hugging Face token from env vars, or backend/huggingface_token.txt."""
    for env_name in ("HF_TOKEN", "HUGGINGFACE_TOKEN"):
        env_key = (os.environ.get(env_name) or "").strip()
        if env_key:
            return env_key
    try:
        if HF_TOKEN_FILE.is_file():
            token = HF_TOKEN_FILE.read_text(encoding="utf-8").strip()
            if token:
                return token
    except OSError:
        pass
    return None


def huggingface_configured():
    """True when a Hugging Face token is available."""
    return bool(read_huggingface_token())


def default_provider_id():
    """Best available provider: paid Replicate first, then HF/Gemini.

    When no server-side keys are configured (the recommended BYOK setup),
    this returns 'pollinations' so the app still works for users who
    haven't pasted their own keys yet. Users with their own keys should
    pick the specific provider in the Generate screen.
    """
    if replicate_configured():
        return "replicate"
    if huggingface_configured():
        return "huggingface"
    if gemini_configured():
        return "gemini"
    return "pollinations"


def refresh_provider_statuses():
    """Re-evaluate key-file-dependent provider statuses (in place).

    PROVIDERS is built once at import time; if the user adds or removes a
    key file while the backend is running, the status flags would go stale
    and /api/generate would reject a now-configured provider. Called before
    every provider-listing / generation request.
    """
    for provider in PROVIDERS:
        if provider["id"] == "replicate":
            provider["status"] = (
                "active" if replicate_configured() else "inactive"
            )
        elif provider["id"] == "gemini":
            provider["status"] = "active" if gemini_configured() else "inactive"
        elif provider["id"] == "huggingface":
            provider["status"] = (
                "active" if huggingface_configured() else "inactive"
            )


def _aspect_ratio_for(width, height):
    """Snap a width/height pair to the nearest ratio Gemini supports."""
    target = math.log(max(width, 1) / max(height, 1))
    return min(_ASPECT_RATIOS, key=lambda item: abs(math.log(item[1]) - target))[0]


# Modern phone panels are ~18.5:9 to 20:9 tall, but the app's legacy default
# canvas is 16:9 (1080x1920). Android fills the taller screen by zooming and
# cropping the wallpaper, which the user experienced as "pictures are zoomed
# in". Rendering at the phone's real shape removes that zoom entirely.
TALL_PHONE_RATIO = 2220 / 1080      # Galaxy S9 FHD+ panel shape (18.5:9)
LEGACY_PORTRAIT_MAX_RATIO = 1.875   # anything squarer than/equal to 16:9


def fit_device_wallpaper(width, height):
    """Retarget legacy 16:9 portrait requests to a tall-phone canvas.

    1080x1920 -> 1080x2220 (same width, screen-true height). Landscape,
    square and already-tall requests pass through untouched. The extra
    height costs nothing: FLUX just paints a taller canvas and the
    existing cover-crop enhancer trims to the exact size.
    """
    if height > width and height / width <= LEGACY_PORTRAIT_MAX_RATIO:
        new_height = round(width * TALL_PHONE_RATIO)
        log.info(
            "Legacy 16:9 portrait %dx%d -> rendering %dx%d (tall phone shape)",
            width, height, width, new_height,
        )
        return width, new_height
    return width, height


PROVIDERS = [
    {
        "id": "replicate",
        "name": "Replicate FLUX (paid)",
        "model": "black-forest-labs/flux-dev",
        "status": "active" if replicate_configured() else "inactive",
        "requires_api_key": True,
        "byok_supported": True,
        "byok_header": "X-Replicate-Token",
        "byok_hint": "Get a token at replicate.com/accounts (starts with 'r8_').",
        "max_side": 2048,
        "description": (
            "The full-quality FLUX.1 engine via a paid Replicate account "
            "(about 2.5 cents per wallpaper). Bring your own token."
        ),
    },
    {
        "id": "gemini",
        "name": "Google Gemini (Nano Banana)",
        "model": GEMINI_IMAGE_MODEL,
        "status": "active" if gemini_configured() else "inactive",
        "requires_api_key": True,
        "byok_supported": True,
        "byok_header": "X-Gemini-Key",
        "byok_hint": "Get a key at aistudio.google.com/apikey (starts with 'AQ' or 'AIza').",
        "max_side": 2048,
        "description": (
            "Google's top image model - sharp, detailed wallpapers. "
            "Free daily generations with your own API key."
        ),
    },
    {
        "id": "huggingface",
        "name": "Hugging Face FLUX",
        "model": "black-forest-labs/FLUX.1-dev",
        "status": "active" if huggingface_configured() else "inactive",
        "requires_api_key": True,
        "byok_supported": True,
        "byok_header": "X-Hf-Token",
        "byok_hint": "Get a token at huggingface.co/settings/tokens (starts with 'hf_').",
        "max_side": 2048,
        "description": (
            "The full-quality FLUX.1 image model via Hugging Face - richer "
            "light and detail than the free tier. Uses free monthly credits "
            "with your own access token (hf_...)."
        ),
    },
    {
        "id": "pollinations",
        "name": "Pollinations.ai",
        "model": DEFAULT_MODEL,
        "status": "active",
        "requires_api_key": False,
        "byok_supported": False,
        "byok_header": None,
        "byok_hint": None,
        "max_side": 2048,
        "description": "Free text-to-image generation (Flux model), no API key required.",
    },
]

# (connect timeout, read timeout) - first generations can be slow
REQUEST_TIMEOUT = (10, 120)
MAX_RETRIES = 3
RETRY_BACKOFF_SECONDS = 2.0
USER_AGENT = "FrogPaper/1.7 (mobile app backend)"
MAX_NEGATIVE_PROMPT_LENGTH = 2000
# Providers without a real negative parameter get the list appended as soft
# guidance text. A mode's negative list is up to ~2,000 characters, which would
# swamp the prompt, so only a leading slice is appended - cut back to a comma so
# no term is half-written.
MAX_SOFT_NEGATIVE_LENGTH = 400

def _soft_negative(negative_prompt: str, limit: int = MAX_SOFT_NEGATIVE_LENGTH) -> str:
    """Trim a long negative list for providers that only take it as text."""
    text = (negative_prompt or "").strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    if "," in cut:
        cut = cut[: cut.rfind(",")]
    return cut.strip().rstrip(",")



class GenerationError(Exception):
    """Raised when the provider cannot produce an image."""


def _extension_for(content_type: str) -> str:
    content_type = (content_type or "").split(";")[0].strip().lower()
    if content_type == "image/png":
        return ".png"
    if content_type == "image/webp":
        return ".webp"
    return ".jpg"  # pollinations usually returns jpeg


def _sidecar_path(image_path: Path) -> Path:
    """Sidecar metadata file for an image (same name, .json extension)."""
    return image_path.with_suffix(".json")


def _write_sidecar(image_path: Path, extra: dict):
    """Persist generation metadata next to the image (best-effort)."""
    try:
        _sidecar_path(image_path).write_text(
            json.dumps(extra, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    except OSError as exc:  # noqa: BLE001 - metadata must never break saving
        log.warning("Could not write sidecar for %s: %s", image_path.name, exc)


def delete_sidecar(images_dir, filename):
    """Remove the sidecar file for an image, if any (best-effort)."""
    sidecar = _sidecar_path(Path(images_dir) / Path(filename).name)
    try:
        if sidecar.is_file():
            sidecar.unlink()
    except OSError as exc:  # noqa: BLE001
        log.warning("Could not delete sidecar for %s: %s", sidecar.name, exc)


_SLUG_MAX_WORDS = 6
_SLUG_MAX_LEN = 40
# Words skipped at the start of a slug so it leads with something descriptive
# ("a serene frog..." -> "serene-frog-...").
_SLUG_STOPWORDS = {"a", "an", "the", "of", "with", "in", "on", "at", "to", "for"}


def slugify_prompt(text, max_words: int = _SLUG_MAX_WORDS, max_len: int = _SLUG_MAX_LEN) -> str:
    """A short, filename-safe slug built from a prompt.

    Lower-cases, strips accents, keeps [a-z0-9] runs joined by dashes, drops a
    leading article, and caps the length. Returns "" when there is nothing
    usable, so callers fall back to the plain provider_timestamp name.
    """
    if not text:
        return ""
    normalized = unicodedata.normalize("NFKD", str(text))
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii").lower()
    words = re.findall(r"[a-z0-9]+", ascii_text)
    while words and words[0] in _SLUG_STOPWORDS:
        words.pop(0)
    slug = "-".join(words[:max_words])
    if len(slug) > max_len:
        slug = slug[:max_len].rstrip("-")
    return slug


def _save_image(
    data: bytes,
    images_dir: Path,
    extension: str,
    provider: str = "pollinations",
    prompt: str = None,
) -> str:
    """Write bytes to the gallery dir with a unique, *searchable* filename.

    Shape: ``{provider}_{YYYYMMDD-HHMMSS}_{prompt-slug}{ext}`` - or the old
    ``{provider}_{YYYYMMDD-HHMMSS}{ext}`` when there is no prompt. The provider
    prefix stays first (the storage classifier keys off it) and the slug makes a
    file recognisable - and searchable - by what it depicts.
    """
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    slug = slugify_prompt(prompt)
    base = f"{provider}_{stamp}_{slug}" if slug else f"{provider}_{stamp}"
    candidate = f"{base}{extension}"
    counter = 1
    while (images_dir / candidate).exists():
        candidate = f"{base}-{counter}{extension}"
        counter += 1
    (images_dir / candidate).write_bytes(data)
    return candidate


def _read_dimensions(data: bytes):
    """Best-effort dimensions from image bytes (returns None if PIL missing)."""
    if Image is None:
        return None
    try:
        with Image.open(io.BytesIO(data)) as img:
            return {"width": img.width, "height": img.height}
    except Exception:  # noqa: BLE001 - metadata is best-effort only
        return None


def _enhance_resolution(data: bytes, width: int, height: int):
    """Upscale + sharpen when the provider returns less than requested.

    The free Pollinations tier caps every image at 576x1024 no matter what
    size is requested (verified 2026-09: flux and turbo both capped), so a
    phone stretches that tiny image across a 1080p+ screen and everything
    looks blurry. A Lanczos upscale with a mild unsharp mask brings it to
    full wallpaper size with far better perceived detail.

    Returns {"data", "extension", "upscaled_from"} or None when no
    enhancement is needed (provider honored the size, or PIL is missing).
    Enhancement must never break saving, so any failure returns None.
    """
    if Image is None or ImageFilter is None:
        return None
    try:
        with Image.open(io.BytesIO(data)) as img:
            ret_w, ret_h = img.size
            if ret_w >= width and ret_h >= height:
                return None  # provider delivered full size - leave untouched
            img = img.convert("RGB")
            # Pollinations stamps a "pollinations.ai" badge in the top-right
            # and bottom-right corners of anonymous-tier images even with
            # nologo=true (verified 2026-09). Trim those margins before
            # upscaling - the cover-scale below restores the exact requested
            # size, so the crop costs nothing in final resolution.
            img = img.crop(
                (0, int(ret_h * 0.07), ret_w, ret_h - int(ret_h * 0.065))
            )
            ret_w, ret_h = img.size
            # Cover-scale so both dimensions reach the request, then
            # center-crop to exactly width x height (no distortion, no
            # letterboxing - matches how Android fits wallpapers).
            factor = max(width / ret_w, height / ret_h)
            new_w = max(width, round(ret_w * factor))
            new_h = max(height, round(ret_h * factor))
            upscaled = img.resize((new_w, new_h), Image.LANCZOS)
            left = (new_w - width) // 2
            top = (new_h - height) // 2
            enhanced = upscaled.crop((left, top, left + width, top + height))
            enhanced = enhanced.filter(
                ImageFilter.UnsharpMask(radius=1.6, percent=120, threshold=2)
            )
            buf = io.BytesIO()
            enhanced.save(buf, format="JPEG", quality=92, optimize=True)
            return {
                "data": buf.getvalue(),
                "extension": ".jpg",
                "upscaled_from": f"{ret_w}x{ret_h}",
            }
    except Exception as exc:  # noqa: BLE001 - metadata-grade best effort
        log.warning("Resolution enhancement skipped: %s", exc)
        return None


def generate_image(
    prompt,
    width=1080,
    height=1920,
    seed=None,
    model=DEFAULT_MODEL,
    images_dir=None,
    retries=MAX_RETRIES,
    negative_prompt=None,
):
    """Call Pollinations.ai and persist the result. Returns image metadata dict."""
    if images_dir is None:
        raise GenerationError("images_dir is required")
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    # Flux has no true negative-prompt parameter; we append it as soft
    # guidance text and document that limitation in the API docs.
    # Quality suffix tunes every request toward wallpaper-grade output.
    # The seed is chosen first so the subject pick is deterministic for a
    # given seed (same seed + same prompt -> same frog breed).
    seed = seed or random.randint(1, 999_999_999)
    effective_prompt = _compose_prompt(prompt, seed)
    if negative_prompt:
        effective_prompt = f"{effective_prompt} Avoid: {_soft_negative(negative_prompt)}."

    url = POLLINATIONS_ENDPOINT.format(prompt=quote(effective_prompt, safe=""))
    params = {
        "width": width,
        "height": height,
        "seed": seed,
        "model": model,
        "nologo": "true",
    }

    last_error = None
    last_status = None
    for attempt in range(1, retries + 1):
        try:
            log.info(
                "Pollinations attempt %d/%d (%dx%d, seed=%d)",
                attempt,
                retries,
                width,
                height,
                seed,
            )
            response = requests.get(
                url,
                params=params,
                timeout=REQUEST_TIMEOUT,
                headers={"User-Agent": USER_AGENT},
            )

            content_type = response.headers.get("Content-Type", "")
            if response.status_code == 200 and content_type.startswith("image/"):
                data = response.content
                if len(data) < 1024:
                    raise GenerationError("Provider returned a suspiciously small payload.")
                extension = _extension_for(content_type)
                enhancement = _enhance_resolution(data, width, height)
                upscale_note = None
                if enhancement is not None:
                    data = enhancement["data"]
                    extension = enhancement["extension"]
                    upscale_note = enhancement["upscaled_from"]
                    log.info(
                        "Provider returned %s - enhanced to %dx%d",
                        upscale_note, width, height,
                    )
                filename = _save_image(data, images_dir, extension, prompt=prompt)
                dimensions = _read_dimensions(data) or {}
                saved_path = images_dir / filename
                stat = saved_path.stat()
                _write_sidecar(
                    saved_path,
                    {
                        "provider": "pollinations",
                        "model": model,
                        "prompt": prompt,
                        "negative_prompt": negative_prompt or None,
                        "seed": seed,
                        "requested_width": width,
                        "requested_height": height,
                        "upscaled_from": upscale_note,
                    },
                )
                return {
                    "filename": filename,
                    "url": f"/api/images/{filename}",
                    "provider": "pollinations",
                    "model": model,
                    "source": "generated",
                    "prompt": prompt,
                    "negative_prompt": negative_prompt or None,
                    "seed": seed,
                    "width": dimensions.get("width", width),
                    "height": dimensions.get("height", height),
                    "size_bytes": stat.st_size,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }

            last_status = response.status_code
            last_error = GenerationError(
                f"Provider returned HTTP {response.status_code} "
                f"({content_type or 'unknown content type'})."
            )
        except requests.RequestException as exc:
            last_status = None
            last_error = GenerationError(f"Network error talking to the provider: {exc}")
        except GenerationError as exc:
            last_status = None
            last_error = exc

        if attempt < retries:
            pause = RETRY_BACKOFF_SECONDS * attempt
            # 402/429 are quota answers, not transient errors: the free tier
            # refills on a window, so backing off for seconds only burns the
            # retries. Wait long enough for a window to plausibly reset - the
            # sleeps still fit inside the app's ~180s generate timeout because
            # these responses come back immediately.
            if last_status in (402, 429):
                pause = max(pause, 20.0 * attempt)
            log.warning("Attempt %d failed (%s); retrying in %.1fs", attempt, last_error, pause)
            time.sleep(pause)

    raise last_error


def _gemini_image_configs(aspect_ratio):
    """Request configs to try, best first (2K detail -> ratio only -> plain)."""
    return [
        {"imageConfig": {"aspectRatio": aspect_ratio, "imageSize": "2K"}},
        {"imageConfig": {"aspectRatio": aspect_ratio}},
        {},
    ]


def _image_models_from_page(payload):
    """Image-capable model names from one ListModels page.

    A model counts when it supports generateContent (the call we make) and
    its name says "image". Embedding/TTS/live models never qualify even
    when their names mention other media types.
    """
    names = []
    for item in payload.get("models") or []:
        name = (item.get("name") or "").rsplit("/", 1)[-1]
        methods = item.get("supportedGenerationMethods") or []
        lowered = name.lower()
        if "generateContent" not in methods:
            continue
        if "image" not in lowered:
            continue
        if any(bad in lowered for bad in ("embedding", "tts", "audio")):
            continue
        names.append(name)
    return names


def _order_image_models(models):
    """Known-good names first, then the rest newest-looking first."""
    priority = ["gemini-3-pro-image", "gemini-2.5-flash-image"]
    ordered = [m for m in priority if m in models]
    ordered += sorted((m for m in models if m not in priority), reverse=True)
    if ordered:
        log.info(
            "Gemini image models this key can use: %s", ", ".join(ordered)
        )
    else:
        log.warning(
            "Gemini listed zero image models for this key - Google may not "
            "have granted image generation to this account yet."
        )
    return ordered


def _fetch_gemini_image_models(api_key):
    """Ask Google which image models this key can use (ListModels).

    Returns a list of model names, or None when the listing itself could
    not be fetched (network trouble or a rejected request) - callers then
    fall back to the built-in static chain.
    """
    names = []
    page_token = None
    for _page in range(4):
        params = {"pageSize": 1000}
        if page_token:
            params["pageToken"] = page_token
        try:
            response = requests.get(
                GEMINI_API_BASE,
                params=params,
                timeout=GEMINI_LIST_TIMEOUT,
                headers={"x-goog-api-key": api_key, "User-Agent": USER_AGENT},
            )
        except requests.RequestException as exc:
            log.warning(
                "Gemini model listing unreachable (%s) - using built-in "
                "model list", exc,
            )
            return None
        if response.status_code != 200:
            log.warning(
                "Gemini model listing failed (HTTP %s) - using built-in "
                "model list", response.status_code,
            )
            return None
        payload = response.json()
        names.extend(_image_models_from_page(payload))
        page_token = payload.get("nextPageToken")
        if not page_token:
            break
    return names


def _gemini_model_candidates(api_key, primary):
    """Ordered model chain: primary, then everything this key can see."""
    now = time.time()
    cached = _GEMINI_MODEL_CACHE["models"]
    if cached is not None and now - _GEMINI_MODEL_CACHE["at"] < GEMINI_MODEL_CACHE_TTL:
        available = cached
    else:
        available = _fetch_gemini_image_models(api_key)
        if available is not None:
            available = _order_image_models(available)
            _GEMINI_MODEL_CACHE["at"] = now
            _GEMINI_MODEL_CACHE["models"] = available
    if not available:
        available = []
    chain = [primary]
    for name in GEMINI_IMAGE_MODEL_FALLBACKS + available:
        if name not in chain:
            chain.append(name)
    return chain


def _finish_gemini_image(response, prompt, negative_prompt, seed, model, width, height, images_dir):
    """Parse a successful Gemini response, save the image, return metadata."""
    payload = response.json()
    candidates = payload.get("candidates") or []
    image_bytes = None
    mime_type = ""

    if candidates:
        finish_reason = (candidates[0].get("finishReason") or "").upper()
        parts = ((candidates[0].get("content") or {}).get("parts")) or []
        for part in parts:
            inline = part.get("inlineData") or {}
            if inline.get("data"):
                image_bytes = base64.b64decode(inline["data"])
                mime_type = inline.get("mimeType", "image/png")
                break
        if image_bytes is None and finish_reason in (
            "SAFETY", "IMAGE_SAFETY", "PROHIBITED_CONTENT", "BLOCKED",
        ):
            raise GenerationError(
                "Google refused this prompt (safety filter) - try rewording it."
            )
    if image_bytes is None:
        block = ((payload.get("promptFeedback") or {}).get("blockReason")) or ""
        if block:
            raise GenerationError(
                f"Google refused this prompt ({block}) - try rewording it."
            )
        raise GenerationError("Google returned a response without an image.")

    if len(image_bytes) < 1024:
        raise GenerationError("Google returned a suspiciously small image payload.")

    extension = _extension_for(mime_type)
    filename = _save_image(image_bytes, images_dir, extension, provider="gemini", prompt=prompt)
    dimensions = _read_dimensions(image_bytes) or {}
    saved_path = images_dir / filename
    stat = saved_path.stat()
    _write_sidecar(
        saved_path,
        {
            "provider": "gemini",
            "model": model,
            "prompt": prompt,
            "negative_prompt": negative_prompt or None,
            "seed": seed,
            "requested_width": width,
            "requested_height": height,
            "aspect_ratio": _aspect_ratio_for(width, height),
        },
    )
    return {
        "filename": filename,
        "url": f"/api/images/{filename}",
        "provider": "gemini",
        "model": model,
        "source": "generated",
        "prompt": prompt,
        "negative_prompt": negative_prompt or None,
        "seed": seed,
        "width": dimensions.get("width", width),
        "height": dimensions.get("height", height),
        "size_bytes": stat.st_size,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


def _gemini_error_for(response):
    """Map a Gemini API error response to a friendly GenerationError."""
    try:
        message = (response.json().get("error") or {}).get("message", "")
    except ValueError:
        message = response.text[:200]
    text = message.lower()
    status = response.status_code

    if "location is not supported" in text:
        return GenerationError(
            "Google says this location can't use the Gemini API - this is "
            "about the network's region, not the key. If you're on a VPN, "
            "try switching it off (or on), then restart the backend."
        )
    if status in (400, 401) and ("api key" in text or "api_key" in text):
        return GenerationError(
            "Google rejected the API key - check the key inside "
            "backend/gemini_api_key.txt (new Google keys start with 'AQ.', "
            "older ones with 'AIza')."
        )
    if status == 429 or "resource_exhausted" in text or "quota" in text:
        quota_id, retry_delay = "", ""
        try:
            details = response.json().get("error", {}).get("details") or []
        except ValueError:
            details = []
        for item in details:
            for violation in item.get("violations") or []:
                quota_id = quota_id or str(violation.get("quotaId") or "")
            retry_delay = retry_delay or str(item.get("retryDelay") or "")
        if quota_id:
            log.warning(
                "Gemini quota detail: %s (retry after %s)",
                quota_id, retry_delay or "?",
            )
        if "PerMinute" in quota_id:
            base = (
                "Google's per-minute limit for the image model was hit - "
                "wait one minute, then try again."
            )
        elif "PerDay" in quota_id:
            base = (
                "Google's free daily limit for this image model is used "
                "up - it resets after midnight Pacific time."
            )
        else:
            base = (
                "Google's free limit for this image model is used up for "
                "now - wait a bit and try again."
            )
        if retry_delay:
            base += f" Google says retry in ~{retry_delay}."
        return GenerationError(base)
    if status == 403:
        return GenerationError(
            "Google denied access (403). The key may need billing enabled, "
            "or the image model is not allowed for this key."
        )
    return GenerationError(f"Google returned HTTP {status}: {message[:300]}")


def generate_image_gemini(
    prompt,
    width=1080,
    height=1920,
    seed=None,
    model=None,
    images_dir=None,
    retries=2,
    negative_prompt=None,
    user_api_key=None,
):
    """Call Google's Gemini image model and persist the result.

    Asks Google which image models this key can actually see and works
    through them (each model has its own free-tier bucket), falling back
    to a built-in chain when the listing is unavailable. Returns the same
    metadata dict shape as generate_image(). Raises GenerationError with
    a user-friendly message on any failure.

    BYOK: when `user_api_key` is supplied (non-empty), it is used INSTEAD
    OF any server-side key. The user's key is never logged or persisted.
    When no user key is supplied, falls back to the server's env var /
    file (legacy behavior; remove the env var on Render to force BYOK).
    """
    # SECURITY: never log the user-supplied key. We only log "user-supplied"
    # or "server-default" so logs stay safe even in production.
    api_key = (user_api_key or "").strip() if user_api_key else ""
    if api_key:
        log.info("Gemini call using user-supplied API key (BYOK)")
    else:
        api_key = read_gemini_api_key()
        if not api_key:
            raise GenerationError(
                "No Gemini API key. Either paste one in Settings -> Your API "
                "keys (recommended), or set GEMINI_API_KEY on the server."
            )
    if images_dir is None:
        raise GenerationError("images_dir is required")
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    effective_prompt = f"{prompt}. {FOCAL_PLACEMENT_SENTENCE}"
    if negative_prompt:
        effective_prompt = f"{effective_prompt} Avoid: {negative_prompt}."
    aspect_ratio = _aspect_ratio_for(width, height)
    primary = model or GEMINI_IMAGE_MODEL
    models_to_try = _gemini_model_candidates(api_key, primary)
    base_body = {"contents": [{"parts": [{"text": effective_prompt}]}]}

    last_error = None
    for current_model in models_to_try:
        url = f"{GEMINI_API_BASE}/{current_model}:generateContent"
        for attempt in range(1, retries + 1):
            move_to_next_model = False
            for config in _gemini_image_configs(aspect_ratio):
                body = dict(base_body)
                if config:
                    body["generationConfig"] = config
                try:
                    log.info(
                        "Gemini attempt %d/%d (%s, %dx%d -> %s, config=%s)",
                        attempt, retries, current_model, width, height,
                        aspect_ratio,
                        sorted(config.get("imageConfig", {}).keys()) or "plain",
                    )
                    response = requests.post(
                        url,
                        json=body,
                        timeout=GEMINI_REQUEST_TIMEOUT,
                        headers={
                            "x-goog-api-key": api_key,
                            "User-Agent": USER_AGENT,
                        },
                    )
                except requests.RequestException as exc:
                    last_error = GenerationError(
                        f"Network error talking to Google: {exc}"
                    )
                    continue

                if response.status_code == 200:
                    try:
                        return _finish_gemini_image(
                            response, prompt, negative_prompt, seed,
                            current_model, width, height, images_dir,
                        )
                    except GenerationError as exc:
                        # A 200 without an image (safety block) won't improve
                        # with a different imageConfig - stop immediately.
                        raise exc

                # Bad imageConfig -> try the next (simpler) config
                text = response.text.lower()
                if response.status_code == 400 and (
                    "imageconfig" in text or "image_config" in text
                    or "imagesize" in text or "image_size" in text
                    or "aspect" in text
                ):
                    last_error = _gemini_error_for(response)
                    continue

                last_error = _gemini_error_for(response)
                # Quota / key / missing-model errors cannot be fixed by
                # retrying the same model - but the next model may have its
                # own free quota bucket. Move on.
                if response.status_code in (400, 401, 403, 404, 429):
                    move_to_next_model = True
                    break

            if move_to_next_model:
                break
            if attempt < retries:
                pause = RETRY_BACKOFF_SECONDS * attempt
                log.warning(
                    "Gemini attempt %d failed (%s); retrying",
                    attempt, last_error,
                )
                time.sleep(pause)

    raise last_error


def _hf_dimensions_for(width, height):
    """Nearest FLUX-friendly canvas (multiples of 32) for a requested size."""
    scale = min(1.0, HF_MAX_CANVAS_SIDE / max(width, height))
    render_w = max(256, int(round(width * scale / 32.0)) * 32)
    render_h = max(256, int(round(height * scale / 32.0)) * 32)
    return render_w, render_h


def _hf_error_for(response, model):
    """Map a Hugging Face error response to a friendly GenerationError."""
    try:
        message = response.json().get("error", "")
        if isinstance(message, dict):
            message = message.get("message", "")
    except ValueError:
        message = response.text[:200]
    text = str(message).lower()
    status = response.status_code

    if status == 401 or "invalid api token" in text or "bad token" in text:
        return GenerationError(
            "Hugging Face rejected the token - check the token inside "
            "backend/huggingface_token.txt (it should start with 'hf_')."
        )
    if status == 403 or "gated" in text or "agree" in text:
        return GenerationError(
            f"Model {model} needs one-time permission: open its page on "
            "huggingface.co while signed in and click 'Agree' to unlock it."
        )
    if status == 410 or "deprecated" in text:
        return GenerationError(
            f"Model {model} route was retired by Hugging Face - update the "
            "FrogPaper backend to get the current route."
        )
    if status == 404 or "no inference provider" in text or "not deployed" in text:
        return GenerationError(
            f"Model {model} is not available on Hugging Face right now."
        )
    if status in (402, 429, 503) or "quota" in text or "credit" in text:
        return GenerationError(
            "Hugging Face free credits are used up or the model is busy - "
            "credits reset monthly. Try again soon."
        )
    return GenerationError(
        f"Hugging Face returned HTTP {status}: {str(message)[:300]}"
    )


def _finish_huggingface_image(
    image_bytes, content_type, hf_model, prompt, negative_prompt, seed,
    width, height, render_w, render_h, images_dir,
):
    """Save a successful Hugging Face image and build its metadata dict."""
    if len(image_bytes) < 1024:
        raise GenerationError(
            "Hugging Face returned a suspiciously small image payload."
        )

    extension = _extension_for(content_type)
    enhancement = _enhance_resolution(image_bytes, width, height)
    upscale_note = None
    if enhancement is not None:
        image_bytes = enhancement["data"]
        extension = enhancement["extension"]
        upscale_note = enhancement["upscaled_from"]
        log.info(
            "Hugging Face rendered %dx%d - enhanced to %dx%d",
            render_w, render_h, width, height,
        )

    filename = _save_image(
        image_bytes, images_dir, extension, provider="huggingface", prompt=prompt
    )
    dimensions = _read_dimensions(image_bytes) or {}
    saved_path = images_dir / filename
    stat = saved_path.stat()
    _write_sidecar(
        saved_path,
        {
            "provider": "huggingface",
            "model": hf_model,
            "prompt": prompt,
            "negative_prompt": negative_prompt or None,
            "seed": seed,
            "requested_width": width,
            "requested_height": height,
            "rendered_width": render_w,
            "rendered_height": render_h,
            "upscaled_from": upscale_note,
        },
    )
    return {
        "filename": filename,
        "url": f"/api/images/{filename}",
        "provider": "huggingface",
        "model": hf_model,
        "source": "generated",
        "prompt": prompt,
        "negative_prompt": negative_prompt or None,
        "seed": seed,
        "width": dimensions.get("width", width),
        "height": dimensions.get("height", height),
        "size_bytes": stat.st_size,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


def generate_image_huggingface(
    prompt,
    width=1080,
    height=1920,
    seed=None,
    model=None,
    images_dir=None,
    retries=2,
    negative_prompt=None,
    user_api_token=None,
):
    """Call Hugging Face Inference (FLUX.1 via fal-ai) and persist the result.

    Tries the best model first (FLUX.1-dev) and automatically falls back to
    the open-license FLUX.1-schnell when dev is gated or unavailable. Raises
    GenerationError with a friendly message on failure - app.py then falls
    back to Pollinations so the user is never blocked.

    BYOK: when `user_api_token` is supplied (non-empty), it is used INSTEAD
    OF any server-side token. The user's token is never logged or persisted.
    When no user token is supplied, falls back to the server's env var /
    file (legacy behavior; remove the env var on Render to force BYOK).
    """
    # SECURITY: never log the user-supplied token.
    token = (user_api_token or "").strip() if user_api_token else ""
    if token:
        log.info("Hugging Face call using user-supplied token (BYOK)")
    else:
        token = read_huggingface_token()
        if not token:
            raise GenerationError(
                "No Hugging Face token. Either paste one in Settings -> Your "
                "API keys (recommended), or set HF_TOKEN on the server."
            )
    if images_dir is None:
        raise GenerationError("images_dir is required")
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    seed = seed or random.randint(1, 999_999_999)
    effective_prompt = _compose_prompt(prompt, seed)
    if negative_prompt:
        effective_prompt = f"{effective_prompt} Avoid: {_soft_negative(negative_prompt)}."

    render_w, render_h = _hf_dimensions_for(width, height)

    model_list = list(HF_IMAGE_MODELS)
    if model:
        known = next(
            (entry for entry in HF_IMAGE_MODELS if entry[0] == model), None
        )
        model_list = [known] if known else model_list
    last_error = None
    for hf_model, fal_path, steps in model_list:
        url = HF_FAL_URL.format(model_path=fal_path)
        body = {
            "prompt": effective_prompt,
            "image_size": {"width": render_w, "height": render_h},
            "num_inference_steps": steps,
            "seed": seed,
        }
        for attempt in range(1, retries + 1):
            try:
                log.info(
                    "Hugging Face attempt %d/%d (%s, %dx%d canvas, seed=%d)",
                    attempt, retries, hf_model, render_w, render_h, seed,
                )
                response = requests.post(
                    url,
                    json=body,
                    timeout=HF_REQUEST_TIMEOUT,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "User-Agent": USER_AGENT,
                    },
                )
            except requests.RequestException as exc:
                last_error = GenerationError(
                    f"Network error talking to Hugging Face: {exc}"
                )
                continue

            content_type = response.headers.get("Content-Type", "")
            if response.status_code == 200 and content_type.startswith("image/"):
                # Direct-bytes reply (kept for provider compatibility).
                return _finish_huggingface_image(
                    response.content, content_type, hf_model, prompt,
                    negative_prompt, seed, width, height,
                    render_w, render_h, images_dir,
                )

            if response.status_code == 200:
                # fal-ai reply: JSON with images[0].url hosted on fal.media -
                # download the finished picture ourselves.
                try:
                    img_url = response.json()["images"][0]["url"]
                except (ValueError, KeyError, IndexError, TypeError):
                    last_error = GenerationError(
                        "Hugging Face (fal-ai) answered 200 but without an "
                        "image URL - unexpected reply shape."
                    )
                    continue
                try:
                    img_reply = requests.get(
                        img_url,
                        timeout=HF_REQUEST_TIMEOUT,
                        headers={"User-Agent": USER_AGENT},
                    )
                except requests.RequestException as exc:
                    last_error = GenerationError(
                        f"Could not download the finished image: {exc}"
                    )
                    continue
                dl_type = img_reply.headers.get("Content-Type", "")
                if img_reply.status_code == 200 and dl_type.startswith("image/"):
                    return _finish_huggingface_image(
                        img_reply.content, dl_type, hf_model, prompt,
                        negative_prompt, seed, width, height,
                        render_w, render_h, images_dir,
                    )
                last_error = GenerationError(
                    "Image download after the render failed with HTTP "
                    f"{img_reply.status_code}."
                )
                continue

            last_error = _hf_error_for(response, hf_model)
            # A rejected token, out-of-credit account, gated model, retired
            # route or missing model will not improve by retrying this model
            # - move on to the next one (if any).
            if response.status_code in (400, 401, 402, 403, 404, 410):
                break
            if attempt < retries:
                pause = RETRY_BACKOFF_SECONDS * attempt
                log.warning(
                    "Hugging Face attempt %d failed (%s); retrying in %.1fs",
                    attempt, last_error, pause,
                )
                time.sleep(pause)

    raise last_error or GenerationError(
        "Hugging Face could not generate an image."
    )


# --- Replicate (paid FLUX renders, ~$0.003-0.025 per picture) ---------------
# (constants + token helpers live near the top, next to the HF section)


def _replicate_aspect_ratio(width, height):
    """Snap a width/height pair to the nearest ratio FLUX supports."""
    target = math.log(max(width, 1) / max(height, 1))
    return min(
        _REPLICATE_RATIOS, key=lambda item: abs(math.log(item[1]) - target)
    )[0]


def _replicate_error_for(response):
    """Map a Replicate API error to a friendly GenerationError."""
    try:
        detail = response.json().get("detail", "")
    except ValueError:
        detail = response.text[:200]
    text = str(detail).lower()
    status = response.status_code

    if status == 401 or "invalid token" in text:
        return GenerationError(
            "Replicate rejected the API token - check the token inside "
            "backend/replicate_api_token.txt (it should start with 'r8_')."
        )
    if status == 402 or "credit" in text or "billing" in text or "payment" in text:
        return GenerationError(
            "The Replicate account is out of credit - add more at "
            "replicate.com/account/billing when you want to continue."
        )
    if status == 404 or "not found" in text:
        return GenerationError(
            f"Replicate model is not available right now ({str(detail)[:150]})."
        )
    if status == 422:
        return GenerationError(
            f"Replicate rejected the picture request ({str(detail)[:150]})."
        )
    if status == 429:
        return GenerationError(
            "Replicate is rate-limiting this token - wait a minute and "
            "try again."
        )
    return GenerationError(
        f"Replicate returned HTTP {status}: {str(detail)[:300]}"
    )


def _replicate_wait(poll_url, auth):
    """Poll a Replicate prediction until it succeeds or gives up.

    Returns (image_url, None) on success, or (None, GenerationError).
    """
    for _poll in range(1, REPLICATE_POLL_LIMIT + 1):
        try:
            poll_resp = requests.get(
                poll_url, headers=auth, timeout=REPLICATE_REQUEST_TIMEOUT
            )
        except requests.RequestException as exc:
            return None, GenerationError(
                f"Network error while waiting for Replicate: {exc}"
            )
        if poll_resp.status_code != 200:
            return None, _replicate_error_for(poll_resp)
        prediction = poll_resp.json()
        status = prediction.get("status")
        if status == "succeeded":
            output = prediction.get("output")
            if isinstance(output, list):
                output = output[0] if output else None
            if not output:
                return None, GenerationError(
                    "Replicate finished but returned no image."
                )
            return output, None
        if status in ("failed", "canceled"):
            err = str(prediction.get("error") or "").strip() or (
                "the model could not render this prompt"
            )
            lowered = err.lower()
            if "nsfw" in lowered or "safety" in lowered or "flagged" in lowered:
                return None, GenerationError(
                    "Replicate's safety filter blocked this prompt - try "
                    "rewording it a little."
                )
            return None, GenerationError(
                f"Replicate render failed: {err[:250]}"
            )
        time.sleep(REPLICATE_POLL_INTERVAL)
    return None, GenerationError(
        "Replicate took too long to render - try again in a moment."
    )


def _finish_replicate_image(
    image_url, rl_model, prompt, negative_prompt, seed,
    width, height, images_dir,
):
    """Download a finished Replicate render, save it, build metadata."""
    try:
        download = requests.get(
            image_url,
            timeout=REPLICATE_DOWNLOAD_TIMEOUT,
            headers={"User-Agent": USER_AGENT},
        )
    except requests.RequestException as exc:
        raise GenerationError(
            f"Could not download the finished picture: {exc}"
        )
    if download.status_code != 200:
        raise GenerationError(
            f"The finished picture could not be downloaded "
            f"(HTTP {download.status_code})."
        )
    image_bytes = download.content
    if len(image_bytes) < 1024:
        raise GenerationError(
            "Replicate returned a suspiciously small image payload."
        )

    extension = _extension_for(download.headers.get("Content-Type", ""))
    enhancement = _enhance_resolution(image_bytes, width, height)
    upscale_note = None
    if enhancement is not None:
        image_bytes = enhancement["data"]
        extension = enhancement["extension"]
        upscale_note = enhancement["upscaled_from"]
        log.info("Replicate render enhanced to %dx%d", width, height)

    filename = _save_image(
        image_bytes, images_dir, extension, provider="replicate", prompt=prompt
    )
    dimensions = _read_dimensions(image_bytes) or {}
    saved_path = images_dir / filename
    stat = saved_path.stat()
    _write_sidecar(
        saved_path,
        {
            "provider": "replicate",
            "model": rl_model,
            "prompt": prompt,
            "negative_prompt": negative_prompt or None,
            "seed": seed,
            "requested_width": width,
            "requested_height": height,
            "upscaled_from": upscale_note,
        },
    )
    return {
        "filename": filename,
        "url": f"/api/images/{filename}",
        "provider": "replicate",
        "model": rl_model,
        "source": "generated",
        "prompt": prompt,
        "negative_prompt": negative_prompt or None,
        "seed": seed,
        "width": dimensions.get("width", width),
        "height": dimensions.get("height", height),
        "size_bytes": stat.st_size,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


def generate_image_replicate(
    prompt,
    width=1080,
    height=1920,
    seed=None,
    model=None,
    images_dir=None,
    retries=2,
    negative_prompt=None,
    user_api_token=None,
):
    """Render through Replicate's paid FLUX models and persist the result.

    Creates a prediction on the best model (FLUX.1-dev), polls until the
    render finishes, downloads the picture and upscales it to the exact
    requested wallpaper size. Falls back to the ultra-cheap FLUX.1-schnell
    when dev misbehaves. Raises GenerationError with a friendly message on
    failure - app.py then falls back to Pollinations so the user is never
    blocked.

    BYOK: when `user_api_token` is supplied (non-empty), it is used INSTEAD
    OF any server-side token. The user's token is never logged or persisted.
    When no user token is supplied, falls back to the server's env var /
    file (legacy behavior; remove the env var on Render to force BYOK).
    """
    # SECURITY: never log the user-supplied token.
    token = (user_api_token or "").strip() if user_api_token else ""
    if token:
        log.info("Replicate call using user-supplied token (BYOK)")
    else:
        token = read_replicate_api_token()
        if not token:
            raise GenerationError(
                "No Replicate API token. Either paste one in Settings -> Your "
                "API keys (recommended), or set REPLICATE_API_TOKEN on the "
                "server."
            )
    if images_dir is None:
        raise GenerationError("images_dir is required")
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    seed = seed or random.randint(1, 999_999_999)
    effective_prompt = _compose_prompt(prompt, seed)
    if negative_prompt:
        effective_prompt = f"{effective_prompt} Avoid: {_soft_negative(negative_prompt)}."

    aspect_ratio = _replicate_aspect_ratio(width, height)
    auth = {"Authorization": f"Bearer {token}", "User-Agent": USER_AGENT}

    models_to_try = [model] if model else list(REPLICATE_IMAGE_MODELS)
    last_error = None
    for rl_model in models_to_try:
        for attempt in range(1, retries + 1):
            try:
                log.info(
                    "Replicate attempt %d/%d (%s, %dx%d -> %s, seed=%d)",
                    attempt, retries, rl_model, width, height,
                    aspect_ratio, seed,
                )
                create = requests.post(
                    f"{REPLICATE_API_BASE}/models/{rl_model}/predictions",
                    json={
                        "input": {
                            "prompt": effective_prompt,
                            "aspect_ratio": aspect_ratio,
                            "output_format": "jpg",
                            "seed": seed,
                        }
                    },
                    headers=auth,
                    timeout=REPLICATE_REQUEST_TIMEOUT,
                )
            except requests.RequestException as exc:
                last_error = GenerationError(
                    f"Network error talking to Replicate: {exc}"
                )
                continue

            if create.status_code not in (200, 201):
                last_error = _replicate_error_for(create)
                # Token/billing problems are hopeless for every model -
                # stop the whole chain right away.
                if create.status_code in (401, 402):
                    raise last_error
                # Bad model or bad request: the next model may work.
                if create.status_code in (404, 422):
                    break
                if attempt < retries:
                    time.sleep(RETRY_BACKOFF_SECONDS * attempt)
                continue

            prediction = create.json()
            poll_url = (prediction.get("urls") or {}).get("get")
            if not poll_url:
                last_error = GenerationError(
                    "Replicate did not return a prediction to wait for."
                )
                continue
            image_url, poll_error = _replicate_wait(poll_url, auth)
            if image_url:
                return _finish_replicate_image(
                    image_url, rl_model, prompt, negative_prompt, seed,
                    width, height, images_dir,
                )
            last_error = poll_error
            if attempt < retries:
                time.sleep(RETRY_BACKOFF_SECONDS * attempt)

    raise last_error or GenerationError(
        "Replicate could not generate an image."
    )


MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB


# ---------------------------------------------------------------------------
# Gallery (local directory)
#
# The Flask app reads the gallery through services.storage, so the same code
# works for a local disk, a Render disk and an S3/R2 bucket. These three
# helpers stay for scripts that hand them a plain directory
# (backend/test_generation.py) and are thin wrappers over LocalFileStorage -
# there is only one implementation of the entry shape.
# ---------------------------------------------------------------------------

def find_gallery_image(images_dir, filename):
    """Metadata for one gallery image, or None if it does not exist."""
    return LocalFileStorage(images_dir).find_image(filename)


def list_gallery_images(images_dir):
    """List images in the gallery dir, newest first, with metadata."""
    return LocalFileStorage(images_dir).list_images()


def recent_prompts(images_dir, limit=12):
    """Distinct recently-used prompts, newest first (from sidecar files)."""
    return LocalFileStorage(images_dir).recent_prompts(limit=limit)


def _detect_image_type(data):
    """Return the extension implied by the bytes, or None.

    Phones hand uploads over with missing, wrong, or unsupported extensions,
    so the bytes are the only trustworthy signal.
    """
    head = bytes(data[:16])
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if head.startswith(b"GIF87a") or head.startswith(b"GIF89a"):
        return ".gif"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return ".webp"
    if head.startswith(b"BM"):
        return ".bmp"
    return None


def save_uploaded_image(data, original_filename, images_dir):
    """Validate and persist a user-uploaded image. Returns metadata dict.

    Raises ValueError with a user-friendly message on bad input.
    """
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    clean_name = Path(str(original_filename or "")).name
    if len(data) == 0:
        raise ValueError("The uploaded file is empty.")
    # Trust the bytes rather than the name: uploads arrive with no extension,
    # the wrong extension, or a format the old name check rejected outright.
    detected = _detect_image_type(data)
    if detected is None:
        said = Path(clean_name).suffix.lower() or "no extension"
        raise ValueError(
            "That file does not look like an image this app can store "
            f"(the name said {said}). A JPEG or PNG will work."
        )
    extension = detected
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError("The uploaded file is larger than 20 MB.")

    dimensions = {}
    if Image is not None:
        try:
            with Image.open(io.BytesIO(data)) as img:
                img.verify()  # rejects corrupted files / renamed non-images
            with Image.open(io.BytesIO(data)) as img:
                dimensions = {"width": img.width, "height": img.height}
        except Exception as exc:  # noqa: BLE001
            raise ValueError("The file does not contain a valid image.") from exc

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    upload_slug = slugify_prompt(Path(clean_name).stem)
    base = f"uploaded_{stamp}_{upload_slug}" if upload_slug else f"uploaded_{stamp}"
    candidate = f"{base}{extension}"
    counter = 1
    while (images_dir / candidate).exists():
        candidate = f"{base}-{counter}{extension}"
        counter += 1
    (images_dir / candidate).write_bytes(data)
    stat = (images_dir / candidate).stat()
    saved_path = images_dir / candidate
    _write_sidecar(
        saved_path,
        {"original_name": clean_name},
    )

    return {
        "filename": candidate,
        "url": f"/api/images/{candidate}",
        "source": "uploaded",
        "original_name": clean_name,
        "width": dimensions.get("width"),
        "height": dimensions.get("height"),
        "size_bytes": stat.st_size,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
