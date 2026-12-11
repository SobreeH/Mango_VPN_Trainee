#!/usr/bin/env python3
"""Idempotently synchronize the Phase 2 5-zone WAN MANGO GNS3 project topology.

The synchronizer ensures every Mango-VPN-Lab node and Ethernet link exists in a
GNS3 v3.1 project file while preserving any GNS3-created identity or runtime
state (node IDs, MAC addresses, console ports, backing files, container IDs,
positions, symbols, and drawings). Only a small set of key properties (RAM,
minimum CPUs, minimum adapters, and the Docker image) is normalized, so running
``--check`` against a correctly built project reports "No changes needed".
"""

import argparse
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
LAB_DIR = SCRIPT_DIR.parent
DEFAULT_SERVER_URL = "http://127.0.0.1:3080"
DEFAULT_PROJECT_FILE = "Mango-VPN-Lab.gns3"

# Fixed GNS3 template IDs for the built-in NAT and Ethernet switch nodes.
NAT_TEMPLATE_ID = "2d7eb722-90e8-56c1-8dfa-a30d79847984"
SWITCH_TEMPLATE_ID = "92a43283-9c7e-5a68-9695-1f05a2e8dd05"

# Template ID defaults; each may be overridden through the environment.
ALPINE_TEMPLATE_ID = "e2abf49b-2a0e-414e-881b-dbdb4ff11def"
UBUNTU_TEMPLATE_ID = "e82651b6-a6df-4763-b008-79e46edf578a"
WIN11_TEMPLATE_ID = "5aad9601-1cf4-4640-9148-c3dcbb9dc602"
WIN10_TEMPLATE_ID = "cd79be11-d3b3-4a3f-94fd-b21fdd456f50"
CHROMIUM_TEMPLATE_ID = "f6b83d6f-bbe7-49b5-862a-a69dd55d7742"
NGINX_TEMPLATE_ID = "9c8cca62-f5d7-4f69-ba61-f4914884d238"

# Golden backing image defaults.
UBUNTU_BACKING_IMAGE = "ubuntu-24.04-cloudimg-amd64.qcow2"
WIN11_BACKING_IMAGE = "golden-tiny11-lite.qcow2"
WIN10_BACKING_IMAGE = "golden-win10-edu.qcow2"

WIN_OPTIONS = (
    "-machine q35 -cpu host,hv_relaxed,hv_vapic,hv_spinlocks=0x1fff,hv_vpindex,"
    "hv_runtime,hv_synic,hv_stimer,hv_time -vga virtio -device qemu-xhci "
    "-device usb-tablet -device virtio-balloon-pci"
)

# Every Ethernet link the topology requires, expressed as
# ((node_name, adapter_number, port_number), (node_name, adapter_number, port_number)).
LINK_CONNECTIONS = (
    (("NAT1", 0, 0), ("WAN-Core-GW", 0, 0)),
    (("WAN-Core-GW", 1, 0), ("Cloud-Switch", 0, 0)),
    (("Cloud-Switch", 0, 1), ("Mango-Server", 0, 0)),
    (("WAN-Core-GW", 2, 0), ("HQ-Routing-Peer", 0, 0)),
    (("WAN-Core-GW", 3, 0), ("Remote-NAT-GW", 0, 0)),
    (("WAN-Core-GW", 4, 0), ("CustA-Routing-Peer", 0, 0)),
    (("WAN-Core-GW", 5, 0), ("CustB-Routing-Peer", 0, 0)),
    (("Remote-NAT-GW", 1, 0), ("Remote-Switch", 0, 0)),
    (("Remote-Switch", 0, 1), ("Win11-Client", 0, 0)),
    (("HQ-Routing-Peer", 1, 0), ("HQ-LAN-Switch", 0, 0)),
    (("HQ-LAN-Switch", 0, 1), ("Corp-Target", 0, 0)),
    (("HQ-LAN-Switch", 0, 2), ("Win10-Client", 0, 0)),
    (("HQ-LAN-Switch", 0, 3), ("Admin-Browser", 0, 0)),
    (("CustA-Routing-Peer", 1, 0), ("CustA-LAN-Switch", 0, 0)),
    (("CustA-LAN-Switch", 0, 1), ("Private-Target", 0, 0)),
    (("CustA-LAN-Switch", 0, 2), ("CustA-Employee", 0, 0)),
    (("CustB-Routing-Peer", 1, 0), ("CustB-LAN-Switch", 0, 0)),
    (("CustB-LAN-Switch", 0, 1), ("CustB-Target", 0, 0)),
)

