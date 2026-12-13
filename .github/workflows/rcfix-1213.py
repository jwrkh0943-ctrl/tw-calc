#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""rulecalc.io — 2026-12-13 AdSense approval fixes (one-off, idempotent).

Run from the repository root:  python3 rcfix.py
Re-running changes nothing. The script only touches files that exist, so the
same file can be dropped into any of the four repositories involved.

1. finds/ and finds-en/ pages  -> <meta name="robots" content="noindex, follow">
   (pages stay live; they are only kept out of the index)
2. root home navigation        -> drop the /finds/ links (index.html, global.html)
   and drop the finds URLs from sitemap.xml
3. legal pages missing the AdSense loader -> insert adsbygoogle.js after the
   google-adsense-account meta tag
4. taxcheck-kr ad placeholders -> remove the "광고 영역 · 승인 후 표시" boxes
5. tw-calc bonus calculator    -> correct the 5% withholding basis (full payment
   above the NT$90,501 threshold, not the amount above 4x the insured amount)
"""
import os
import re
import sys

CLIENT = "ca-pub-2935953160873995"
SCRIPT_TAG = ('<script async src="https://pagead2.googlesyndication.com/pagead/js/'
              'adsbygoogle.js?client=%s" crossorigin="anonymous"></script>' % CLIENT)
META_TAG = '<meta name="google-adsense-account" content="%s">' % CLIENT

changed = []


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def write(path, text, original):
    if text != original:
        with open(path, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        changed.append(path)


def walk_html(skip_dirs=(".git", "node_modules", ".github")):
    for dirpath, dirnames, filenames in os.walk("."):
        dirnames[:] = sorted(d for d in dirnames if d not in skip_dirs)
        for fn in sorted(filenames):
            if fn.endswith(".html"):
                yield os.path.join(dirpath, fn).replace(os.sep, "/").lstrip("./")


# ---------------------------------------------------------------- 1. finds noindex
def fix_finds_noindex():
    for rel in walk_html():
        if not (rel.startswith("finds/") or rel.startswith("finds-en/")):
            continue
        raw = read(rel)
        m = re.search(r'<meta\s+name=["\']robots["\']\s+content=["\']([^"\']*)["\']\s*/?>', raw, re.I)
        if not m:
            print("  !! no robots meta: " + rel)
            continue
        if "noindex" in m.group(1).lower():
            continue
        new = raw[:m.start()] + '<meta name="robots" content="noindex, follow">' + raw[m.end():]
        write(rel, new, raw)


# ------------------------------------------------------- 2. root home navigation
NAV_REMOVALS = {
    "index.html": [
        '      <li><a href="/finds/">쇼츠에서 소개한 꿀템</a> <span>제품 링크 모음</span></li>\n',
        '      <a href="/finds/">쇼츠 꿀템 링크</a> ·\n',
        "    {t:'쇼츠에서 소개한 꿀템', d:'제품 링크 모음', u:'/finds/', k:'꿀템 제품 링크 쇼핑'},\n",
    ],
    "global.html": [
        '      <a href="/finds-en/">Finds (EN)</a> ·\n',
    ],
}


def fix_nav():
    for rel, lines in NAV_REMOVALS.items():
        if not os.path.exists(rel):
            continue
        raw = read(rel)
        new = raw
        for line in lines:
            if line in new:
                new = new.replace(line, "")
        if new != raw:
            write(rel, new, raw)
        # report nodes that still point at /finds/ from a home page
        for m in re.finditer(r'<a href="/finds(-en)?/[^"]*"', new):
            print("  ?? still linked: %s -> %s" % (rel, m.group(0)))


def fix_sitemap():
    rel = "sitemap.xml"
    if not os.path.exists(rel):
        return
    raw = read(rel)
    pattern = re.compile(r'[ \t]*<url>\s*<loc>([^<]*)</loc>.*?</url>\s*\n?', re.S)
    kept = []
    removed = []

    def repl(m):
        if re.search(r'/finds(-en)?/', m.group(1)):
            removed.append(m.group(1))
            return ""
        return m.group(0)

    new = pattern.sub(repl, raw)
    if removed:
        write(rel, new, raw)
    for u in removed:
        print("  sitemap dropped " + u)


# ------------------------------------------------------- 3. AdSense loader on legal pages
LEGAL_PAGES = [
    "about.html", "contact.html", "terms.html",
    "en/about.html", "en/terms.html", "en/contact.html",
    "impressum.html", "kontakt.html", "nutzungsbedingungen.html",
]


def fix_loader():
    for rel in LEGAL_PAGES:
        if not os.path.exists(rel):
            continue
        raw = read(rel)
        head_end = raw.lower().find("</head>")
        head = raw[:head_end] if head_end > 0 else raw
        if "adsbygoogle.js?client=" + CLIENT in head:
            continue
        m = re.search(re.escape(META_TAG), head)
        if not m:
            print("  !! no adsense meta: " + rel)
            continue
        new = head[:m.end()] + "\n" + SCRIPT_TAG + head[m.end():]
        new += raw[len(head):]
        write(rel, new, raw)


# ------------------------------------------------------- 4. taxcheck-kr ad placeholders
def fix_ad_slots():
    for rel in walk_html():
        raw = read(rel)
        if 'class="ad-slot"' not in raw:
            continue
        new = re.sub(r'\n[ \t]*<div class="ad-slot".*?</div>', "", raw, flags=re.S)
        if "광고 영역" in new:
            print("  !! placeholder text left in " + rel)
        write(rel, new, raw)


# ------------------------------------------------------- 5. tw-calc 5% withholding fact
TW_OLD = ('<p><b>5% 所得稅預扣</b>以年終獎金超過「投保金額 4 倍」的部分為基礎計算；'
          '<b>二代健保補充保費 2.11%</b> 同樣以超過 4 倍門檻的獎金計算，'
          '<b>實領 = 年終獎金 − 預扣稅 − 補充保費</b>。</p>')
TW_NEW = ('<p><b>5% 所得稅預扣</b>看的是「這一次給付」：單次給付達 115 年度起扣點 90,501 元，'
          '就按<b>給付全額</b>扣 5%，未達起扣點則免扣，與投保金額無關；'
          '<b>二代健保補充保費 2.11%</b> 才以「全年累計超過當月投保金額 4 倍」的部分計算，'
          '<b>實領 = 年終獎金 − 預扣稅 − 補充保費</b>。</p>')
TW_BULLET_OLD = ('<li>4 倍門檻依 115 年健保投保金額分級表（29,500～313,000 元，共 58 級）判定，'
                 '投保金額不同，門檻就不同。</li>')
TW_BULLET_NEW = ('<li>4 倍門檻只用於補充保費，依 115 年健保投保金額分級表（29,500～313,000 元，共 58 級）判定，'
                 '投保金額不同，門檻就不同。</li>')

SPLIT_OLD = ('把年終獎金分成 n 次發放時，每一次都以「當次累計獎金是否超過投保金額 4 倍」來判斷 5% 預扣，'
             '因此拆成 3 次往往能讓預扣降到 0；')
SPLIT_NEW = ('把年終獎金分成 n 次發放時，5% 預扣是「每一次給付」各自看有沒有達到起扣點 90,501 元，'
             '拆成 3 次、每次都不足起扣點時，預扣就能降到 0；')


def fix_tw():
    rel = "bonus-calculator.html"
    if rel in os.listdir("."):
        raw = read(rel)
        new = raw.replace(TW_OLD, TW_NEW).replace(TW_BULLET_OLD, TW_BULLET_NEW)
        if TW_OLD in new:
            print("  !! bonus paragraph not replaced")
        write(rel, new, raw)
    rel = "split-bonus-calculator.html"
    if rel in os.listdir("."):
        raw = read(rel)
        new = raw.replace(SPLIT_OLD, SPLIT_NEW)
        write(rel, new, raw)


def main():
    fix_finds_noindex()
    fix_nav()
    fix_sitemap()
    fix_loader()
    fix_ad_slots()
    fix_tw()
    for c in changed:
        print("  changed " + c)
    print("SUMMARY changed=%d" % len(changed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
