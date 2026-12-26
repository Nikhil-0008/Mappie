"""Build assets/theme/dark.css from static/css/main.css.

Run again after main.css changes:  python tools/make_dark_theme.py

Every colour declaration in main.css is repeated under the dark theme, with its
colour re-chosen by role (surface, text, border, shadow). All declarations are
repeated, including unchanged ones, and the added selector has no specificity
(`:where`), so the original cascade order still decides which rule wins.
"""

import colorsys
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "static" / "css" / "main.css"
TARGET = ROOT / "assets" / "theme" / "dark.css"
SCOPE = ":where(:root[data-theme='dark'])"

SURFACES = {"s1": (11, 31, 38), "s2": (15, 41, 48), "s3": (22, 54, 62), "s4": (32, 70, 78)}
COLOR = re.compile(r"#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\bwhite\b|\bblack\b")
# Variables main.css sets on single components; their dark values are generated
# where they are defined, so references to them are left in place.
LOCAL = {"--light": "bg", "--pale": "bg", "--accent": "accent"}
VAR = re.compile(r"var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)")


def parse(value):
    """Return (r, g, b, a) with channels 0..255 and alpha 0..1, or None."""
    value = value.strip().lower()
    if value == "white":
        return 255, 255, 255, 1.0
    if value == "black":
        return 0, 0, 0, 1.0
    if value.startswith("#"):
        digits = value[1:]
        if len(digits) in (3, 4):
            digits = "".join(c * 2 for c in digits)
        if len(digits) not in (6, 8):
            return None
        r, g, b = (int(digits[i : i + 2], 16) for i in (0, 2, 4))
        return r, g, b, int(digits[6:], 16) / 255 if len(digits) == 8 else 1.0
    parts = [p for p in re.split(r"[\s,/]+", value[value.index("(") + 1 : -1]) if p]
    try:
        r, g, b = (float(p) for p in parts[:3])
        alpha = 1.0
        if len(parts) > 3:
            alpha = float(parts[3].rstrip("%")) / (100 if parts[3].endswith("%") else 1)
    except ValueError:
        return None
    return int(r), int(g), int(b), alpha


def rgba(rgb, alpha):
    r, g, b = (round(c) for c in rgb)
    if alpha >= 0.999:
        return f"#{r:02x}{g:02x}{b:02x}"
    return f"rgba({r}, {g}, {b}, {round(alpha, 3):g})"


def from_hls(h, l, s, alpha):
    return rgba([c * 255 for c in colorsys.hls_to_rgb(h, l, s)], alpha)


def surface(name, alpha):
    return f"var(--m-{name})" if alpha >= 0.999 else rgba(SURFACES[name], alpha)


def dark(color, role, wide_border=False):
    parsed = parse(color)
    if parsed is None:
        return color
    r, g, b, a = parsed
    if a == 0:
        return color
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    chroma = (max(r, g, b) - min(r, g, b)) / 255

    if role == "bg":
        if l > 0.95 and a < 0.5:
            return color  # a highlight laid over something coloured
        if l >= 0.75 and chroma < 0.05:
            name = "s1" if l >= 0.985 else "s2" if l >= 0.945 else "s3" if l >= 0.87 else "s4"
            return surface(name, a)
        if l >= 0.72:
            return from_hls(h, 0.13 + (1 - l) * 0.5, min(0.55, s * 0.6), a)
        if chroma < 0.14 and l > 0.4:
            return from_hls(h, l * 0.58, s, a)
        if chroma < 0.14 and l <= 0.3 and a > 0.6 and l > 0.05:
            return surface("s3", a)
        return color

    if role == "accent":
        return from_hls(h, 0.56, min(s, 0.75), a) if l < 0.5 else color

    if role == "text":
        if chroma < 0.2 and l < 0.38:
            return "var(--m-text)" if a >= 0.999 else rgba((232, 248, 242), a)
        if chroma < 0.2 and l < 0.66:
            return "var(--m-muted)" if a >= 0.999 else rgba((146, 180, 170), a)
        if chroma >= 0.2 and l < 0.6:
            return from_hls(h, max(0.66, min(0.74, l + 0.32)), min(s, 0.8), a)
        return color

    if role == "border":
        if l > 0.985 and wide_border:
            return color  # rings around map markers and badges
        if l >= 0.68 and chroma < 0.16:
            return "var(--m-line)"
        if l >= 0.65:
            return from_hls(h, 0.3, s * 0.6, a)
        if chroma < 0.18 and l < 0.42:
            return rgba((232, 248, 242), 0.36 * a)
        return color

    if role == "shadow":
        if l > 0.88:
            return rgba((r, g, b), a * 0.14)
        if chroma < 0.3:
            return rgba((0, 0, 0), min(0.62, a * 2.4 + 0.06))
        return color
    return color


def rebase(value):
    """main.css is served from the root; the generated stylesheet sits one folder down."""
    return re.sub(r"url\((?!['\"]?(?:[a-z]+:|/|#))(['\"]?)", r"url(\1../", value)


def resolve(value, variables, depth=0):
    def swap(match):
        name, fallback = match.group(1), match.group(2)
        if name in LOCAL or name == "--color":
            return match.group(0)
        if name in variables and depth < 4:
            return resolve(variables[name], variables, depth + 1)
        return resolve(fallback, variables, depth + 1) if fallback else match.group(0)

    return VAR.sub(swap, value)


def recolor(value, role, **options):
    return COLOR.sub(lambda m: dark(m.group(0), role, **options), value)