# Ordered list of every node the topology requires.
NODE_NAMES = (
    "NAT1",
    "WAN-Core-GW",
    "Cloud-Switch",
    "Mango-Server",
    "Remote-NAT-GW",
    "Remote-Switch",
    "Win11-Client",
    "HQ-Routing-Peer",
    "HQ-LAN-Switch",
    "Corp-Target",
    "Win10-Client",
    "Admin-Browser",
    "CustA-Routing-Peer",
    "CustA-LAN-Switch",
    "Private-Target",
    "CustA-Employee",
    "CustB-Routing-Peer",
    "CustB-LAN-Switch",
    "CustB-Target",
)


def env_value(name, default):
    return os.environ.get(name, default)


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


def parse_int_env(name, default):
    raw = os.environ.get(name, str(default))
    try:
        number = int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer, got {raw!r}") from exc
    if number <= 0:
        raise ValueError(f"{name} must be greater than zero")
    return number


def make_label(name, x_offset=-20, y_offset=-25):
    return {
        "rotation": 0,
        "style": "font-family: TypeWriter;font-size: 10.0;font-weight: bold;fill: #000000;fill-opacity: 1.0;",
        "text": name,
        "x": x_offset,
        "y": y_offset,
    }


def nat_properties():
    return {
        "builtin": True,
        "interfaces": [
            {
                "ip_addresses": [
                    {"address": "192.168.122.1", "family": "ipv4", "netmask": "255.255.255.0"}
                ],
                "name": "virbr0",
                "special": True,
                "type": "ethernet",
            }
        ],
        "ports_mapping": [
            {"interface": "virbr0", "name": "nat0", "port_number": 0, "type": "ethernet"}
        ],
        "usage": "",
    }


def switch_properties(port_count=8):
    return {
        "builtin": True,
        "ports_mapping": [
            {
                "ethertype": "0x8100",
                "name": f"Ethernet{index}",
                "port_number": index,
                "type": "access",
                "vlan": 1,
            }
            for index in range(port_count)
        ],
        "usage": "",
    }


def docker_properties(image, adapters, mac_address):
    return {
        "adapters": adapters,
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
        "image": image,
        "mac_address": mac_address,
        "memory": 0,
        "start_command": None,
        "usage": "",
    }


def qemu_properties(backing_file, ram, mac_address, options, tpm, uefi, cpus=4, adapters=2):
    return {
        "adapter_type": "virtio-net-pci",
        "adapters": adapters,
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
        "cpus": cpus,
        "create_config_disk": False,
        "hda_disk_image": backing_file,
        "hda_disk_image_backing_file": None,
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
        "ram": ram,
        "replicate_network_connection_state": True,
        "tpm": tpm,
        "uefi": uefi,
        "usage": "",
    }


