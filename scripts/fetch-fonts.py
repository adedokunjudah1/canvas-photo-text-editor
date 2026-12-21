import re, os, json, pathlib, urllib.request, urllib.parse, concurrent.futures, sys, time
ROOT = pathlib.Path(__file__).resolve().parent.parent
FAMILIES = [
 ("Roboto","Sans"),("Open Sans","Sans"),("Lato","Sans"),("Montserrat","Sans"),("Poppins","Sans"),("Nunito","Sans"),("Nunito Sans","Sans"),("Raleway","Sans"),("Ubuntu","Sans"),("Work Sans","Sans"),("DM Sans","Sans"),("Manrope","Sans"),("Rubik","Sans"),("Quicksand","Sans"),("Karla","Sans"),("Mulish","Sans"),("Barlow","Sans"),("Barlow Condensed","Sans"),("Josefin Sans","Sans"),("Oswald","Sans"),("Anton","Sans"),("Archivo","Sans"),("Archivo Black","Sans"),("Outfit","Sans"),("Plus Jakarta Sans","Sans"),("Figtree","Sans"),("Sora","Sans"),("Space Grotesk","Sans"),("Lexend","Sans"),("Urbanist","Sans"),("Red Hat Display","Sans"),("Public Sans","Sans"),("Cabin","Sans"),("Hind","Sans"),("Heebo","Sans"),("Noto Sans","Sans"),("PT Sans","Sans"),("Fira Sans","Sans"),("Source Sans 3","Sans"),("Mukta","Sans"),("Catamaran","Sans"),("Kanit","Sans"),("Prompt","Sans"),("Exo 2","Sans"),("Orbitron","Sans"),("Rajdhani","Sans"),("Teko","Sans"),("Titillium Web","Sans"),("Chakra Petch","Sans"),("Bebas Neue","Sans"),("Fredoka","Sans"),("Baloo 2","Sans"),("Comfortaa","Sans"),("Varela Round","Sans"),("M PLUS Rounded 1c","Sans"),("Signika","Sans"),("Asap","Sans"),("Assistant","Sans"),("Overpass","Sans"),("IBM Plex Sans","Sans"),
 ("Playfair Display","Serif"),("Merriweather","Serif"),("Lora","Serif"),("Libre Baskerville","Serif"),("Cormorant Garamond","Serif"),("EB Garamond","Serif"),("Crimson Text","Serif"),("Crimson Pro","Serif"),("Bitter","Serif"),("PT Serif","Serif"),("Noto Serif","Serif"),("Source Serif 4","Serif"),("IBM Plex Serif","Serif"),("Roboto Slab","Serif"),("Arvo","Serif"),("Zilla Slab","Serif"),("Josefin Slab","Serif"),("Domine","Serif"),("Cardo","Serif"),("Vollkorn","Serif"),("Spectral","Serif"),("Frank Ruhl Libre","Serif"),("Fraunces","Serif"),("DM Serif Display","Serif"),("DM Serif Text","Serif"),("Abril Fatface","Serif"),("Bodoni Moda","Serif"),("Cinzel","Serif"),("Marcellus","Serif"),("Prata","Serif"),("Yeseva One","Serif"),("Alfa Slab One","Serif"),("Ultra","Serif"),("Rokkitt","Serif"),("Alegreya","Serif"),("Newsreader","Serif"),("Literata","Serif"),("Petrona","Serif"),("Bree Serif","Serif"),
 ("Dancing Script","Script"),("Great Vibes","Script"),("Pacifico","Script"),("Lobster","Script"),("Caveat","Script"),("Satisfy","Script"),("Courgette","Script"),("Kaushan Script","Script"),("Sacramento","Script"),("Allura","Script"),("Alex Brush","Script"),("Tangerine","Script"),("Parisienne","Script"),("Pinyon Script","Script"),("Italianno","Script"),("Yellowtail","Script"),("Permanent Marker","Script"),("Patrick Hand","Script"),("Shadows Into Light","Script"),("Indie Flower","Script"),("Amatic SC","Script"),("Gloria Hallelujah","Script"),("Rock Salt","Script"),("Kalam","Script"),("Neucha","Script"),("Handlee","Script"),("Cookie","Script"),("Marck Script","Script"),("Bad Script","Script"),("Mrs Saint Delafield","Script"),("Mr Dafoe","Script"),("Norican","Script"),("Berkshire Swash","Script"),("Grand Hotel","Script"),("Damion","Script"),("Leckerli One","Script"),("Playball","Script"),("Yesteryear","Script"),("Lobster Two","Script"),
 ("Bungee","Display"),("Bungee Shade","Display"),("Monoton","Display"),("Audiowide","Display"),("Luckiest Guy","Display"),("Titan One","Display"),("Passion One","Display"),("Chewy","Display"),("Shrikhand","Display"),("Dela Gothic One","Display"),("Modak","Display"),("Creepster","Display"),("Nosifer","Display"),("Eater","Display"),("Rubik Mono One","Display"),("Rubik Glitch","Display"),("Rubik Wet Paint","Display"),("Bangers","Display"),("Comic Neue","Display"),("Russo One","Display"),("Righteous","Display"),("Black Ops One","Display"),("Silkscreen","Display"),("Press Start 2P","Display"),("Major Mono Display","Display"),
 ("Space Mono","Mono"),("JetBrains Mono","Mono"),("Fira Code","Mono"),("Roboto Mono","Mono"),("Source Code Pro","Mono"),("Inconsolata","Mono"),("Ubuntu Mono","Mono"),("IBM Plex Mono","Mono"),("Anonymous Pro","Mono"),("VT323","Mono"),("Share Tech Mono","Mono"),("Cousine","Mono"),
]
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
OUT = str(ROOT / "public" / "fonts")
REGISTRY = ROOT / "src" / "fonts.ts"
os.makedirs(OUT, exist_ok=True)
if REGISTRY.exists() and len(list(pathlib.Path(OUT).glob("*.woff2"))) >= 300 and "--force" not in sys.argv:
    print("Bundled fonts are already present. Skip. Use --force to download again.")
    sys.exit(0)
