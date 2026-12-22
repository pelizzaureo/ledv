#!/usr/bin/env python3
"""
Gera uma versão em ARQUIVO ÚNICO do LEDV (dist/LEDV.html):
CSS, JavaScript, Leaflet e os dados dos estados ficam embutidos no HTML.
Útil para levar no pendrive/OneDrive ou abrir no celular.

Uso:
    python tools/gerar_arquivo_unico.py            # todos os estados do manifesto
    python tools/gerar_arquivo_unico.py --ufs PR   # só o Paraná (arquivo menor)
"""
import argparse, base64, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
        return fh.read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ufs", nargs="*")
    args = ap.parse_args()
    html = read("index.html")

    # CSS
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">',
                  lambda m: "<style>\n" + read(m.group(1)) + "\n</style>", html)
    # favicon
    ico = base64.b64encode(read("assets/icons/favicon.svg").encode()).decode()
    html = html.replace('href="assets/icons/favicon.svg"', f'href="data:image/svg+xml;base64,{ico}"')
    # manifesto PWA e ícone da Apple não servem no arquivo único (a turma exige o site em https)
    html = re.sub(r'\n<link rel="(apple-touch-icon|manifest)" href="[^"]+">', '', html)

    # dados dos estados: registrados logo após o manifesto (o app não precisa carregá-los)
    man = read("data/manifest.js")
    ufs = args.ufs or re.findall(r'"uf": "([A-Z]{2})"', man)
    extra = []
    for uf in ufs:
        for f in (f"data/states/{uf}.js", f"data/states/{uf}-base.js"):
            if os.path.exists(os.path.join(ROOT, f)):
                extra.append(read(f))
    if args.ufs:   # remove do manifesto os estados não embutidos
        man = re.sub(r'\{[^{}]*"uf": "([A-Z]{2})"[^{}]*\}',
                     lambda m: m.group(0) if m.group(1) in ufs else "", man, flags=re.S)
        man = re.sub(r",\s*,", ",", re.sub(r"\[\s*,", "[", re.sub(r",\s*\]", "]", man)))

    def inline(m):
        src = m.group(1)
        code = man if src == "data/manifest.js" else read(src)
        code = code.replace("</script>", "<\\/script>")
        out = f"<script>/* {src} */\n{code}\n</script>"
        if src == "data/manifest.js":
            out += "\n<script>/* pacotes de estados embutidos */\n" + "\n".join(e.replace("</script>", "<\\/script>") for e in extra) + "\n</script>"
        return out

    html = re.sub(r'<script src="([^"]+)"></script>', inline, html)
    os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
    out = os.path.join(ROOT, "dist", "LEDV.html")
    with open(out, "w", encoding="utf-8") as fh:
        fh.write(html)
    print("gerado:", os.path.relpath(out, ROOT), f"{os.path.getsize(out) / 1024 / 1024:.1f} MB", "estados:", ufs)


if __name__ == "__main__":
    main()