def build_node_specs():
    """Return the ordered node specification list resolved against the environment."""
    alpine_template = env_value("ALPINE_TEMPLATE_ID", ALPINE_TEMPLATE_ID)
    ubuntu_template = env_value("UBUNTU_TEMPLATE_ID", UBUNTU_TEMPLATE_ID)
    ubuntu_backing = env_value("UBUNTU_BACKING_IMAGE", UBUNTU_BACKING_IMAGE)
    win11_template = env_value("WIN11_TEMPLATE_ID", WIN11_TEMPLATE_ID)
    win11_backing = env_value("WIN11_BACKING_IMAGE", WIN11_BACKING_IMAGE)
    win10_template = env_value("WIN10_TEMPLATE_ID", WIN10_TEMPLATE_ID)
    win10_backing = env_value("WIN10_BACKING_IMAGE", WIN10_BACKING_IMAGE)
    chromium_template = env_value("CHROMIUM_TEMPLATE_ID", CHROMIUM_TEMPLATE_ID)
    nginx_template = env_value("NGINX_TEMPLATE_ID", NGINX_TEMPLATE_ID)

    server_ram = parse_int_env("NETBIRD_SERVER_RAM_MB", 6144)
    routing_ram = parse_int_env("ROUTING_PEER_RAM_MB", 2048)
    win_ram = parse_int_env("WIN_CLIENT_RAM_MB", 4096)

    return [
        {
            "name": "NAT1",
            "node_type": "nat",
            "template_id": NAT_TEMPLATE_ID,
            "console_type": None,
            "x": -180,
            "y": -300,
            "symbol": ":/symbols/affinity/square/blue/nat.svg",
            "properties": nat_properties(),
            "ram": None,
            "cpus_min": None,
            "adapters_min": None,
            "image": None,
        },
        {
            "name": "WAN-Core-GW",
            "node_type": "docker",
            "template_id": alpine_template,
            "console_type": "telnet",
            "x": -20,
            "y": -300,
            "symbol": "custom_alpine_toolbox.svg",
            "properties": docker_properties("alpine:3.20", 6, "02:42:6f:ee:cc:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 6,
            "image": "alpine:3.20",
        },
        {
            "name": "Cloud-Switch",
            "node_type": "ethernet_switch",
            "template_id": SWITCH_TEMPLATE_ID,
            "console_type": None,
            "x": -420,
            "y": -80,
            "symbol": ":/symbols/affinity/square/blue/switch.svg",
            "properties": switch_properties(),
            "ram": None,
            "cpus_min": None,
            "adapters_min": None,
            "image": None,
        },
        {
            "name": "Mango-Server",
            "node_type": "qemu",
            "template_id": ubuntu_template,
            "console_type": "telnet",
            "x": -420,
            "y": 80,
            "symbol": "custom_ubuntu_2404.svg",
            "properties": qemu_properties(
                ubuntu_backing, server_ram, "0c:93:80:69:00:00", "-nographic", False, False, cpus=2, adapters=2
            ),
            "ram": server_ram,
            "cpus_min": 2,
            "adapters_min": 2,
            "image": None,
        },
        {
            "name": "Remote-NAT-GW",
            "node_type": "docker",
            "template_id": alpine_template,
            "console_type": "telnet",
            "x": -20,
            "y": -90,
            "symbol": "custom_alpine_toolbox.svg",
            "properties": docker_properties("alpine:3.20", 2, "02:42:46:0b:86:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 2,
            "image": "alpine:3.20",
        },
        {
            "name": "Remote-Switch",
            "node_type": "ethernet_switch",
            "template_id": SWITCH_TEMPLATE_ID,
            "console_type": None,
            "x": -20,
            "y": 30,
            "symbol": ":/symbols/affinity/square/blue/switch.svg",
            "properties": switch_properties(),
            "ram": None,
            "cpus_min": None,
            "adapters_min": None,
            "image": None,
        },
        {
            "name": "Win11-Client",
            "node_type": "qemu",
            "template_id": win11_template,
            "console_type": "spice+agent",
            "x": -20,
            "y": 170,
            "symbol": "custom_win11_tiny.svg",
            "properties": qemu_properties(
                win11_backing, win_ram, "0c:4a:94:01:00:00", WIN_OPTIONS, True, True, cpus=4, adapters=2
            ),
            "ram": win_ram,
            "cpus_min": 4,
            "adapters_min": 2,
            "image": None,
        },
        {
            "name": "HQ-Routing-Peer",
            "node_type": "qemu",
            "template_id": ubuntu_template,
            "console_type": "telnet",
            "x": 300,
            "y": -300,
            "symbol": "custom_ubuntu_2404.svg",
            "properties": qemu_properties(
                ubuntu_backing, routing_ram, "0c:8a:6e:a6:00:00", "-nographic", False, False, cpus=2, adapters=2
            ),
            "ram": routing_ram,
            "cpus_min": 2,
            "adapters_min": 2,
            "image": None,
        },
        {
            "name": "HQ-LAN-Switch",
            "node_type": "ethernet_switch",
            "template_id": SWITCH_TEMPLATE_ID,
            "console_type": None,
            "x": 450,
            "y": -300,
            "symbol": ":/symbols/affinity/square/blue/switch.svg",
            "properties": switch_properties(),
            "ram": None,
            "cpus_min": None,
            "adapters_min": None,
            "image": None,
        },
        {
            "name": "Corp-Target",
            "node_type": "docker",
            "template_id": nginx_template,
            "console_type": "telnet",
            "x": 600,
            "y": -340,
            "symbol": "custom_nginx.svg",
            "properties": docker_properties("nginx:1.27-alpine", 2, "02:42:68:75:80:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 2,
            "image": "nginx:1.27-alpine",
        },
        {
            "name": "Win10-Client",
            "node_type": "qemu",
            "template_id": win10_template,
            "console_type": "spice+agent",
            "x": 600,
            "y": -200,
            "symbol": "microsoft.svg",
            "properties": qemu_properties(
                win10_backing, win_ram, "0c:be:8e:1f:00:00", WIN_OPTIONS, True, True, cpus=4, adapters=2
            ),
            "ram": win_ram,
            "cpus_min": 4,
            "adapters_min": 2,
            "image": None,
        },
        {
            "name": "Admin-Browser",
            "node_type": "docker",
            "template_id": chromium_template,
            "console_type": "vnc",
            "x": 600,
            "y": -60,
            "symbol": ":/symbols/classic/docker_guest.svg",
            "properties": docker_properties("gns3/chromium:latest", 1, "02:42:e3:f6:92:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 1,
            "image": "gns3/chromium:latest",
        },
        {
            "name": "CustA-Routing-Peer",
            "node_type": "qemu",
            "template_id": ubuntu_template,
            "console_type": "telnet",
            "x": 300,
            "y": 0,
            "symbol": "custom_ubuntu_2404.svg",
            "properties": qemu_properties(
                ubuntu_backing, routing_ram, "0c:8a:6e:a6:01:00", "-nographic", False, False, cpus=2, adapters=2
            ),
            "ram": routing_ram,
            "cpus_min": 2,
            "adapters_min": 2,
            "image": None,
        },
        {
            "name": "CustA-LAN-Switch",
            "node_type": "ethernet_switch",
            "template_id": SWITCH_TEMPLATE_ID,
            "console_type": None,
            "x": 450,
            "y": 0,
            "symbol": ":/symbols/affinity/square/blue/switch.svg",
            "properties": switch_properties(),
            "ram": None,
            "cpus_min": None,
            "adapters_min": None,
            "image": None,
        },
        {
            "name": "Private-Target",
            "node_type": "docker",
            "template_id": nginx_template,
            "console_type": "telnet",
            "x": 600,
            "y": 40,
            "symbol": "custom_nginx.svg",
            "properties": docker_properties("nginx:1.27-alpine", 2, "02:42:ef:22:04:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 2,
            "image": "nginx:1.27-alpine",
        },
        {
            "name": "CustA-Employee",
            "node_type": "docker",
            "template_id": alpine_template,
            "console_type": "telnet",
            "x": 600,
            "y": 180,
            "symbol": "custom_alpine_toolbox.svg",
            "properties": docker_properties("alpine:3.20", 1, "02:42:11:aa:20:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 1,
            "image": "alpine:3.20",
        },
        {
            "name": "CustB-Routing-Peer",
            "node_type": "qemu",
            "template_id": ubuntu_template,
            "console_type": "telnet",
            "x": 300,
            "y": 300,
            "symbol": "custom_ubuntu_2404.svg",
            "properties": qemu_properties(
                ubuntu_backing, routing_ram, "0c:8a:6e:a6:02:00", "-nographic", False, False, cpus=2, adapters=2
            ),
            "ram": routing_ram,
            "cpus_min": 2,
            "adapters_min": 2,
            "image": None,
        },
        {
            "name": "CustB-LAN-Switch",
            "node_type": "ethernet_switch",
            "template_id": SWITCH_TEMPLATE_ID,
            "console_type": None,
            "x": 450,
            "y": 300,
            "symbol": ":/symbols/affinity/square/blue/switch.svg",
            "properties": switch_properties(),
            "ram": None,
            "cpus_min": None,
            "adapters_min": None,
            "image": None,
        },
        {
            "name": "CustB-Target",
            "node_type": "docker",
            "template_id": nginx_template,
            "console_type": "telnet",
            "x": 600,
            "y": 340,
            "symbol": "custom_nginx.svg",
            "properties": docker_properties("nginx:1.27-alpine", 2, "02:42:30:62:10:00"),
            "ram": None,
            "cpus_min": None,
            "adapters_min": 2,
            "image": "nginx:1.27-alpine",
        },
    ]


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


def set_value(mapping, key, value, description, changes):
    if mapping.get(key) != value:
        mapping[key] = value
        changes.append(description)


def used_console_ports(nodes):
    return {node.get("console") for node in nodes if isinstance(node.get("console"), int)}


def next_console_port(used):
    port = 5020
    while port in used:
        port += 1
    used.add(port)
    return port


def normalize_existing_node(node, spec, changes):
    """Normalize only key properties, preserving all GNS3-created identity and runtime state."""
    name = node["name"]
    if spec.get("template_id"):
        set_value(node, "template_id", spec["template_id"], f"set {name} template_id", changes)
    if spec.get("console_type"):
        set_value(node, "console_type", spec["console_type"], f"set {name} console_type", changes)
    node.setdefault("properties", {})
    properties = node["properties"]
    if spec.get("ram") is not None:
        set_value(properties, "ram", spec["ram"], f"set {name} RAM", changes)
    if spec.get("cpus_min") is not None:
        set_value(
            properties,
            "cpus",
            max(spec["cpus_min"], int(properties.get("cpus", 0) or 0)),
            f"set {name} CPUs to at least {spec['cpus_min']}",
            changes,
        )
    if spec.get("adapters_min") is not None:
        set_value(
            properties,
            "adapters",
            max(spec["adapters_min"], int(properties.get("adapters", 0) or 0)),
            f"set {name} adapters to at least {spec['adapters_min']}",
            changes,
        )
    if spec.get("image"):
        set_value(properties, "image", spec["image"], f"set {name} image", changes)


def ensure_node(nodes, spec, project_id, used_ports, changes):
    name = spec["name"]
    matches = [node for node in nodes if node.get("name") == name]
    if len(matches) > 1:
        raise ValueError(f"project contains multiple nodes named {name}")
    if matches:
        node = matches[0]
        if node.get("node_type") != spec["node_type"]:
            raise ValueError(
                f"{name} exists with node_type {node.get('node_type')!r}, expected {spec['node_type']!r}"
            )
        normalize_existing_node(node, spec, changes)
        return node

    console_type = spec.get("console_type")
    console = next_console_port(used_ports) if console_type else None
    node = make_node(
        name,
        spec["node_type"],
        deterministic_id(name, project_id),
        console,
        console_type,
        spec["symbol"],
        spec["x"],
        spec["y"],
        spec["template_id"],
        spec["properties"],
    )
    nodes.append(node)
    changes.append(f"add {name}")
    return node


def find_link(links, endpoint_a, endpoint_b):
    expected = {endpoint_a, endpoint_b}
    for link in links:
        endpoints = link.get("nodes")
        if not isinstance(endpoints, list) or len(endpoints) != 2:
            continue
        actual = {
            (endpoint.get("node_id"), endpoint.get("adapter_number"), endpoint.get("port_number"))
            for endpoint in endpoints
        }
        if actual == expected:
            return link
    return None


def ensure_link(links, node_by_name, connection, project_id, changes):
    (name_a, adapter_a, port_a), (name_b, adapter_b, port_b) = connection
    node_a = node_by_name[name_a]
    node_b = node_by_name[name_b]
    endpoint_a = (node_a["node_id"], adapter_a, port_a)
    endpoint_b = (node_b["node_id"], adapter_b, port_b)
    if find_link(links, endpoint_a, endpoint_b) is not None:
        return
    link_id = str(
        uuid.uuid5(
            uuid.NAMESPACE_URL,
            f"mango-vpn:gns3:{project_id}:{name_a}:{adapter_a}:{port_a}-{name_b}:{adapter_b}:{port_b}",
        )
    )
    links.append(
        {
            "filters": {},
            "link_id": link_id,
            "link_style": {},
            "markers": {},
            "nodes": [
                link_endpoint(node_a["node_id"], adapter_a, port_a, f"{adapter_a}/{port_a}"),
                link_endpoint(node_b["node_id"], adapter_b, port_b, f"{adapter_b}/{port_b}"),
            ],
            "show_filters_icon": True,
            "suspend": False,
        }
    )
    changes.append(f"link {name_a}({adapter_a}/{port_a}) to {name_b}({adapter_b}/{port_b})")


def synchronize(document):
    """Ensure the topology matches the specification, returning human-readable changes."""
    topology = document.get("topology")
    if not isinstance(topology, dict):
        raise ValueError("project JSON is missing the topology object")
    nodes = topology.get("nodes")
    links = topology.get("links")
    if not isinstance(nodes, list) or not isinstance(links, list):
        raise ValueError("project topology must contain nodes and links arrays")

    changes = []
    project_id = str(document.get("project_id", ""))
    used_ports = used_console_ports(nodes)
    node_by_name = {}
    for spec in build_node_specs():
        node_by_name[spec["name"]] = ensure_node(nodes, spec, project_id, used_ports, changes)
    for connection in LINK_CONNECTIONS:
        ensure_link(links, node_by_name, connection, project_id, changes)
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


def docker_interfaces_content(ip_address, gateway):
    return (
        "auto eth0\n"
        "iface eth0 inet static\n"
        f"    address {ip_address}\n"
        "    netmask 255.255.255.0\n"
        f"    gateway {gateway}\n"
    )


def write_docker_interfaces(project_dir, node_id, ip_address, gateway):
    """Write a GNS3 persistent /etc/network/interfaces file; return True when changed."""
    normalized_id = str(uuid.UUID(str(node_id)))
    root = project_dir.resolve()
    interfaces_path = (
        root / "project-files" / "docker" / normalized_id / "etc" / "network" / "interfaces"
    ).resolve()
    interfaces_path.relative_to(root)
    expected = docker_interfaces_content(ip_address, gateway)
    if interfaces_path.is_file() and interfaces_path.read_text(encoding="utf-8") == expected:
        return False
    interfaces_path.parent.mkdir(parents=True, exist_ok=True)
    interfaces_path.write_text(expected, encoding="utf-8")
    return True


def seed_target_network_configs(project_dir, document):
    """Pre-seed persistent Docker /etc/network/interfaces for the private target containers."""
    targets = (
        ("Private-Target", env_value("WEB_TARGET_IP", "10.10.20.10"), env_value("WEB_SUBNET_GW", "10.10.20.1/24")),
        ("Corp-Target", env_value("CORP_TARGET_IP", "10.10.10.10"), env_value("CORP_SUBNET_GW", "10.10.10.1/24")),
        (
            "CustB-Target",
            env_value("CUSTB_TARGET_IP", "10.10.30.10"),
            env_value("CUSTB_SUBNET_GW", "10.10.30.1/24"),
        ),
    )
    nodes = document.get("topology", {}).get("nodes", [])
    seeded = []
    for name, ip_address, gateway in targets:
        node = next((item for item in nodes if item.get("name") == name), None)
        if node is None:
            continue
        normalized_gateway = gateway.split("/", 1)[0]
        if write_docker_interfaces(project_dir, node["node_id"], ip_address, normalized_gateway):
            seeded.append(name)
    return seeded


def write_project(path, document):
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temp_path = Path(handle.name)
        json.dump(document, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp_path, path)


def detect_project_file(project_dir):
    """Auto-detect the GNS3 project file inside ``project_dir``.

    Prefers ``Mango-VPN-Lab.gns3`` (``DEFAULT_PROJECT_FILE``) when present so the
    canonical lab project always wins, even alongside backups or export copies.
    Otherwise the directory must contain exactly one ``*.gns3`` file; zero or
    multiple candidates raise a descriptive ``ValueError`` instructing the
    operator to pass ``--project-file`` or set ``GNS3_PROJECT_FILE``.
    """
    preferred = project_dir / DEFAULT_PROJECT_FILE
    if preferred.is_file():
        return preferred
    candidates = sorted(project_dir.glob("*.gns3"))
    if not candidates:
        raise ValueError(
            f"no *.gns3 project file found in {project_dir}; "
            "pass --project-file or set GNS3_PROJECT_FILE"
        )
    if len(candidates) > 1:
        names = ", ".join(path.name for path in candidates)
        raise ValueError(
            f"multiple *.gns3 project files found in {project_dir} ({names}); "
            "pass --project-file or set GNS3_PROJECT_FILE"
        )
    return candidates[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-dir", help="GNS3 project directory (overrides GNS3_PROJECT_DIR)")
    parser.add_argument("--project-file", help="GNS3 project filename (overrides GNS3_PROJECT_FILE and auto-detection)")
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
        project_file = args.project_file or os.environ.get("GNS3_PROJECT_FILE", "")
        if project_file:
            project_path = project_dir / project_file
            if not project_path.is_file():
                raise ValueError(f"GNS3 project file does not exist: {project_path}")
        else:
            project_path = detect_project_file(project_dir)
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
        project_open, warning = project_open_status(
            server_url, document.get("project_id"), document.get("name", project_path.stem)
        )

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

        if modified:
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
                print(f"Backup: {backup_path}")
                print(f"Updated: {project_path}")

        if args.apply:
            seeded = seed_target_network_configs(project_dir, document)
            if seeded:
                print(f"Seeded GNS3 persistent /etc/network/interfaces for: {', '.join(seeded)}")

        if not modified:
            print(f"No changes needed: {project_path}")
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
