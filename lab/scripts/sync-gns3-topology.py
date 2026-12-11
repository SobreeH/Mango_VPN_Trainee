#!/usr/bin/env python3
"""Idempotently synchronize the Phase 2 MANGO GNS3 project topology."""

import argparse
import json
import os
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
LAB_DIR = SCRIPT_DIR.parent
DEFAULT_SERVER_URL = "http://127.0.0.1:3080"
CORP_TEMPLATE_ID = "9c8cca62-f5d7-4f69-ba61-f4914884d238"


def load_env_file(path):
    """Load simple KEY=VALUE entries (last-key-wins) without overriding caller environment."""
    if not path.is_file():
        return
    caller_keys = set(os.environ.keys())
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        value = line.strip()
        if not value or value.startswith("#"):
            continue
        if "=" not in value:
            raise ValueError(f"{path}:{line_number}: expected KEY=VALUE")
        key, item = value.split("=", 1)
        key = key.strip()
        item = item.strip()
        if not key or not key.replace("_", "").isalnum():
            raise ValueError(f"{path}:{line_number}: invalid environment variable name")
        if len(item) >= 2 and item[0] == item[-1] and item[0] in "\"'":
            item = item[1:-1]
        if key not in caller_keys:
            os.environ[key] = item


def deterministic_id(name, project_id):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"mango-vpn:gns3:{project_id or 'mango-vpn-phase2'}:{name}"))


def make_label(name, x_offset=-20, y_offset=-25):
    return {
        "rotation": 0,
        "style": "font-family: TypeWriter;font-size: 10.0;font-weight: bold;fill: #000000;fill-opacity: 1.0;",
        "text": name,
        "x": x_offset,
        "y": y_offset,
    }


def make_node(name, node_type, node_id, console, console_type, symbol, x, y, template_id, properties):
    return {
        "aux": None,
        "aux_type": "none",
        "compute_id": "local",
        "console": console,
        "console_auto_start": False,
        "console_type": console_type,
        "custom_adapters": [],
        "default_password": None,
        "default_username": None,
        "first_port_name": None,
        "height": 64,
        "label": make_label(name),
        "locked": False,
        "name": name,
        "netmiko_device_type": None,
        "node_id": node_id,
        "node_type": node_type,
        "port_name_format": "Ethernet{0}",
        "port_segment_size": 0,
        "properties": properties,
        "symbol": symbol,
        "tags": [],
        "template_id": template_id,
        "width": 64,
        "x": x,
        "y": y,
        "z": 1,
    }


def qemu_properties(name, backing_file, ram, mac_address, options, tpm, uefi):
    return {
        "adapter_type": "virtio-net-pci",
        "adapters": 2,
        "bios_image": "",
        "bios_image_md5sum": None,
        "boot_priority": "c",
        "builtin": False,
        "cdrom2_image": "",
        "cdrom2_image_md5sum": None,
        "cdrom2_interface": "ide",
        "cdrom_image": "",
        "cdrom_image_md5sum": None,
        "cdrom_interface": "ide",
        "compute_id": "local",
        "cpu_throttling": 0,
        "cpus": 4,
        "create_config_disk": False,
        "hda_disk_image": "hda_disk.qcow2",
        "hda_disk_image_backing_file": backing_file,
        "hda_disk_image_md5sum": None,
        "hda_disk_interface": "virtio",
        "hdb_disk_image": "",
        "hdb_disk_image_backing_file": None,
        "hdb_disk_image_md5sum": None,
        "hdb_disk_interface": "none",
        "hdc_disk_image": "",
        "hdc_disk_image_backing_file": None,
        "hdc_disk_image_md5sum": None,
        "hdc_disk_interface": "none",
        "hdd_disk_image": "",
        "hdd_disk_image_backing_file": None,
        "hdd_disk_image_md5sum": None,
        "hdd_disk_interface": "none",
        "initrd": "",
        "initrd_md5sum": None,
        "kernel_command_line": "",
        "kernel_image": "",
        "kernel_image_md5sum": None,
        "linked_clone": True,
        "mac_address": mac_address,
        "maxcpus": 4,
        "on_close": "power_off",
        "options": options,
        "platform": "x86_64",
        "process_priority": "normal",
        "qemu_path": "/usr/bin/qemu-system-x86_64",
        "ram": int(ram),
        "replicate_network_connection_state": True,
        "tpm": tpm,
        "uefi": uefi,
        "usage": "",
    }


