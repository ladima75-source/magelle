#!/usr/bin/env python3
"""Notify IndexNow only for changed canonical HTML after GitHub Pages publishes.
Checkpoint is an Actions artifact, not a commit to the storefront.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, unquote
from urllib.request import Request, urlopen, build_opener, HTTPRedirectHandler
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "ops/indexnow-config.json").read_text())
HOST = CONFIG["host"]
SITE = "https://" + HOST
BASELINE = CONFIG["baseline"]
KEYFILE = CONFIG["keyfile"]
ARTIFACT = "indexnow-checkpoint-v2"
REPORT = ROOT / "indexnow-run"
ENDPOINT = "https://api.indexnow.org/indexnow"

def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)

def api(path):
    return json.loads(subprocess.check_output(["gh", "api", path]))

def sha(value):
    if not re.fullmatch("[a-f0-9]{40}", value):
        raise ValueError("Invalid commit")
    return value

def ancestor(old, new):
    return subprocess.run(["git", "merge-base", "--is-ancestor", sha(old), sha(new)], cwd=ROOT).returncode == 0

def blob(ref, path):
    return git("show", sha(ref) + ":" + path)

def sitemap(data):
    root = ET.fromstring(data)
    if root.tag.rsplit("}", 1)[-1] != "urlset":
        raise ValueError("Expected URL sitemap, not index")
    result = {}
    for node in root:
        loc = next((c.text for c in node if c.tag.rsplit("}", 1)[-1] == "loc"), None)
        if not loc:
            raise ValueError("Missing sitemap URL")
        u = urlsplit(loc.strip())
        if u.scheme != "https" or u.netloc != HOST or u.query or u.fragment or not u.path.startswith("/"):
            raise ValueError("Unexpected sitemap URL")
        path = unquote(u.path).lstrip("/")
        if ".." in path.split("/") or "\\" in path:
            raise ValueError("Invalid sitemap path")
        path = path + "index.html" if not path or path.endswith("/") else path
        if not path.endswith(".html"):
            raise ValueError("Non-HTML sitemap URL")
        result[loc.strip()] = path
    if not result:
        raise ValueError("Empty sitemap")
    return result

def plan(old, new):
    before = sitemap(blob(old, "sitemap.xml"))
    after = sitemap(blob(new, "sitemap.xml"))
    changed = set(git("diff", "--name-only", "--no-renames", "-z", old, new).decode().split("\0"))
    added = sorted(after.keys() - before.keys())
    removed = sorted(before.keys() - after.keys())
    updated = sorted(u for u in before.keys() & after.keys() if after[u] in changed)
    return {"added": added, "updated": updated, "removed": removed}, after

def checkpoint():
    repo = os.environ["GITHUB_REPOSITORY"]
    items = api(f"repos/{repo}/actions/artifacts?name={ARTIFACT}&per_page=100").get("artifacts", [])
    for item in sorted(items, key=lambda a: a["id"], reverse=True):
        run = item.get("workflow_run") or {}
        if item.get("expired") or not run.get("id") or run.get("head_branch") != "main":
            continue
        with tempfile.TemporaryDirectory() as temp:
            subprocess.run(["gh", "run", "download", str(run["id"]), "--name", ARTIFACT,
                            "--repo", repo, "--dir", temp], check=True)
            record = json.loads((Path(temp) / "checkpoint.json").read_text())
        if record.get("host") != HOST:
            raise ValueError("Wrong checkpoint host")
        return sha(record["published_sha"])
    return sha(BASELINE)

def published():
    repo = os.environ["GITHUB_REPOSITORY"]
    wanted = os.environ.get("GITHUB_SHA", "") if os.environ.get("GITHUB_EVENT_NAME") == "push" else ""
    for attempt in range(24):
        runs = api(f"repos/{repo}/actions/runs?branch=main&event=dynamic&status=success&per_page=50").get("workflow_runs", [])
        good = [r for r in runs if r.get("name") == "pages build and deployment" and r.get("conclusion") == "success"]
        if good:
            latest = sha(max(good, key=lambda r: r["id"])["head_sha"])
            # A newer successful deployment may subsume the triggering push.
            if not wanted or ancestor(wanted, latest):
                return latest
        if attempt < 23:
            time.sleep(10)
    raise RuntimeError("No matching successful Pages deployment; checkpoint unchanged")

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def request(url, payload=None):
    req = Request(url, data=payload, headers={"User-Agent":"BB610-IndexNow/2.0",
                  "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-cache"},
                  method="POST" if payload is not None else "GET")
    try:
        with build_opener(NoRedirect()).open(req, timeout=20) as r:
            return r.status, r.read(8_000_001)
    except HTTPError as e:
        status = e.code
        e.close()
        return status, b""

def normal(data):
    return data.replace(b"\r\n", b"\n").rstrip(b"\n")

def verify_live(new, after, delta):
    code, body = request(SITE + "/sitemap.xml")
    if code != 200 or sitemap(body) != after:
        raise RuntimeError("Published sitemap differs from deployed commit")
    key = KEYFILE.removesuffix(".txt")
    if not re.fullmatch("[a-fA-F0-9]{8,128}", key) or blob(new, KEYFILE).decode().strip() != key:
        raise ValueError("Invalid existing IndexNow key file")
    code, body = request(SITE + "/" + KEYFILE)
    if code != 200 or body.decode().strip() != key:
        raise RuntimeError("Live IndexNow key mismatch")
    # Check updated and added canonical HTML against the published commit. Never
    # submit while GitHub Pages/CDN is still serving old content.
    for url in delta["added"] + delta["updated"]:
        code, body = request(url)
        if code != 200 or normal(body) != normal(blob(new, after[url])):
            raise RuntimeError("Live canonical HTML differs: " + url)
    return key

def submit(urls, key, report):
    for offset in range(0, len(urls), 10000):
        batch = urls[offset:offset+10000]
        payload = json.dumps({"host":HOST, "key":key, "keyLocation":SITE+"/"+KEYFILE,
                              "urlList":batch}).encode()
        code = None
        for attempt in range(3):
            try:
                code, _ = request(ENDPOINT, payload)
            except (URLError, TimeoutError, OSError):
                # Delivery ambiguous; do not automatically repeat a possibly accepted request.
                report["batches"].append({"count":len(batch), "status":"delivery_unknown"})
                raise RuntimeError("IndexNow delivery unknown; review artifact before retry") from None
            if code not in (429, 500, 502, 503, 504):
                break
            if attempt < 2:
                time.sleep(30 * (attempt + 1))
        report["batches"].append({"count":len(batch), "http_status":code,
                                  "accepted":code in (200,202), "urls":batch})
        if code not in (200,202):
            raise RuntimeError("IndexNow HTTP " + str(code))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--before")
    parser.add_argument("--after")
    args = parser.parse_args()
    REPORT.mkdir(exist_ok=True)
    record = {"host":HOST,"status":"failed","batches":[],"note":"Acceptance does not guarantee indexing"}
    try:
        if args.dry_run:
            old = sha(args.before or BASELINE)
            new = sha(args.after or git("rev-parse","HEAD").decode().strip())
        else:
            if os.environ.get("GITHUB_REF") != "refs/heads/main":
                raise RuntimeError("Live submission only on main")
            old, new = checkpoint(), published()
        record.update(before=old, published_sha=new)
        if not ancestor(old,new):
            raise RuntimeError("Checkpoint is not ancestor of published commit; manual review needed")
        delta, after = plan(old,new)
        record["changes"] = delta
        urls = sorted(set(sum(delta.values(), [])))
        record["url_count"] = len(urls)
        if args.dry_run:
            record["status"] = "dry_run"
        else:
            key = verify_live(new, after, delta)
            record["live_key_verified"] = True
            if urls:
                submit(urls, key, record)
            record["status"] = "accepted" if urls else "no_changes"
            (REPORT / "checkpoint.json").write_text(json.dumps({"host":HOST,"published_sha":new}))
    finally:
        (REPORT / "report.json").write_text(json.dumps(record, ensure_ascii=False, indent=2))
        print(json.dumps({"host":HOST,"status":record["status"],"url_count":record.get("url_count"),
                          "batches":[{k:v for k,v in b.items() if k!="urls"} for b in record["batches"]]}))

if __name__ == "__main__":
    main()
