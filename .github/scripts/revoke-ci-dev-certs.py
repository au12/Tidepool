#!/usr/bin/env python3
"""Revokes Apple Development certificates that earlier CI runs left behind.

Signing an archive with automatic signing and an App Store Connect API key makes Xcode create a new
Apple Development certificate on every fresh runner ("Created via API"). The runner is thrown away,
the certificate stays, and after a handful of runs Apple refuses to make another ("Your account has
reached the maximum number of certificates"). This removes those certificates once they are more than
an hour old, so a run in progress (in this repo or another) keeps its own.

Never fails the build: any problem is printed as a warning.
Environment: APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, and KEY_PATH (the .p8 file).
"""
import base64
import datetime
import json
import os
import subprocess
import sys
import time
import urllib.request

API = "https://api.appstoreconnect.apple.com/v1"


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def token() -> str:
    now = int(time.time())
    head = b64(json.dumps({"alg": "ES256", "kid": os.environ["APPLE_API_KEY_ID"], "typ": "JWT"}).encode())
    body = b64(json.dumps({"iss": os.environ["APPLE_API_ISSUER_ID"], "iat": now, "exp": now + 600, "aud": "appstoreconnect-v1"}).encode())
    der = subprocess.run(["openssl", "dgst", "-sha256", "-sign", os.environ["KEY_PATH"]],
                         input=f"{head}.{body}".encode(), capture_output=True, check=True).stdout
    # DER SEQUENCE { INTEGER r, INTEGER s } -> the 64 raw bytes JWS wants
    i = 2 if der[1] < 0x80 else 2 + (der[1] & 0x7F)
    parts = []
    for _ in range(2):
        if der[i] != 0x02:
            raise ValueError("unexpected signature encoding")
        n = der[i + 1]
        parts.append(der[i + 2:i + 2 + n].lstrip(b"\0").rjust(32, b"\0"))
        i += 2 + n
    return f"{head}.{body}.{b64(parts[0] + parts[1])}"


def call(method: str, url: str, jwt: str):
    req = urllib.request.Request(url, method=method, headers={"Authorization": f"Bearer {jwt}"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
        return json.loads(data) if data else None


def main() -> None:
    jwt = token()
    every = call("GET", f"{API}/certificates?limit=200", jwt).get("data", [])
    kinds = {}
    for c in every:
        t = c.get("attributes", {}).get("certificateType", "?")
        kinds[t] = kinds.get(t, 0) + 1
    print("Certificates on the account: " + (", ".join(f"{k} {v}" for k, v in sorted(kinds.items())) or "none"))
    certs = [c for c in every if c.get("attributes", {}).get("certificateType") in ("DEVELOPMENT", "IOS_DEVELOPMENT")]
    now = datetime.datetime.now(datetime.timezone.utc)
    removed = 0
    for c in certs:
        a = c.get("attributes", {})
        names = f'{a.get("name", "")} {a.get("displayName", "")}'
        if "Created via API" not in names:
            print(f"Kept {names.strip()}: not made by CI")
            continue  # someone's own Mac: leave it
        try:
            expires = datetime.datetime.fromisoformat(a["expirationDate"].replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue
        made = expires - datetime.timedelta(days=365)
        if now - made < datetime.timedelta(hours=1):
            print(f"Kept {names.strip()}: made less than an hour ago, perhaps by a run happening now")
            continue  # possibly a run happening now
        call("DELETE", f'{API}/certificates/{c["id"]}', jwt)
        removed += 1
    print(f"Revoked {removed} development certificate(s) left by earlier CI runs; {len(certs) - removed} kept.")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001 - this step must never fail a build
        print(f"::warning::Couldn't tidy up old CI certificates: {e}")
    sys.exit(0)