def corp_properties():
    return {
        "adapters": 2,
        "builtin": False,
        "compute_id": "local",
        "console_http_path": "/",
        "console_http_port": 80,
        "console_resolution": "1024x768",
        "container_id": "",
        "cpus": 0.0,
        "environment": None,
        "extra_configs": [],
        "extra_hosts": None,
        "extra_volumes": [],
        "image": "nginx:1.27-alpine",
        "mac_address": "02:42:0a:0a:0a:10",
        "memory": 0,
        "start_command": None,
        "usage": "",
    }


def set_value(mapping, key, value, description, changes):
    if mapping.get(key) != value:
        mapping[key] = value
        changes.append(description)


def parse_int_env(name, default):
    raw = os.environ.get(name, str(default))
    try:
        number = int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer, got {raw!r}") from exc
    if number <= 0:
        raise ValueError(f"{name} must be greater than zero")
    return number


def used_console_ports(nodes):
    return {node.get("console") for node in nodes if isinstance(node.get("console"), int)}


def next_console_port(used):
    port = 5020
    while port in used:
        port += 1
    used.add(port)
    return port


def link_endpoint(node_id, adapter_number, port_number, label_text):
    return {
        "adapter_number": adapter_number,
        "label": {
            "style": "font-family: TypeWriter;font-size: 10.0;font-weight: bold;fill: #000000;fill-opacity: 1.0;",
            "text": label_text,
        },
        "node_id": node_id,
        "port_number": port_number,
    }


def endpoint_for(link, node_id):
    for endpoint in link.get("nodes", []):
        if endpoint.get("node_id") == node_id:
            return endpoint
    return None


def ensure_node(nodes, name, expected_type, node_id, make_new, changes):
    matches = [node for node in nodes if node.get("name") == name]
    if len(matches) > 1:
        raise ValueError(f"project contains multiple nodes named {name}")
    if matches:
        node = matches[0]
        if node.get("node_type") != expected_type:
            raise ValueError(f"{name} exists with node_type {node.get('node_type')!r}, expected {expected_type!r}")
        return node
    node = make_new()
    node["node_id"] = node_id
    nodes.append(node)
    changes.append(f"add {name}")
    return node


def ensure_link(links, nodes, switch, target, minimum_port, link_id, changes):
    switch_id = switch["node_id"]
    target_id = target["node_id"]
    existing = [link for link in links if endpoint_for(link, target_id) is not None]
    occupied = set()
    for link in links:
        if link in existing:
            continue
        endpoint = endpoint_for(link, switch_id)
        if endpoint is not None:
            occupied.add(endpoint.get("port_number"))
    expected_port = minimum_port
    while expected_port in occupied:
        expected_port += 1
    correct = any(
        endpoint_for(link, switch_id) is not None
        and endpoint_for(link, switch_id).get("port_number") == expected_port
        and endpoint_for(link, target_id).get("adapter_number") == 0
        and endpoint_for(link, target_id).get("port_number") == 0
        for link in existing
    )
    if correct:
        return
    if existing:
        for link in existing:
            links.remove(link)
        changes.append(f"replace incorrect link for {target['name']}")

    occupied = set()
    for link in links:
        endpoint = endpoint_for(link, switch_id)
        if endpoint is not None:
            occupied.add(endpoint.get("port_number"))
    port = minimum_port
    while port in occupied:
        port += 1
    links.append({
        "filters": {},
        "link_id": link_id,
        "link_style": {},
        "markers": {},
        "nodes": [
            link_endpoint(switch_id, 0, port, f"0/{port}"),
            link_endpoint(target_id, 0, 0, "0/0"),
        ],
        "show_filters_icon": True,
        "suspend": False,
    })
    changes.append(f"link {target['name']} to {switch['name']} port {port}")


