#!/usr/bin/env python3
"""Provision the lean Track B GNS3 labs through the v3 REST API."""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / "deploy/gns3/.local"
QEMU_OPTIONS = (
    "-nographic -global virtio-net-pci.csum=off "
    "-global virtio-net-pci.gso=off -global virtio-net-pci.guest_csum=off"
)
MIN_ADMIN_PASSWORD_LENGTH = 12


class GNS3:
    def __init__(self, base: str, user: str, password: str):
        self.base = base.rstrip("/")
        self.token = ""
        self.token = self.request(
            "POST",
            "/access/users/authenticate",
            {"username": user, "password": password},
            auth=False,
        )["access_token"]

    def request(self, method: str, path: str, body=None, auth: bool = True, query: str = ""):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if auth and self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(
            self.base + path + query, data=data, headers=headers, method=method
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                raw = resp.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")
            raise RuntimeError(f"GNS3 {method} {path}{query} failed ({exc.code}): {detail}") from exc

    def get(self, path: str):
        return self.request("GET", path)

    def post(self, path: str, body=None, query: str = ""):
        return self.request("POST", path, body=body, query=query)

    def put(self, path: str, body):
        return self.request("PUT", path, body=body)

    def delete(self, path: str):
        return self.request("DELETE", path)


def controller_config() -> tuple[str, str, str]:
    url = os.getenv("GNS3_URL")
    user = os.getenv("GNS3_USERNAME")
    password = os.getenv("GNS3_PASSWORD")
    if url and user and password:
        return url, user, password
    config = Path.home() / ".config/GNS3/3.1/gns3_gui.conf"
    if not config.exists():
        raise RuntimeError(
            "Set GNS3_URL, GNS3_USERNAME, and GNS3_PASSWORD or provide ~/.config/GNS3/3.1/gns3_gui.conf"
        )
    ctrl = json.loads(config.read_text())["Controller"]
    return (
        url or f"http://{ctrl.get('host', '127.0.0.1')}:{ctrl.get('port', 3080)}/v3",
        user or ctrl["username"],
        password or ctrl["password"],
    )


def wg_keys() -> tuple[str, str]:
    try:
        private = subprocess.check_output(["wg", "genkey"], text=True).strip()
        public = subprocess.run(
            ["wg", "pubkey"], input=private + "\n", text=True, capture_output=True, check=True
        ).stdout.strip()
        return private, public
    except (FileNotFoundError, subprocess.CalledProcessError) as exc:
        raise RuntimeError("wg (wireguard-tools) is required to generate the lab gateway key") from exc


def password_override(cli_value: str | None, env_name: str) -> str | None:
    return cli_value if cli_value is not None else (os.getenv(env_name) or None)


def validate_passwords(admin_password: str | None, mikrotik_password: str | None) -> tuple[str | None, str | None]:
    if admin_password is not None:
        admin_password = admin_password.strip()
        if len(admin_password) < MIN_ADMIN_PASSWORD_LENGTH:
            raise RuntimeError(
                f"SEED_ADMIN_PASSWORD / --admin-password must be at least {MIN_ADMIN_PASSWORD_LENGTH} "
                "characters long (required by Rain/admin/src/seed.ts)"
            )
    if mikrotik_password is not None:
        mikrotik_password = mikrotik_password.strip()
        if not mikrotik_password or any(c in mikrotik_password for c in '\r\n"'):
            raise RuntimeError(
                "MIKROTIK_ADMIN_PASSWORD / --mikrotik-password must be non-empty and must not contain "
                "CR, LF, or double quotes"
            )
    return admin_password, mikrotik_password


def load_secrets(
    admin_password: str | None = None, mikrotik_password: str | None = None
) -> tuple[dict[str, str], str | None]:
    LOCAL.mkdir(parents=True, exist_ok=True)
    os.chmod(LOCAL, 0o700)
    path = LOCAL / "lab-secrets.json"
    data = json.loads(path.read_text()) if path.exists() else {}
    prev_mt = data.get("mikrotik_admin_password")
    if "wg_private_key" not in data or "wg_public_key" not in data:
        data["wg_private_key"], data["wg_public_key"] = wg_keys()
    for key, nbytes in [
        ("postgres_password", 24),
        ("jwt_secret", 48),
        ("refresh_secret", 48),
        ("daemon_shared_secret", 24),
        ("totp_encryption_key", 32),
    ]:
        data.setdefault(key, secrets.token_hex(nbytes))
    admin_override, mt_override = validate_passwords(
        password_override(admin_password, "SEED_ADMIN_PASSWORD"),
        password_override(mikrotik_password, "MIKROTIK_ADMIN_PASSWORD"),
    )
    data["seed_admin_password"] = admin_override or data.get("seed_admin_password") or secrets.token_hex(12)
    data["mikrotik_admin_password"] = mt_override or data.get("mikrotik_admin_password") or secrets.token_hex(12)
    data["seed_admin_password"], data["mikrotik_admin_password"] = validate_passwords(
        data["seed_admin_password"], data["mikrotik_admin_password"]
    )
    data.setdefault("seed_admin_username", "admin")
    path.write_text(json.dumps(data, indent=2) + "\n")
    os.chmod(path, 0o600)
    return data, prev_mt if prev_mt and prev_mt != data["mikrotik_admin_password"] else None


def load_lab_agent_release() -> dict[str, str] | None:
    path = LOCAL / "agent-release.env"
    if not path.exists():
        return None
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    keys = ("SEED_AGENT_VERSION", "SEED_AGENT_FILENAME", "SEED_AGENT_SHA256")
    return {key: values[key] for key in keys} if all(values.get(key) for key in keys) else None


def agent_env_lines(agent_release: dict[str, str] | None) -> list[str]:
    if not agent_release:
        return []
    return [
        f"SEED_AGENT_VERSION={agent_release['SEED_AGENT_VERSION']}",
        "SEED_AGENT_PLATFORM=windows-x64",
        f"SEED_AGENT_DOWNLOAD_URL=https://vpn.mango.lab/downloads/{agent_release['SEED_AGENT_FILENAME']}",
        f"SEED_AGENT_SHA256={agent_release['SEED_AGENT_SHA256']}",
        "SEED_AGENT_REQUIRED=false",
    ]


def write_envs(s: dict[str, str]) -> None:
    def write_file(name: str, values: dict[str, str]) -> None:
        p = LOCAL / name
        p.write_text("\n".join(f"{k}={v}" for k, v in values.items()) + "\n")
        os.chmod(p, 0o600)

    common = {
        "POSTGRES_USER": "mango",
        "POSTGRES_PASSWORD": s["postgres_password"],
        "POSTGRES_DB": "mangovpn",
        "JWT_SECRET": s["jwt_secret"],
        "REFRESH_SECRET": s["refresh_secret"],
        "TOTP_ENCRYPTION_KEY": s["totp_encryption_key"],
        "DAEMON_SHARED_SECRET": s["daemon_shared_secret"],
        "WG_PRIVATE_KEY": s["wg_private_key"],
        "WG_SERVER_PUBLIC_KEY": s["wg_public_key"],
        "WG_DNS": "",
        "CORS_ORIGIN": "https://vpn.mango.lab",
        "VITE_API_URL": "https://vpn.mango.lab",
        "VITE_AGENT_URL": "http://127.0.0.1:47821",
        "SEED_ADMIN_USERNAME": s["seed_admin_username"],
        "SEED_ADMIN_PASSWORD": s["seed_admin_password"],
    }
    release = load_lab_agent_release()
    if release:
        common.update({line.split("=", 1)[0]: line.split("=", 1)[1] for line in agent_env_lines(release)})
    write_file(
        "b1.env",
        {
            **common,
            "WG_SERVER_ENDPOINT": "203.0.113.10:51820",
            "DATABASE_URL": f"postgresql://mango:{s['postgres_password']}@localhost:15432/mangovpn?schema=public",
        },
    )
    write_file(
        "b2-gateway.env",
        {
            "DAEMON_LISTEN_ADDR": "0.0.0.0:50051",
            "DAEMON_SHARED_SECRET": s["daemon_shared_secret"],
            "WG_PRIVATE_KEY": s["wg_private_key"],
            "WG_INTERFACE": "wg0",
            "WG_LISTEN_PORT": "51820",
            "WG_GATEWAY_CIDR": "10.13.13.1/24",
        },
    )


DOCKER_TEMPLATES = {
    "Mango Target Node": ("mango-gns3-target:local", "guest", 1),
    "Mango ALB Caddy": ("mango-gns3-alb-caddy:local", "guest", 1),
    "Mango ECS API": ("mango-gns3-ecs-api:local", "guest", 1),
    "Mango ECS Portal": ("mango-gns3-ecs-portal:local", "guest", 1),
    "Mango RDS Postgres": ("mango-gns3-rds-postgres:local", "guest", 1),
}

QEMU_TEMPLATES = {
    "Mango Cloud EC2 Server (B1)": (4096, 2, 3, "cloud-ec2-b1-seed.iso"),
    "Mango EC2 WG Gateway (B2)": (2048, 2, 2, "ec2-wg-gateway-b2-seed.iso"),
}


def discover_qemu_template(
    all_templates: list[dict],
    override: str | None,
    patterns: list[tuple[str, ...]],
    label: str,
) -> str:
    qemu_templates = [t for t in all_templates if t.get("template_type") == "qemu"]
    names = {t.get("name", "") for t in qemu_templates}
    if override:
        if override not in names:
            raise RuntimeError(
                f"Specified {label} template {override!r} not found. Available QEMU templates: {', '.join(sorted(names))}"
            )
        return override
    for t in qemu_templates:
        hay = f"{t.get('name', '')} {t.get('hda_disk_image', '')}".lower()
        if any(all(term in hay for term in group) for group in patterns):
            return t["name"]
    raise RuntimeError(
        f"Unable to auto-discover {label} QEMU template. Available QEMU templates: {', '.join(sorted(names))}"
    )


def ensure_lab_templates(api: GNS3, all_templates: list[dict]) -> dict[str, str]:
    api.get("/images?image_type=qemu")
    existing = {t["name"]: t for t in all_templates}
    ids = {t["name"]: t["template_id"] for t in all_templates}

    for name, (image, category, adapters) in DOCKER_TEMPLATES.items():
        payload = {
            "name": name,
            "template_type": "docker",
            "category": category,
            "compute_id": "local",
            "image": image,
            "adapters": adapters,
            "start_command": "",
            "environment": "",
            "console_type": "telnet",
            "aux_type": "none",
            "extra_configs": [],
        }
        res = (
            api.put(f"/templates/{existing[name]['template_id']}", payload)
            if name in existing
            else api.post("/templates", payload)
        )
        ids[name] = res["template_id"]

    for name, (ram, cpus, adapters, seed) in QEMU_TEMPLATES.items():
        payload = {
            "name": name,
            "template_type": "qemu",
            "category": "guest",
            "compute_id": "local",
            "qemu_path": "/usr/bin/qemu-system-x86_64",
            "platform": "x86_64",
            "linked_clone": True,
            "ram": ram,
            "cpus": cpus,
            "maxcpus": 4,
            "adapters": adapters,
            "adapter_type": "virtio-net-pci",
            "port_name_format": "eth{0}",
            "console_type": "telnet",
            "hda_disk_image": "mango-ubuntu-24.04-25g.qcow2",
            "hda_disk_interface": "virtio",
            "cdrom_image": seed,
            "cdrom_interface": "ide",
            "options": QEMU_OPTIONS,
        }
        res = (
            api.put(f"/templates/{existing[name]['template_id']}", payload)
            if name in existing
            else api.post("/templates", payload)
        )
        ids[name] = res["template_id"]

    return ids


def node_specs(
    lab: str, s: dict[str, str], clients: dict[str, str], mikrotik_template: str
) -> list[dict]:
    out: list[dict] = []

    def add(
        name: str,
        template: str,
        x: int,
        y: int,
        env: str = "",
        kind: str = "docker",
        rsc: str | None = None,
    ) -> None:
        out.append(
            {"name": name, "template": template, "x": x, "y": y,
             "environment": env, "kind": kind, "rsc": rsc}
        )

    # Host Pseudo-ISP + three Windows desktop clients.
    add("host-isp", "Cloud", -920, 0, kind="cloud")
    add("internet-sw", "Ethernet switch", -700, 0, kind="switch")
    add("oob-nat", "NAT", -700, 220, kind="nat")

    add("isp-a-router", mikrotik_template, -480, -210, kind="mikrotik", rsc="isp-a.rsc")
    add("isp-a-sw", "Ethernet switch", -280, -210, kind="switch")
    add("admin-win11", clients["win11"], -80, -300, kind="qemu")
    add("client-win11", clients["win11"], -80, -120, kind="qemu")

    add("isp-b-router", mikrotik_template, -480, 230, kind="mikrotik", rsc="isp-b.rsc")
    add("isp-b-sw", "Ethernet switch", -280, 230, kind="switch")
    add("staff-win10", clients["win10"], -80, 230, kind="qemu")

    if lab == "b1":
        add("cloud-ec2-server", "Mango Cloud EC2 Server (B1)", 140, 0, kind="qemu")
        add("vpc-router", mikrotik_template, 420, 0, kind="mikrotik", rsc="vpc-b1.rsc")
        add("target-admin", "Mango Target Node", 680, -140, "ZONE=admin")
        add("target-staff", "Mango Target Node", 680, 0, "ZONE=staff")
        add("target-client", "Mango Target Node", 680, 140, "ZONE=client")
    else:
        ecs_api_env = "\n".join(
            [
                "NODE_IP=10.50.10.11/24",
                "NODE_GW=10.50.10.1",
                "DB_HOST=10.50.10.13",
                "NODE_ENV=production",
                "PORT=4000",
                f"DATABASE_URL=postgresql://mango:{s['postgres_password']}@10.50.10.13:5432/mangovpn?schema=public",
                f"JWT_SECRET={s['jwt_secret']}",
                f"REFRESH_SECRET={s['refresh_secret']}",
                f"TOTP_ENCRYPTION_KEY={s['totp_encryption_key']}",
                f"DAEMON_SHARED_SECRET={s['daemon_shared_secret']}",
                "VPN_DAEMON_URL=http://10.50.1.20:50051",
                f"WG_SERVER_PUBLIC_KEY={s['wg_public_key']}",
                "WG_SERVER_ENDPOINT=203.0.113.20:51820",
                "WG_DNS=",
                "CORS_ORIGIN=https://vpn.mango.lab",
                "SEED_ON_BOOT=true",
                f"SEED_ADMIN_USERNAME={s['seed_admin_username']}",
                f"SEED_ADMIN_PASSWORD={s['seed_admin_password']}",
                *agent_env_lines(load_lab_agent_release()),
            ]
        )
        ecs_portal_env = "\n".join(
            [
                "NODE_IP=10.50.10.12/24",
                "NODE_GW=10.50.10.1",
                "VITE_API_URL=https://vpn.mango.lab",
                "VITE_AGENT_URL=http://127.0.0.1:47821",
            ]
        )
        rds_env = "\n".join(
            [
                "NODE_IP=10.50.10.13/24",
                "NODE_GW=10.50.10.1",
                "POSTGRES_USER=mango",
                f"POSTGRES_PASSWORD={s['postgres_password']}",
                "POSTGRES_DB=mangovpn",
            ]
        )
        add("aws-igw", mikrotik_template, 140, 0, kind="mikrotik", rsc="aws-igw.rsc")
        add("pub-sw", "Ethernet switch", 320, -160, kind="switch")
        add("aws-alb", "Mango ALB Caddy", 520, -230, "NODE_IP=10.50.1.10/24\nNODE_GW=10.50.1.1")
        add("ec2-wg-gateway", "Mango EC2 WG Gateway (B2)", 520, -80, kind="qemu")
        add("priv-sw", "Ethernet switch", 320, 120, kind="switch")
        add("ecs-api", "Mango ECS API", 520, 50, ecs_api_env)
        add("ecs-portal", "Mango ECS Portal", 520, 150, ecs_portal_env)
        add("rds-postgres", "Mango RDS Postgres", 520, 250, rds_env)
        add("vpc-router", mikrotik_template, 760, 0, kind="mikrotik", rsc="vpc-b2.rsc")
        add("target-admin", "Mango Target Node", 1000, -140, "ZONE=admin")
        add("target-staff", "Mango Target Node", 1000, 0, "ZONE=staff")
        add("target-client", "Mango Target Node", 1000, 140, "ZONE=client")

    return out


def link_plan(lab: str) -> list[tuple[str, int, str, int]]:
    links = [
        ("host-isp", 0, "internet-sw", 0),
        ("isp-a-router", 0, "internet-sw", 0),
        ("isp-b-router", 0, "internet-sw", 0),
        ("isp-a-router", 1, "isp-a-sw", 0),
        ("admin-win11", 0, "isp-a-sw", 0),
        ("client-win11", 0, "isp-a-sw", 0),
        ("isp-b-router", 1, "isp-b-sw", 0),
        ("staff-win10", 0, "isp-b-sw", 0),
    ]
    if lab == "b1":
        links.extend(
            [
                ("cloud-ec2-server", 0, "internet-sw", 0),
                ("oob-nat", 0, "cloud-ec2-server", 2),
                ("cloud-ec2-server", 1, "vpc-router", 0),
                ("vpc-router", 1, "target-admin", 0),
                ("vpc-router", 2, "target-staff", 0),
                ("vpc-router", 3, "target-client", 0),
            ]
        )
    else:
        links.extend(
            [
                ("aws-igw", 0, "internet-sw", 0),
                ("aws-igw", 1, "pub-sw", 0),
                ("aws-igw", 2, "priv-sw", 0),
                ("aws-alb", 0, "pub-sw", 0),
                ("ec2-wg-gateway", 0, "pub-sw", 0),
                ("oob-nat", 0, "ec2-wg-gateway", 1),
                ("ecs-api", 0, "priv-sw", 0),
                ("ecs-portal", 0, "priv-sw", 0),
                ("rds-postgres", 0, "priv-sw", 0),
                ("vpc-router", 0, "aws-igw", 3),
                ("vpc-router", 1, "target-admin", 0),
                ("vpc-router", 2, "target-staff", 0),
                ("vpc-router", 3, "target-client", 0),
            ]
        )
    return links


def zone_drawings(lab: str) -> list[tuple[int, int, str]]:
    if lab == "b1":
        zones = [
            (-980, -410, 380, 840, "Host Pseudo-ISP (203.0.113.0/24)", "#38bdf8"),
            (-560, -410, 620, 410, "ISP-A Office/Home (192.168.10.0/24)", "#a78bfa"),
            (-560, 20, 620, 420, "ISP-B Remote/Cafe (192.168.20.0/24)", "#f472b6"),
            (80, -410, 480, 850, "Mock Cloud - Single EC2 (B1)", "#34d399"),
            (590, -410, 320, 850, "Private Target Zones", "#fbbf24"),
        ]
    else:
        zones = [
            (-980, -410, 380, 840, "Host Pseudo-ISP (203.0.113.0/24)", "#38bdf8"),
            (-560, -410, 620, 410, "ISP-A Office/Home (192.168.10.0/24)", "#a78bfa"),
            (-560, 20, 620, 420, "ISP-B Remote/Cafe (192.168.20.0/24)", "#f472b6"),
            (80, -410, 760, 850, "Mock Cloud - AWS VPC 10.50.0.0/16 (B2)", "#34d399"),
            (880, -410, 320, 850, "Private Target Zones", "#fbbf24"),
        ]
    out = []
    for x, y, w, h, title, color in zones:
        svg = (
            f'<svg width="{w}" height="{h}">'
            f'<rect x="2" y="2" width="{w - 4}" height="{h - 4}" rx="12" '
            f'fill="{color}" fill-opacity="0.06" stroke="{color}" stroke-width="2" stroke-dasharray="8 4"/>'
            f'<text x="16" y="28" fill="{color}" font-family="sans-serif" font-size="14" font-weight="bold">{title}</text>'
            f"</svg>"
        )
        out.append((x, y, svg))
    return out


def close_other_mango_projects(api: GNS3, projects: dict[str, dict], target_name: str) -> None:
    for name, proj in projects.items():
        if name.startswith("Mango-VPN-") and name != target_name and proj.get("status") == "opened":
            api.post(f"/projects/{proj['project_id']}/close")


class RouterOSTelnet:
    """Small telnet client which removes IAC negotiation before RouterOS sees it."""

    PROMPT_RE = re.compile(r"\[[^\r\n]+@[^\r\n]+\]\s*[>#]\s*$")

    def __init__(self, port: int):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
        self.sock.settimeout(1)
        self.buf = bytearray()

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass

    def send(self, text: str) -> None:
        """Send a text line terminated by a single CR (not CRLF)."""
        self.sock.sendall(text.encode("utf-8") + b"\r")

    def send_raw(self, raw: bytes) -> None:
        """Send raw bytes for single-key / control inputs (e.g. b'n', b'q', b'\\x03')."""
        self.sock.sendall(raw)

    def interrupt(self) -> None:
        self.send_raw(b"\x03")

    def _read(self) -> str:
        try:
            data = self.sock.recv(4096)
        except socket.timeout:
            return ""
        if not data:
            raise RuntimeError("MikroTik console closed the connection")
        self.buf.extend(data)
        output = bytearray()
        i = 0
        while i < len(self.buf):
            byte = self.buf[i]
            if byte != 0xff:
                output.append(byte)
                i += 1
                continue
            if i + 1 >= len(self.buf):
                break
            command = self.buf[i + 1]
            if command == 0xff:
                output.append(0xff)
                i += 2
            elif command in (251, 252, 253, 254):
                if i + 2 >= len(self.buf):
                    break
                # Refuse options. RouterOS still receives no negotiation bytes.
                reply = 254 if command in (251, 252) else 252
                self.sock.sendall(bytes((0xff, reply, self.buf[i + 2])))
                i += 3
            elif command == 250:  # subnegotiation: consume through IAC SE
                end = self.buf.find(b"\xff\xf0", i + 2)
                if end < 0:
                    break
                i = end + 2
            else:
                i += 2
        del self.buf[:i]
        text = output.decode("utf-8", "replace")
        # Strip full ANSI CSI sequences and any stray ESC bytes.
        text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
        text = text.replace("\x1b", "")
        return text

    def wait_for(self, pattern: str, timeout: float = 90, nudge: bool = False) -> str:
        deadline = time.monotonic() + timeout
        text = ""
        next_nudge = time.monotonic() + 5
        compiled = re.compile(pattern, re.I | re.S)
        while time.monotonic() < deadline:
            text += self._read()
            if compiled.search(text):
                return text
            if re.search(r"--?\s*press enter\s*\(q to abort\)", text, re.I):
                self.send_raw(b"q")
                text = ""
                continue
            if nudge and time.monotonic() >= next_nudge:
                self.send_raw(b"\r")
                next_nudge = time.monotonic() + 5
        raise RuntimeError(f"Timed out waiting for MikroTik console pattern {pattern!r}; output: {text[-500:]}")

    def login(self, password: str, previous_password: str | None = None, timeout: float = 180) -> bool:
        """Single deterministic state-machine login loop.

        Handles the full first-boot CHR sequence: EULA pager, license
        agreement, empty-password default, password change, and normal
        password authentication -- all in one loop with no sequential
        if/elif branches that can race the console.

        Returns True only when previous_password was the candidate that authenticated.
        """
        candidates = ["", password]
        if previous_password and previous_password != password:
            candidates.append(previous_password)
        candidate_idx = 0
        last_sent_idx: int | None = None
        deadline = time.monotonic() + timeout
        text = ""
        last_data_time = time.monotonic()
        while time.monotonic() < deadline:
            chunk = self._read()
            if chunk:
                text += chunk
                last_data_time = time.monotonic()
            # Check trailing/current buffer states on each iteration.
            if self.PROMPT_RE.search(text):
                return last_sent_idx == 2  # authenticated!
            if re.search(r'\[""\.\.\.', text):
                self.send_raw(b"\x03")
                text = ""
                continue
            if re.search(r"--?\s*press enter\s*\(q to abort\)", text, re.I):
                self.send_raw(b"q")
                text = ""
                continue
            if re.search(r"Press ENTER to continue", text, re.I):
                self.send_raw(b"\r")
                text = ""
                continue
            if re.search(r"Do you want to see the software license\?", text, re.I):
                self.send_raw(b"n")
                text = ""
                continue
            if re.search(r"repeat new password>", text, re.I):
                self.send(password)
                text = ""
                continue
            if re.search(r"same as old", text, re.I):
                self.send_raw(b"\x03")
                text = ""
                continue
            if re.search(r"new password>", text, re.I):
                self.send(password)
                text = ""
                continue
            if re.search(r"Login failed", text, re.I):
                text = ""
                continue
            if re.search(r"Password:\s*$", text, re.I):
                if candidate_idx >= len(candidates):
                    raise RuntimeError("MikroTik console rejected all candidate passwords")
                self.send(candidates[candidate_idx])
                last_sent_idx = candidate_idx
                candidate_idx += 1
                text = ""
                continue
            if re.search(r"Login:\s*$", text, re.I):
                # 'c' disables colors, 't' sets dumb terminal -- eliminates
                # VT100 control codes and 80-col line wrapping.
                self.send("admin+ct")
                text = ""
                continue
            # Only nudge with CR after >= 5s of total silence when no
            # interactive prompt is waiting for input.
            interactive_waiting = re.search(
                r"Password:|new password>|repeat new password>|software license", text, re.I
            )
            if not interactive_waiting and not chunk and time.monotonic() - last_data_time >= 5:
                self.send_raw(b"\r")
                last_data_time = time.monotonic()
        raise RuntimeError(f"Timed out during MikroTik console login; output: {text[-700:]}")


def router_specs(lab: str, mikrotik_template: str) -> list[dict]:
    files = {"isp-a-router": "isp-a.rsc", "isp-b-router": "isp-b.rsc"}
    if lab == "b1":
        files["vpc-router"] = "vpc-b1.rsc"
    else:
        files.update({"vpc-router": "vpc-b2.rsc", "aws-igw": "aws-igw.rsc"})
    return [{"name": name, "template": mikrotik_template, "rsc": filename} for name, filename in files.items()]


def rsc_commands(filename: str) -> list[str]:
    path = ROOT / "deploy/gns3/mikrotik" / filename
    if not path.exists():
        raise RuntimeError(f"Missing MikroTik configuration: {path}")
    return [line.strip() for line in path.read_text().splitlines() if line.strip() and not line.lstrip().startswith("#")]


REQUIRED_ETHERNET_INTERFACES = {
    "isp-a.rsc": ("ether1", "ether2"),
    "isp-b.rsc": ("ether1", "ether2"),
    "vpc-b1.rsc": ("ether1", "ether2", "ether3", "ether4"),
    "vpc-b2.rsc": ("ether1", "ether2", "ether3", "ether4"),
    "aws-igw.rsc": ("ether1", "ether2", "ether3", "ether4"),
}


def wait_for_ethernet_interfaces(conn: RouterOSTelnet, node_name: str, interfaces: tuple[str, ...], timeout: float = 30) -> None:
    deadline = time.monotonic() + timeout
    while True:
        conn.send("/interface ethernet print")
        output = conn.wait_for(conn.PROMPT_RE.pattern, 30)
        missing = [iface for iface in interfaces if not re.search(rf"\b{iface}\b", output)]
        if not missing:
            return
        if time.monotonic() >= deadline:
            raise RuntimeError(f"{node_name} did not register Ethernet interfaces within {timeout:g}s: missing {', '.join(missing)}")
        time.sleep(0.5)


def configure_router(node: dict, filename: str, password: str, previous_password: str | None = None) -> None:
    port = node.get("console")
    if not port:
        raise RuntimeError(f"MikroTik node {node.get('name')} has no telnet console port")
    conn = None
    try:
        deadline = time.monotonic() + 90
        last_error = None
        while time.monotonic() < deadline:
            try:
                conn = RouterOSTelnet(int(port))
                break
            except OSError as exc:
                last_error = exc
                time.sleep(1)
        if conn is None:
            raise RuntimeError(f"Unable to connect to {node['name']} console {port}: {last_error}")

        errors = re.compile(
            r"syntax error|bad command name|failure:|expected end of command|"
            r"input does not match any value|ambiguous value|invalid value",
            re.I,
        )
        if conn.login(password, previous_password=previous_password):
            conn.send(f'/user set [find name=admin] password="{password}"')
            result = conn.wait_for(conn.PROMPT_RE.pattern, 30)
            if errors.search(result):
                raise RuntimeError(f"{node['name']} rejected the admin password rotation")
            print(f"Rotated the MikroTik admin password on {node['name']}")
        wait_for_ethernet_interfaces(conn, node["name"], REQUIRED_ETHERNET_INTERFACES[filename])
        for command in rsc_commands(filename):
            conn.send(command)
            result = conn.wait_for(r"\[[^\r\n]+@[^\r\n]+\]\s*[>#]\s*$", 30)
            if errors.search(result):
                raise RuntimeError(f"{node['name']} rejected {command!r}: {result[-500:]}")

        checks = ["/system identity print", "/ip address print"]
        expected = {
            "isp-a.rsc": ["isp-a-router", "203.0.113.21", "192.168.10.1"],
            "isp-b.rsc": ["isp-b-router", "203.0.113.22", "192.168.20.1"],
            "vpc-b1.rsc": ["vpc-router", "172.28.0.1", "10.99.0.1", "10.20.0.1", "10.30.0.1"],
            "vpc-b2.rsc": ["vpc-router", "172.28.0.1", "10.99.0.1", "10.20.0.1", "10.30.0.1"],
            "aws-igw.rsc": ["aws-igw", "203.0.113.2", "203.0.113.10", "203.0.113.20", "10.50.1.1", "10.50.10.1", "172.28.0.2"],
        }[filename]
        verification = ""
        for command in checks:
            conn.send(command)
            verification += conn.wait_for(r"\[[^\r\n]+@[^\r\n]+\]\s*[>#]\s*$", 30)
        missing = [value for value in expected if value not in verification]
        if missing:
            raise RuntimeError(f"{node['name']} verification missing {', '.join(missing)}: {verification[-1000:]}")
        print(f"Configured and verified {node['name']} ({filename})")
    finally:
        if conn:
            try:
                conn.send("/quit")
                time.sleep(0.5)
                conn._read()
            except (OSError, RuntimeError):
                pass
            conn.close()


def node_is_running(node: dict) -> bool:
    return node.get("status") in {"started", "running"} or node.get("node_type") == "dynamips" and node.get("status") == "started"


def toggle_vpc_internet(api: GNS3, action: str, mikrotik_password: str) -> None:
    project_name = "Mango-VPN-TrackB2-AWS-VPC"
    projects = {p["name"]: p for p in api.get("/projects")}
    project = projects.get(project_name)
    if not project:
        raise RuntimeError(f"GNS3 project {project_name} must already exist")
    pid = project["project_id"]
    if project.get("status") != "opened":
        api.post(f"/projects/{pid}/open")
    nodes = {n["name"]: n for n in api.get(f"/projects/{pid}/nodes")}
    node = nodes.get("aws-igw")
    if not node:
        raise RuntimeError(f"GNS3 project {project_name} is missing aws-igw")
    if not node_is_running(node):
        raise RuntimeError("GNS3 aws-igw node must be running for --vpc-internet")
    port = node.get("console")
    if not port:
        raise RuntimeError("GNS3 aws-igw node has no telnet console port")
    command = {
        "on": '/ip firewall filter enable [find comment="vpc-internet-egress"]',
        "off": '/ip firewall filter disable [find comment="vpc-internet-egress"]',
        "status": ':put [/ip firewall filter get [find comment="vpc-internet-egress"] disabled]',
    }[action]
    conn = RouterOSTelnet(int(port))
    try:
        conn.login(mikrotik_password)
        conn.send(command)
        output = conn.wait_for(conn.PROMPT_RE.pattern, 30)
    finally:
        conn.close()
    if action == "status":
        enabled = bool(re.search(r"(?m)^\s*false\s*$", output.replace("\r", "\n")))
        print(f"vpc-internet: {'on' if enabled else 'off'}")
    else:
        print(f"vpc-internet: {action}")


def start_node(api: GNS3, pid: str, node: dict) -> None:
    if not node_is_running(node):
        api.post(f"/projects/{pid}/nodes/{node['node_id']}/start", query="?wait=true")
        time.sleep(0.2)
    node["status"] = "started"


def stop_node(api: GNS3, pid: str, node: dict) -> None:
    if node_is_running(node):
        api.post(f"/projects/{pid}/nodes/{node['node_id']}/stop", query="?wait=true")
    node["status"] = "stopped"


def configure_routers(api: GNS3, pid: str, lab: str, mikrotik_template: str, password: str, nodes: dict[str, dict], previously_running: dict[str, bool], previous_password: str | None = None) -> None:
    specs = router_specs(lab, mikrotik_template)
    for spec in specs:
        if spec["name"] not in nodes:
            raise RuntimeError(f"Project is missing MikroTik router node {spec['name']}")
        start_node(api, pid, nodes[spec["name"]])
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(specs)) as pool:
        jobs = [
            pool.submit(configure_router, nodes[sp["name"]], sp["rsc"], password, previous_password)
            for sp in specs
        ]
        for job in jobs:
            job.result()
    if not previously_running:
        return
    for spec in specs:
        if not previously_running.get(spec["name"], False):
            stop_node(api, pid, nodes[spec["name"]])