def slug(n): return re.sub(r'[^a-z0-9]+','-',n.lower()).strip('-')
def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read()
def parse_latin(css):
    blocks = re.findall(r'/\*\s*([\w-]+)\s*\*/\s*@font-face\s*\{(.*?)\}', css, re.S)
    latin = [b for (name,b) in blocks if name == 'latin']
    if not latin:
        latin = re.findall(r'@font-face\s*\{(.*?)\}', css, re.S)[-1:]
    out = []
    for b in latin:
        w = re.search(r'font-weight:\s*(\d+)', b)
        u = re.search(r'url\((https://[^)]+)\)', b)
        if u: out.append((int(w.group(1)) if w else 400, u.group(1)))
    return out
def one(item):
    name, cat = item
    s = slug(name)
    css = None
    for spec in [f"{urllib.parse.quote(name)}:wght@400;700", urllib.parse.quote(name)]:
        try:
            css = fetch(f"https://fonts.googleapis.com/css2?family={spec}&display=swap").decode('utf-8')
            if '@font-face' in css: break
        except Exception as e:
            css = None
    if not css:
        return {"family": name, "category": cat, "faces": [], "error": "css"}
    faces = parse_latin(css)
    # keep the 400 and 700 faces only; fall back to 400 if 700 is missing
    picked = {}
    for w,u in faces:
        if w not in picked: picked[w] = u
    if 400 not in picked and picked: picked = {400: next(iter(picked.values()))}
    if 700 not in picked and 400 in picked: picked[700] = picked[400]
    result = []
    for w in [400,700]:
        if w not in picked: continue
        url = picked[w]
        ext = os.path.splitext(urllib.parse.urlparse(url).path)[1] or '.woff2'
        fn = f"{s}-{w}{ext}"
        path = os.path.join(OUT, fn)
        try:
            if not os.path.exists(path) or os.path.getsize(path) < 200:
                data = fetch(url)
                with open(path,'wb') as f: f.write(data)
            result.append({"weight": w, "file": fn})
        except Exception as e:
            pass
    return {"family": name, "category": cat, "faces": result}

results = []
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
    for r in ex.map(one, FAMILIES):
        results.append(r)
        print(r['family'], len(r.get('faces',[])), flush=True)
ok = [r for r in results if len(r['faces']) >= 1]
ts = "// Generated list of open-source (Google Fonts, OFL/Apache) fonts bundled with PhotoEdit.\n"
ts += "export interface FontFaceDef { weight: number; file: string }\nexport interface FontDef { family: string; category: 'Sans' | 'Serif' | 'Script' | 'Display' | 'Mono'; faces: FontFaceDef[] }\n\n"
ts += "export const BUNDLED_FONTS: FontDef[] = " + json.dumps(ok, ensure_ascii=False, indent=2) + " as const;\n"
(ROOT / "src" / "fonts.ts").write_text(ts, encoding="utf-8")
print("DONE", len(ok), "families;", sum(len(r['faces']) for r in ok), "faces")
if len(ok) < 150:
    print("ERROR: fewer than 150 fonts downloaded. Check the network connection.")
    sys.exit(1)