def synchronize(document):
    topology = document.get("topology")
    if not isinstance(topology, dict):
        raise ValueError("project JSON is missing the topology object")
    nodes = topology.get("nodes")
    links = topology.get("links")
    if not isinstance(nodes, list) or not isinstance(links, list):
        raise ValueError("project topology must contain nodes and links arrays")

    changes = []
    node_by_name = {}
    for name in ("NetBird-Server", "Routing-Peer", "Switch1", "Switch2"):
        matches = [node for node in nodes if node.get("name") == name]
        if len(matches) != 1:
            raise ValueError(f"expected exactly one existing {name} node")
        node_by_name[name] = matches[0]

    server = node_by_name["NetBird-Server"]
    router = node_by_name["Routing-Peer"]
    for node in (server, router):
        if node.get("node_type") != "qemu":
            raise ValueError(f"{node['name']} must be a QEMU node")
        node.setdefault("properties", {})
    set_value(server["properties"], "ram", parse_int_env("NETBIRD_SERVER_RAM_MB", 6144), "set NetBird-Server RAM", changes)
    set_value(server["properties"], "cpus", max(2, int(server["properties"].get("cpus", 0))), "set NetBird-Server CPUs to at least 2", changes)
    set_value(router["properties"], "ram", parse_int_env("ROUTING_PEER_RAM_MB", 2048), "set Routing-Peer RAM", changes)
    set_value(router["properties"], "adapters", max(2, int(router["properties"].get("adapters", 0))), "set Routing-Peer adapters to at least 2", changes)

    used_ports = used_console_ports(nodes)
    project_id = str(document.get("project_id", ""))

    def new_corp():
        node_id = deterministic_id("Corp-Target", project_id)
        return make_node(
            "Corp-Target", "docker", node_id, next_console_port(used_ports), "telnet",
            "custom_nginx.svg", 560, -40, CORP_TEMPLATE_ID, corp_properties(),
        )

    corp = ensure_node(nodes, "Corp-Target", "docker", deterministic_id("Corp-Target", project_id), new_corp, changes)
    for key, value in {
        "symbol": "custom_nginx.svg",
        "template_id": CORP_TEMPLATE_ID,
        "console_type": "telnet",
        "port_name_format": "Ethernet{0}",
        "x": 560,
        "y": -40,
    }.items():
        set_value(corp, key, value, f"set Corp-Target {key}", changes)
    corp.setdefault("properties", {})
    for key in ("adapters", "image", "mac_address"):
        set_value(corp["properties"], key, corp_properties()[key], f"set Corp-Target properties.{key}", changes)

    win_ram = parse_int_env("WIN_CLIENT_RAM_MB", 4096)
    win_backing = os.environ.get("WIN10_BACKING_IMAGE", "golden-win10-edu.qcow2")
    win_template = os.environ.get("WIN10_TEMPLATE_ID", "cd79be11-d3b3-4a3f-94fd-b21fdd456f50")
    win_options = "-machine q35 -cpu host,hv_relaxed,hv_vapic,hv_spinlocks=0x1fff,hv_vpindex,hv_runtime,hv_synic,hv_stimer,hv_time -vga virtio"

    def new_win():
        return make_node(
            "Win10-Client", "qemu", deterministic_id("Win10-Client", project_id),
            next_console_port(used_ports), "spice+agent", "microsoft.svg", 50, 200,
            win_template,
            qemu_properties("Win10-Client", win_backing, win_ram, "0c:10:ed:10:00:00", win_options, True, True),
        )

    win = ensure_node(nodes, "Win10-Client", "qemu", deterministic_id("Win10-Client", project_id), new_win, changes)
    for key, value in {
        "symbol": "microsoft.svg",
        "template_id": win_template,
        "console_type": "spice+agent",
        "port_name_format": "Ethernet{0}",
        "x": 50,
        "y": 200,
    }.items():
        set_value(win, key, value, f"set Win10-Client {key}", changes)
    win.setdefault("properties", {})
    win_properties = qemu_properties(
        "Win10-Client", win_backing, win_ram, "0c:10:ed:10:00:00", win_options, True, True,
    )
    for key, value in win_properties.items():
        set_value(win["properties"], key, value, f"set Win10-Client properties.{key}", changes)

    # Existing node IDs are retained; only new nodes use deterministic IDs.
    corp_link_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"mango-vpn:gns3:{project_id}:Switch2-Corp-Target"))
    win_link_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"mango-vpn:gns3:{project_id}:Switch1-Win10-Client"))
    ensure_link(links, nodes, node_by_name["Switch2"], corp, 2, corp_link_id, changes)
    ensure_link(links, nodes, node_by_name["Switch1"], win, 4, win_link_id, changes)
    return changes


def project_open_status(server_url, project_id, project_name):
    url = server_url.rstrip("/") + "/v3/projects"
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            projects = json.load(response)
    except urllib.error.HTTPError as exc:
        return None, f"GNS3 server is running at {url} (HTTP {exc.code}); project open state cannot be verified without auth"
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, ConnectionRefusedError):
            return False, None
        return None, f"GNS3 API status unknown at {url}: {exc}"
    except (TimeoutError, json.JSONDecodeError, OSError) as exc:
        if isinstance(exc, ConnectionRefusedError):
            return False, None
        return None, f"GNS3 API status unknown at {url}: {exc}"
    if not isinstance(projects, list):
        return None, f"GNS3 API returned an unexpected response from {url}"
    for project in projects:
        if project.get("project_id") == project_id or project.get("name") == project_name:
            status = str(project.get("status", "")).lower()
            return status in {"opened", "open"}, None
    return False, None