def provision(
    api: GNS3,
    template_ids: dict[str, str],
    lab: str,
    args: argparse.Namespace,
    s: dict[str, str],
    clients: dict[str, str],
    mikrotik_template: str,
    previous_mikrotik_password: str | None = None,
) -> None:
    project_name = "Mango-VPN-TrackB1-SingleEC2" if lab == "b1" else "Mango-VPN-TrackB2-AWS-VPC"
    projects = {p["name"]: p for p in api.get("/projects")}
    close_other_mango_projects(api, projects, project_name)

    if project_name in projects and args.recreate:
        pid = projects[project_name]["project_id"]
        if projects[project_name].get("status") == "opened":
            api.post(f"/projects/{pid}/close")
        api.delete(f"/projects/{pid}")
        projects.pop(project_name)

    if project_name in projects and not args.recreate:
        project = projects[project_name]
        pid = project["project_id"]
        was_open = project.get("status") == "opened"
        api.post(f"/projects/{pid}/open")
        if args.configure_routers:
            existing_nodes = {n["name"]: n for n in api.get(f"/projects/{pid}/nodes")}
            router_names = {sp["name"] for sp in router_specs(lab, mikrotik_template)}
            prior = {name: node_is_running(existing_nodes[name]) for name in router_names if name in existing_nodes}
            configure_routers(
                api, pid, lab, mikrotik_template, s["mikrotik_admin_password"], existing_nodes,
                prior if not (args.start_core or args.start_clients) else {},
                previous_mikrotik_password,
            )
            if args.start_core or args.start_clients:
                client_names = {"admin-win11", "client-win11", "staff-win10"}
                for name, node in existing_nodes.items():
                    if args.start_clients or name not in client_names:
                        start_node(api, pid, node)
            elif not was_open:
                api.post(f"/projects/{pid}/close")
            print(f"Re-applied MikroTik configurations in {project_name} (project was {'open' if was_open else 'closed'})")
            return
        print(f"Project {project_name} already exists (pass --recreate to rebuild cleanly).")
        return

    project = api.post(
        "/projects",
        {"name": project_name, "scene_width": 2600, "scene_height": 1600},
    )
    pid = project["project_id"]
    api.post(f"/projects/{pid}/open")

    nodes: dict[str, dict] = {}
    planned_specs = node_specs(lab, s, clients, mikrotik_template)
    for sp in planned_specs:
        tid = template_ids.get(sp["template"])
        if not tid:
            raise RuntimeError(f"Missing GNS3 template: {sp['template']}")
        node = api.post(
            f"/projects/{pid}/templates/{tid}",
            {"x": sp["x"], "y": sp["y"], "name": sp["name"], "compute_id": "local"},
        )
        nodes[sp["name"]] = node

        props = {}
        if sp["environment"]:
            props["environment"] = sp["environment"]
        if sp["kind"] == "cloud":
            props["ports_mapping"] = [
                {
                    "name": "virbr-gns3",
                    "port_number": 0,
                    "type": "tap",
                    "interface": "mango-inet0",
                    "bridge": "virbr-gns3",
                }
            ]
        elif sp["kind"] == "switch":
            props["ports_mapping"] = [
                {"name": f"Ethernet{i}", "port_number": i, "type": "access", "vlan": 1}
                for i in range(12)
            ]
        elif sp["kind"] == "mikrotik":
            props["options"] = QEMU_OPTIONS
        if props:
            api.put(
                f"/projects/{pid}/nodes/{node['node_id']}",
                {"name": sp["name"], "x": sp["x"], "y": sp["y"], "z": 1, "properties": props},
            )

    switch_ports: dict[str, int] = {}
    for a, aa, b, bb in link_plan(lab):
        if b.endswith("-sw"):
            pb = switch_ports.get(b, 0)
            switch_ports[b] = pb + 1
            endpoints = [
                {"node_id": nodes[a]["node_id"], "adapter_number": aa, "port_number": 0},
                {"node_id": nodes[b]["node_id"], "adapter_number": 0, "port_number": pb},
            ]
        else:
            endpoints = [
                {"node_id": nodes[a]["node_id"], "adapter_number": aa, "port_number": 0},
                {"node_id": nodes[b]["node_id"], "adapter_number": bb, "port_number": 0},
            ]
        api.post(f"/projects/{pid}/links", {"nodes": endpoints})

    for x, y, svg in zone_drawings(lab):
        api.post(f"/projects/{pid}/drawings", {"x": x, "y": y, "z": 0, "svg": svg})

    client_names = {"admin-win11", "client-win11", "staff-win10"}
    router_names = {sp["name"] for sp in router_specs(lab, mikrotik_template)}
    configure_routers(
        api, pid, lab, mikrotik_template, s["mikrotik_admin_password"], nodes,
        {} if (args.start_core or args.start_clients) else {name: False for name in router_names},
        previous_mikrotik_password,
    )
    if args.start_core or args.start_clients:
        for name, node in nodes.items():
            if not args.start_clients and name in client_names:
                continue
            start_node(api, pid, node)
    else:
        api.post(f"/projects/{pid}/close")

    print(f"Provisioned {project_name}: {len(nodes)} nodes, {len(link_plan(lab))} links")
    print(f"Admin portal login: username={s['seed_admin_username']} (password stored in {LOCAL / 'lab-secrets.json'})")
    print(f"MikroTik console login: username=admin (password stored in {LOCAL / 'lab-secrets.json'} as mikrotik_admin_password)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision lean Track B GNS3 PoC labs")
    parser.add_argument("--lab", choices=["b1", "b2", "c1", "c2"], required=True)
    parser.add_argument("--recreate", action="store_true")
    parser.add_argument("--configure-routers", action="store_true")
    parser.add_argument("--start-core", action="store_true")
    parser.add_argument("--start-clients", action="store_true")
    parser.add_argument("--win11-template", help="Override GNS3 Windows 11 / Tiny 11 template name")
    parser.add_argument("--win10-template", help="Override GNS3 Windows 10 template name")
    parser.add_argument("--mikrotik-template", help="Override GNS3 MikroTik CHR template name")
    parser.add_argument("--admin-password", help="Seed portal ADMIN password, at least 12 characters (or SEED_ADMIN_PASSWORD)")
    parser.add_argument("--mikrotik-password", help="MikroTik CHR admin console password (or MIKROTIK_ADMIN_PASSWORD)")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--vpc-internet", choices=["on", "off", "status"], help="Toggle or inspect outbound internet on Lab 2 aws-igw")
    args = parser.parse_args()
    validate_passwords(
        password_override(args.admin_password, "SEED_ADMIN_PASSWORD"),
        password_override(args.mikrotik_password, "MIKROTIK_ADMIN_PASSWORD"),
    )
    lab = {"c1": "b1", "c2": "b2"}.get(args.lab, args.lab)
    if args.vpc_internet and lab != "b2":
        raise RuntimeError("--vpc-internet via GNS3 console is for Lab 2 (b2); use deploy/gns3/vpc-internet.sh b1 ...")
    project_name = "Mango-VPN-TrackB1-SingleEC2" if lab == "b1" else "Mango-VPN-TrackB2-AWS-VPC"

    url, user, password = controller_config()
    api = GNS3(url, user, password)
    if args.vpc_internet:
        secrets_data, _ = load_secrets(args.admin_password, args.mikrotik_password)
        toggle_vpc_internet(api, args.vpc_internet, secrets_data["mikrotik_admin_password"])
        return
    all_templates = api.get("/templates")
    template_ids = {t["name"]: t["template_id"] for t in all_templates}

    clients = {
        "win11": discover_qemu_template(
            all_templates, args.win11_template, [("tiny11",)], "Windows 11 (Tiny 11)"
        ),
        "win10": discover_qemu_template(
            all_templates, args.win10_template, [("win10",), ("windows 10",)], "Windows 10"
        ),
    }
    mikrotik_template = discover_qemu_template(
        all_templates, args.mikrotik_template, [("mikrotik",), ("chr",)], "MikroTik CHR"
    )
    missing_builtins = {"Cloud", "Ethernet switch", "NAT"} - set(template_ids)
    if missing_builtins:
        raise RuntimeError("Missing built-in GNS3 templates: " + ", ".join(sorted(missing_builtins)))

    if args.dry_run:
        dummy_secrets = {
            "postgres_password": "dry-run",
            "jwt_secret": "dry-run",
            "refresh_secret": "dry-run",
            "totp_encryption_key": "dry-run",
            "daemon_shared_secret": "dry-run",
            "wg_public_key": "dry-run",
            "seed_admin_username": "admin",
            "seed_admin_password": "dry-run-password",
            "mikrotik_admin_password": "dry-run-mikrotik-password",
        }
        planned_nodes = node_specs(lab, dummy_secrets, clients, mikrotik_template)
        planned_links = link_plan(lab)
        print(f"Dry run OK for {project_name} (lab={lab}):")
        print(f"  admin-win11 / client-win11 -> {clients['win11']}")
        print(f"  staff-win10                -> {clients['win10']}")
        print(f"  MikroTik CHR template      -> {mikrotik_template}")
        print("  Router configs: " + ", ".join(f"{sp['name']}={sp['rsc']}" for sp in router_specs(lab, mikrotik_template)))
        print(f"  Nodes ({len(planned_nodes)}): {', '.join(n['name'] for n in planned_nodes)}")
        print(f"  Links ({len(planned_links)})")
        return

    s, previous_mikrotik_password = load_secrets(args.admin_password, args.mikrotik_password)
    write_envs(s)
    template_ids.update(ensure_lab_templates(api, all_templates))
    provision(api, template_ids, lab, args, s, clients, mikrotik_template, previous_mikrotik_password)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.CalledProcessError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        sys.exit(1)
