#!/usr/bin/env python3
"""Tell IndexNow search engines (Bing, Yandex, Seznam, Naver, Yep) which adeahub.co pages changed, so they recrawl them
within minutes instead of waiting for their next visit. Google does not use IndexNow; it reads sitemap.xml.

    python3 tools/indexnow.py --since 2026-12-01            # dry run: pages whose sitemap <lastmod> is on/after the date
    python3 tools/indexnow.py --since 2026-12-01 --send     # submit them
    python3 tools/indexnow.py --all --send                  # every page in sitemap.xml (e.g. on launch day)
    python3 tools/indexnow.py --send https://adeahub.co/platform/

Run it only after a release is live on adeahub.co: the engines check https://adeahub.co/<KEY>.txt, and this script
refuses to send until that file answers with the key. The key is public by design (it only shows the request comes
from the site owner); it lives in public/<KEY>.txt. Needs only Python 3.
"""
import argparse, json, os, re, sys, urllib.request

KEY = "416ee850c83a114a1f96d016cfaee013"
HOST = "adeahub.co"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def sitemap():
    s = open(os.path.join(ROOT, "public", "sitemap.xml"), encoding="utf-8").read()
    return re.findall(r"<loc>([^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>", s)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("urls", nargs="*"); ap.add_argument("--since"); ap.add_argument("--all", action="store_true")
    ap.add_argument("--send", action="store_true", help="actually submit (default: dry run)")
    a = ap.parse_args()
    urls = list(a.urls)
    if a.all: urls += [u for u, _ in sitemap()]
    if a.since: urls += [u for u, d in sitemap() if d >= a.since]
    urls = sorted(set(u for u in urls if u.startswith(f"https://{HOST}/")))
    if not urls: sys.exit("no adeahub.co URLs selected (use --since, --all or list URLs)")
    print("\n".join(urls)); print(f"{len(urls)} URL(s)")
    if not a.send: print("dry run: add --send to submit"); return
    key_url = f"https://{HOST}/{KEY}.txt"
    try: live = urllib.request.urlopen(key_url, timeout=20).read().decode().strip()
    except Exception as e: sys.exit(f"{key_url} is not reachable ({e}); is the release live on {HOST}?")
    if live != KEY: sys.exit(f"{key_url} does not contain the key; is this repo's release live on {HOST}?")
    body = json.dumps({"host": HOST, "key": KEY, "keyLocation": key_url, "urlList": urls}).encode()
    req = urllib.request.Request("https://api.indexnow.org/indexnow", data=body, headers={"Content-Type": "application/json; charset=utf-8"})
    with urllib.request.urlopen(req, timeout=30) as r: print("IndexNow answered", r.status, "(200/202 = accepted)")

if __name__ == "__main__":
    main()
