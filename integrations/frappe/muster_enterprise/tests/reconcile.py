"""Operator CLI for a dedicated host. Never import this from Frappe."""
import argparse
import fcntl
import hashlib
import http.client
import json
import os
import re
import socket
import subprocess
import time
from pathlib import Path


def _compose(spec, key, action):
    args = ["up", "--detach"] if action == "up" else ["restart", "index"]
    subprocess.run(["docker", "--host", "unix:///var/run/docker.sock", "compose",
                    "--project-name", spec["name"], "-f", "-", *args],
                   check=True, input=json.dumps(spec), text=True, stdout=subprocess.DEVNULL,
                   env={"HOME": os.environ["HOME"], "PATH": os.environ["PATH"],
                        "MUSTER_INDEX_KEY": key})


def _healthy(port):
    for _ in range(30):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            connection.request("GET", "/health")
            if connection.getresponse().status == 200:
                return True
        except (OSError, http.client.HTTPException):
            pass
        finally:
            connection.close()
        time.sleep(2)
    return False


def apply(policy):
    port, image, site = policy["port"], policy["image"], policy["site"]
    root = Path(policy["state"])
    if (socket.gethostname() != policy["host"] or not root.is_absolute()
            or not isinstance(site, str) or not site.strip() or not 1024 <= port <= 65535
            or not re.fullmatch(r"images\.hindsight\.ai/hindsight@sha256:[a-f0-9]{64}", image)):
        raise PermissionError("Invalid deployment policy or unapproved host")
    settings = json.loads(Path(policy["site_config"]).read_text())
    key = settings.get("muster_hindsight_key", "")
    if not isinstance(key, str) or len(key) < 32:
        raise PermissionError("Provision a private index key before deployment")
    name = "muster-" + hashlib.sha256(site.encode()).hexdigest()[:24]
    spec = {"name": name, "services": {"index": {
        "image": image, "restart": "unless-stopped", "ports": [f"127.0.0.1:{port}:8888"],
        "environment": {"HINDSIGHT_API_TENANT_EXTENSION":
                            "hindsight_api.extensions.builtin.tenant:ApiKeyTenantExtension",
                        "HINDSIGHT_API_TENANT_API_KEY": "${MUSTER_INDEX_KEY:?Missing index key}",
                        "HINDSIGHT_API_LLM_PROVIDER": "none",
                        "HINDSIGHT_API_RETAIN_EXTRACTION_MODE": "chunks",
                        "HINDSIGHT_API_ENABLE_OBSERVATIONS": "false",
                        "HINDSIGHT_API_STORE_DOCUMENT_TEXT": "true"},
        "volumes": ["data:/home/hindsight/.pg0"],
    }}, "volumes": {"data": {}}}
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root / "deployment.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        record = root / "destination.json"
        markers = root / "withdrawals"
        destination = dict(site=site, port=port, host=policy["host"])
        if record.exists():
            if json.loads(record.read_text()) != destination or not markers.is_dir():
                raise PermissionError("Destination changed or withdrawal storage lost")
        else:
            markers.mkdir(mode=0o700, exist_ok=True)
            temporary = root / "destination.tmp"
            temporary.write_text(json.dumps(destination))
            temporary.replace(record)
        _compose(spec, key, "up")
        if not _healthy(port):
            _compose(spec, key, "restart")
            if not _healthy(port):
                raise RuntimeError("Private index unavailable after restart")
        return {"muster_hindsight_url": f"http://127.0.0.1:{port}",
                "muster_hindsight_state": str(markers)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("policy", type=Path)
    print(json.dumps(apply(json.loads(parser.parse_args().policy.read_text())), indent=2))