def ensure_corp_network_config(project_dir, corp_node_id):
    """Pre-seed GNS3 persistent /etc/network/interfaces for Corp-Target (matching Private-Target)."""
    normalized_id = str(uuid.UUID(str(corp_node_id)))
    corp_ip = os.environ.get("CORP_TARGET_IP", "10.10.10.10")
    corp_gw = os.environ.get("CORP_SUBNET_GW", "10.10.10.1/24").split("/", 1)[0]
    root_resolved = project_dir.resolve()
    interfaces_path = (root_resolved / "project-files" / "docker" / normalized_id / "etc" / "network" / "interfaces").resolve()
    interfaces_path.relative_to(root_resolved)
    expected = (
        "auto eth0\n"
        "iface eth0 inet static\n"
        f"    address {corp_ip}\n"
        "    netmask 255.255.255.0\n"
        f"    gateway {corp_gw}\n"
    )
    if interfaces_path.is_file() and interfaces_path.read_text(encoding="utf-8") == expected:
        return False
    interfaces_path.parent.mkdir(parents=True, exist_ok=True)
    interfaces_path.write_text(expected, encoding="utf-8")
    return True


def write_project(path, document):
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temp_path = Path(handle.name)
        json.dump(document, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp_path, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-dir", help="GNS3 project directory (overrides GNS3_PROJECT_DIR)")
    parser.add_argument("--project-file", help="GNS3 project filename (overrides GNS3_PROJECT_FILE)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="validate and report changes without writing (default)")
    mode.add_argument("--apply", action="store_true", help="back up and write topology changes")
    parser.add_argument("--force-while-open", action="store_true", help="allow applying while GNS3 reports the project open")
    args = parser.parse_args()

    try:
        load_env_file(LAB_DIR / ".env")
        raw_project_dir = args.project_dir or os.environ.get("GNS3_PROJECT_DIR", "")
        if not raw_project_dir:
            raise ValueError("set GNS3_PROJECT_DIR or pass --project-dir")
        project_dir = Path(raw_project_dir).expanduser()
        project_file = args.project_file or os.environ.get("GNS3_PROJECT_FILE", "NetBird-Lab.gns3")
        project_path = project_dir / project_file
        if not project_path.is_file():
            raise ValueError(f"GNS3 project file does not exist: {project_path}")
        try:
            document = json.loads(project_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ValueError(f"cannot read valid GNS3 project JSON from {project_path}: {exc}") from exc
        if not isinstance(document, dict) or not str(document.get("version", "")).startswith("3.1"):
            raise ValueError("expected a GNS3 v3.1 project JSON document")

        original = json.dumps(document, sort_keys=True, separators=(",", ":"))
        changes = synchronize(document)
        modified = original != json.dumps(document, sort_keys=True, separators=(",", ":"))
        server_url = os.environ.get("GNS3_SERVER_URL", DEFAULT_SERVER_URL)
        project_open, warning = project_open_status(server_url, document.get("project_id"), document.get("name", project_path.stem))

        if args.apply and project_open is not False and not args.force_while_open:
            reason = (
                "GNS3 reports this project is open"
                if project_open is True
                else (warning or "GNS3 server is active and project open state could not be confirmed")
            )
            raise ValueError(f"{reason}; close GNS3 first so GNS3 does not overwrite .gns3, or use --force-while-open")
        if warning:
            print(f"Warning: {warning}", file=sys.stderr)
        if project_open:
            print("GNS3 project status: open")
        elif project_open is False:
            print("GNS3 project status: closed")

        if not modified:
            if args.apply:
                corp_id = next((n["node_id"] for n in document["topology"]["nodes"] if n.get("name") == "Corp-Target"), None)
                if corp_id and ensure_corp_network_config(project_dir, corp_id):
                    print("Seeded Corp-Target GNS3 persistent /etc/network/interfaces")
            print(f"No changes needed: {project_path}")
            return 0
        action = "Changes needed" if not args.apply else "Applied changes"
        print(f"{action} ({len(changes)}):")
        for change in changes:
            print(f"  - {change}")
        if args.apply:
            backup_dir = LAB_DIR / ".local" / "backups"
            backup_dir.mkdir(parents=True, exist_ok=True)
            timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
            backup_path = backup_dir / f"{project_path.stem}-{timestamp}.gns3.bak"
            backup_path.write_bytes(project_path.read_bytes())
            write_project(project_path, document)
            corp_id = next((n["node_id"] for n in document["topology"]["nodes"] if n.get("name") == "Corp-Target"), None)
            if corp_id:
                ensure_corp_network_config(project_dir, corp_id)
            print(f"Backup: {backup_path}")
            print(f"Updated: {project_path}")
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
