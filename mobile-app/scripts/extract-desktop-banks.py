"""Merge the desktop FrogPaper prompt banks into the mobile keyword bank.

Reads the option lists out of the desktop app's app_prompt_data.py (plain
Python data - parsed with ast, never executed) and unions them into
mobile-app/src/data/keywordBank.json. Existing bank entries keep their order
and position; desktop words the bank does not have yet are appended, so the
phone pickers gain the full desktop vocabulary without losing the curated
frog-heavy extras keywords.json already carried.

Also adds the desktop SETTING_OPTIONS as a new "settings" bank - the phone's
Setting row is free text today, but the words now live in the same JSON so a
picker (or the prompt audit) can use them without another extraction.

Run:  python mobile-app/scripts/extract-desktop-banks.py
Env:  FROGPAPER_DESKTOP - path to the desktop clone (default: the Desktop copy)
"""
import ast
import io
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DATA = os.path.normpath(os.path.join(HERE, "..", "src", "data"))
BANK_FILE = os.path.join(APP_DATA, "keywordBank.json")

DESKTOP = os.environ.get(
    "FROGPAPER_DESKTOP",
    os.path.join(os.path.expanduser("~"), "OneDrive", "Desktop", "frogpaper-main"),
)
SOURCE = os.path.join(DESKTOP, "app_prompt_data.py")

# desktop constant -> keywordBank.json key
BANKS = {
    "SUBJECT_OPTIONS": "subjects",
    "SETTING_OPTIONS": "settings",
    "STYLE_OPTIONS": "styles",
    "LIGHTING_OPTIONS": "lighting",
    "MOOD_OPTIONS": "mood",
    "ATMOSPHERE_OPTIONS": "atmosphere",
}


def desktop_lists():
    with io.open(SOURCE, encoding="utf-8") as fh:
        tree = ast.parse(fh.read())
    found = {}
    for node in tree.body:
        if not isinstance(node, ast.Assign):
            continue
        value = node.value
        if not isinstance(value, (ast.List, ast.Tuple)):
            continue
        try:
            items = ast.literal_eval(value)
        except Exception:
            continue
        for target in node.targets:
            if isinstance(target, ast.Name) and target.id in BANKS:
                found[target.id] = [str(x).strip() for x in items if str(x).strip()]
    return found


def key(text):
    return text.strip().lower()


def merge(existing, extra):
    """Existing order first, then desktop words not already present."""
    out = []
    seen = set()
    for item in list(existing) + list(extra):
        text = str(item).strip()
        ident = key(text)
        if text and ident not in seen:
            seen.add(ident)
            out.append(text)
    return out


def main():
    if not os.path.isfile(SOURCE):
        raise SystemExit(f"desktop source not found: {SOURCE}\nset FROGPAPER_DESKTOP")

    with io.open(BANK_FILE, encoding="utf-8") as fh:
        bank = json.load(fh)

    lists = desktop_lists()
    missing = [name for name in BANKS if name not in lists]
    if missing:
        raise SystemExit(f"could not parse {missing} from {SOURCE}")

    for const, key_name in BANKS.items():
        before = len(bank.get(key_name) or [])
        bank[key_name] = merge(bank.get(key_name) or [], lists[const])
        print(f"{key_name}: {before} -> {len(bank[key_name])} (+{len(bank[key_name]) - before} from desktop)")

    bank["_comment"] = (
        "Word lists carried over from the FrogPaper desktop app: the curated "
        "keywords.json extras plus the full option banks in app_prompt_data.py "
        "(merged by scripts/extract-desktop-banks.py). The desktop's "
        "thesaurus/semantic expansion engine is not part of this file - this is "
        "only the vocabulary the Build screen offers."
    )

    with io.open(BANK_FILE, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(bank, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(f"wrote {BANK_FILE}")


if __name__ == "__main__":
    main()
