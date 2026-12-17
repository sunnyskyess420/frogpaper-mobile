"""Tests for the phone-wallpaper focal placement cue.

Home-screen icons and the dock cover the lower part of the wallpaper, so the
prompt asks for the main subject centred in the middle of the image instead
of low in the frame. The cue lives in the shared quality suffix (Pollinations,
HuggingFace, Replicate) and is appended to Gemini's own prompt as well.

Repo-portable, no network, no access key needed:
    python backend/tests/test_focal_placement.py
"""
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from services import image_generation as ig  # noqa: E402

PASS, FAIL = [], []


def check(name, cond, extra=""):
    (PASS if cond else FAIL).append(name)
    print(f"  {'PASS' if cond else 'FAIL'}  {name} {extra}")


CUE = ig.FOCAL_PLACEMENT_SENTENCE
SUFFIX = ig.POLLINATIONS_QUALITY_SUFFIX

print("[1] cue wording")
check("cue asks for the middle of the image", "middle of the image" in CUE)
check("cue rules out the bottom", "not at the bottom" in CUE)
check("cue keeps the lower area clear for icons",
      "lower area" in CUE and "icons" in CUE and "cover the subject" in CUE)

print("[2] shared quality suffix carries the cue")
check("suffix contains the cue", CUE in SUFFIX)
check("suffix still asks for a focal point", "focal point" in SUFFIX)
check("suffix no longer invites bottom placement",
      "focal point, generous negative space" not in SUFFIX)

print("[3] composed prompts (Pollinations / HuggingFace / Replicate)")
frog_prompt = ig._compose_prompt("a frog on a lilypad", 5)
named_prompt = ig._compose_prompt("a red-eyed tree frog at dusk", 5)
plain_prompt = ig._compose_prompt("misty mountains at dawn", 5)
for label, text in (
    ("breed prompt", frog_prompt),
    ("named-species prompt", named_prompt),
    ("plain prompt", plain_prompt),
):
    check(f"{label} ends with the suffix carrying the cue",
          text.endswith(SUFFIX) and CUE in text)

print("[4] Gemini prompt carries the cue too")
captured = {}
real_get = ig.requests.get
real_post = ig.requests.post


def fake_get(*args, **kwargs):
    raise ig.requests.RequestException("stop before network I/O")


def fake_post(url, json=None, **kwargs):
    captured.setdefault("body", json)
    raise ig.requests.RequestException("stop before network I/O")


ig.requests.get = fake_get
ig.requests.post = fake_post
ig._GEMINI_MODEL_CACHE["models"] = []
try:
    with tempfile.TemporaryDirectory(prefix="frogpaper_focal_") as tmp:
        try:
            ig.generate_image_gemini(
                "a frog on a lilypad",
                images_dir=tmp,
                user_api_key="test-key",
                retries=1,
            )
        except ig.GenerationError:
            pass
finally:
    ig.requests.get = real_get
    ig.requests.post = real_post

sent_text = ""
body = captured.get("body") or {}
try:
    sent_text = body["contents"][0]["parts"][0]["text"]
except (KeyError, IndexError, TypeError):
    pass
check("Gemini request was attempted", bool(sent_text))
check("Gemini prompt starts with the user's prompt",
      sent_text.startswith("a frog on a lilypad."))
check("Gemini prompt contains the placement cue", CUE in sent_text)

print()
print("RESULT: %d PASS / %d FAIL" % (len(PASS), len(FAIL)))
sys.exit(1 if FAIL else 0)