def split(text, separator):
    """Split on a separator that is not inside brackets or quotes."""
    parts, depth, quote, start = [], 0, "", 0
    for i, char in enumerate(text):
        if quote:
            quote = "" if char == quote else quote
        elif char in "\"'":
            quote = char
        elif char in "([":
            depth += 1
        elif char in ")]":
            depth -= 1
        elif char == separator and not depth:
            parts.append(text[start:i])
            start = i + 1
    parts.append(text[start:])
    return [p.strip() for p in parts if p.strip()]


def blocks(css):
    """Yield (header, body) for each top level block."""
    i, start = 0, 0
    while i < len(css):
        if css[i] == ";" and "{" not in css[start:i]:
            start = i + 1
        if css[i] == "{":
            depth, j = 1, i + 1
            while depth:
                depth += {"{": 1, "}": -1}.get(css[j], 0)
                j += 1
            yield css[start:i].strip(), css[i + 1 : j - 1]
            i = start = j
            continue
        i += 1


def translate(prop, value, variables):
    """Return the dark-theme declarations for one original declaration."""
    important = " !important" if "!important" in value else ""
    value = value.replace("!important", "").strip()
    value = resolve(value, variables)
    out = lambda name, result: f"{name}: {result}{important}"

    if prop in ("color", "fill", "stroke", "caret-color", "accent-color",
                "text-decoration-color", "-webkit-text-fill-color"):
        return [out(prop, recolor(value, "text"))]
    if prop == "background-color":
        return [out(prop, recolor(value, "bg"))]
    if prop == "background-image":
        # Data images carry their own colours; leave them as they are.
        return [out(prop, value if "data:" in value else recolor(rebase(value), "bg"))]
    if prop == "background":
        layers = split(value, ",")
        images = [l for l in layers if "gradient(" in l or "url(" in l]
        if images:
            pictures = []
            for layer in images:
                found = re.search(r"(?:repeating-)?(?:linear|radial|conic)-gradient\(.*\)|url\([^)]*\)", layer)
                if found:
                    pictures.append(rebase(found.group(0)))
            rest = re.sub(r"(?:repeating-)?(?:linear|radial|conic)-gradient\(.*\)|url\([^)]*\)", "", layers[-1])
            tone = COLOR.search(rest)
            return [
                out("background-color", recolor(tone.group(0), "bg") if tone else "transparent"),
                out("background-image", recolor(", ".join(pictures), "bg")),
            ]
        if value in ("none", "0", "transparent"):
            return [out("background-color", "transparent"), out("background-image", "none")]
        if value in ("inherit", "initial", "unset"):
            return [out("background", value)]
        tone = COLOR.search(value) or re.search(VAR.pattern + "|currentColor", value)
        if not tone:
            return []
        return [out("background-color", recolor(tone.group(0), "bg")), out("background-image", "none")]

    border = re.fullmatch(r"(border(?:-(?:top|right|bottom|left))?|outline)", prop)
    if border:
        if value in ("0", "none"):
            return []
        tone = COLOR.search(value) or re.search(VAR.pattern + "|currentColor|transparent", value)
        size = re.search(r"(\d+(?:\.\d+)?)px", value)
        wide = bool(size) and float(size.group(1)) >= 2
        chosen = recolor(tone.group(0), "border", wide_border=wide) if tone else "currentColor"
        name = "outline-color" if prop == "outline" else prop + "-color"
        return [out(name, chosen)]
    if re.fullmatch(r"border(-(top|right|bottom|left))?-color|outline-color|scrollbar-color", prop):
        return [out(prop, recolor(value, "border"))]
    if prop in ("box-shadow", "text-shadow", "filter", "backdrop-filter"):
        return [] if prop == "backdrop-filter" else [out(prop, recolor(value, "shadow"))]
    return []


def scope(selector):
    match = re.match(r"(:root|html)(?![\w-])", selector)
    if match:
        return f"{match.group(1)}:where([data-theme='dark']){selector[match.end():]}"
    return f"{SCOPE} {selector}"


def convert(css, variables, indent=""):
    result = []
    for header, body in blocks(css):
        if header.startswith("@media") or header.startswith("@supports"):
            inner = convert(body, variables, indent + "  ")
            if inner:
                result += [f"{indent}{header} {{", *inner, f"{indent}}}"]
            continue
        if header.startswith("@"):
            continue
        declarations = []
        for line in split(body, ";"):
            if ":" not in line:
                continue
            prop, value = (part.strip() for part in line.split(":", 1))
            if prop in LOCAL and header != ":root":
                chosen = recolor(resolve(value, variables), LOCAL[prop])
                declarations.append(f"{prop}: {chosen}")
            elif not prop.startswith("--"):
                declarations += translate(prop.lower(), " ".join(value.split()), variables)
        if not declarations:
            continue
        selector = f",\n{indent}".join(scope(" ".join(s.split())) for s in split(header, ","))
        result.append(f"{indent}{selector} {{")
        result += [f"{indent}  {d};" for d in declarations]
        result.append(f"{indent}}}")
    return result


def main():
    css = re.sub(r"/\*.*?\*/", "", SOURCE.read_text(encoding="utf-8"), flags=re.S)
    variables = {}
    for header, body in blocks(css):
        if header == ":root":
            for line in split(body, ";"):
                if line.startswith("--"):
                    name, value = line.split(":", 1)
                    variables[name.strip()] = value.strip()
    lines = convert(css, variables)
    # One unbalanced bracket makes a browser drop everything after it.
    broken = [line for line in lines if line.endswith(";") and line.count("(") != line.count(")")]
    if broken:
        raise SystemExit("unbalanced brackets, nothing written:\n" + "\n".join(broken))
    head = "/* Generated by tools/make_dark_theme.py from static/css/main.css. Do not edit. */\n"
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(head + "\n".join(lines) + "\n", encoding="utf-8")
    print(f"{TARGET.relative_to(ROOT)}: {len(lines)} lines")


if __name__ == "__main__":
    main()
