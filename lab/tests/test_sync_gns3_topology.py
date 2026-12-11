#!/usr/bin/env python3
"""Unit tests for the Phase 2 5-zone WAN MANGO GNS3 topology synchronizer."""

import contextlib
import copy
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parent.parent / "scripts" / "sync-gns3-topology.py"

# Environment keys the synchronizer reads; cleared per-test for deterministic specs.
ENV_KEYS = (
    "GNS3_PROJECT_DIR",
    "GNS3_PROJECT_FILE",
    "GNS3_SERVER_URL",
    "ALPINE_TEMPLATE_ID",
    "UBUNTU_TEMPLATE_ID",
    "UBUNTU_BACKING_IMAGE",
    "WIN11_TEMPLATE_ID",
    "WIN11_BACKING_IMAGE",
    "WIN10_TEMPLATE_ID",
    "WIN10_BACKING_IMAGE",
    "CHROMIUM_TEMPLATE_ID",
    "NGINX_TEMPLATE_ID",
    "NETBIRD_SERVER_RAM_MB",
    "ROUTING_PEER_RAM_MB",
    "WIN_CLIENT_RAM_MB",
    "WEB_TARGET_IP",
    "WEB_SUBNET_GW",
    "CORP_TARGET_IP",
    "CORP_SUBNET_GW",
    "CUSTB_TARGET_IP",
    "CUSTB_SUBNET_GW",
)

EXPECTED_NODE_NAMES = {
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
}


def load_module():
    spec = importlib.util.spec_from_file_location("sync_gns3_topology", SCRIPT_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load synchronizer module from {SCRIPT_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SYNC = load_module()


def empty_document():
    return {
        "auto_close": True,
        "auto_open": False,
        "auto_start": False,
        "created_by": "admin",
        "name": "Mango-VPN-Lab",
        "project_id": "342a9c09-62dc-4586-ad63-582db9d2f226",
        "revision": 1,
        "scene_height": 1000,
        "scene_width": 2000,
        "show_grid": False,
        "topology": {"computes": [], "drawings": [], "links": [], "nodes": []},
        "type": "topology",
        "variables": None,
        "version": "3.1.0a7",
        "zoom": 100,
    }


def bootstrapped_document():
    document = empty_document()
    SYNC.synchronize(document)
    return document


def gns3_like_document():
    """Return a document that looks like one saved by the live GNS3 server."""
    document = bootstrapped_document()
    console_port = 5015
    for index, node in enumerate(document["topology"]["nodes"]):
        node["label"] = {"rotation": 0, "style": None, "text": node["name"], "x": None, "y": -42}
        node["height"] = 64
        node["width"] = 64
        if node["node_type"] in {"docker", "qemu"}:
            node["console"] = console_port
            console_port += 3
        node["properties"]["created_at"] = "2026-11-27T02:54:59"
        node["properties"]["updated_at"] = "2026-11-27T08:08:17"
        if node["node_type"] == "docker":
            node["properties"]["container_id"] = f"{index:064x}"
            node["properties"]["mac_address"] = "02:42:aa:bb:cc:%02x" % index
        node["tags"] = []

    document["topology"]["drawings"] = [
        {
            "drawing_id": "5b893052-68e6-4807-9590-704898332e85",
            "locked": False,
            "rotation": 0,
            "svg": "<svg height='340' width='300'><rect fill='#fff8e6' /></svg>",
            "x": -540,
            "y": -150,
            "z": 0,
        },
        {
            "drawing_id": "b5c5dcdb-98b1-4ba3-8154-cfacac542258",
            "locked": False,
            "rotation": 0,
            "svg": "<svg width='844' height='33'><text>MANGO VPN Phase 2</text></svg>",
            "x": -240,
            "y": -370,
            "z": 2,
        },
    ]
    return document


def node_by_name(document, name):
    return next(node for node in document["topology"]["nodes"] if node["name"] == name)


class SynchronizerTestCase(unittest.TestCase):
    def setUp(self):
        self._saved_env = {key: os.environ.pop(key) for key in ENV_KEYS if key in os.environ}

    def tearDown(self):
        for key, value in self._saved_env.items():
            os.environ[key] = value


class BootstrapTests(SynchronizerTestCase):
    def test_empty_project_bootstraps_all_nodes_and_links(self):
        document = empty_document()
        changes = SYNC.synchronize(document)

        self.assertEqual(len(changes), len(EXPECTED_NODE_NAMES) + len(SYNC.LINK_CONNECTIONS))
        self.assertEqual(len(document["topology"]["nodes"]), 19)
        self.assertEqual(len(document["topology"]["links"]), 18)
        self.assertEqual({node["name"] for node in document["topology"]["nodes"]}, EXPECTED_NODE_NAMES)

    def test_bootstrapped_nodes_have_expected_types_and_templates(self):
        document = bootstrapped_document()

        expected_types = {
            "NAT1": "nat",
            "WAN-Core-GW": "docker",
            "Cloud-Switch": "ethernet_switch",
            "Mango-Server": "qemu",
            "Remote-NAT-GW": "docker",
            "Remote-Switch": "ethernet_switch",
            "Win11-Client": "qemu",
            "HQ-Routing-Peer": "qemu",
            "HQ-LAN-Switch": "ethernet_switch",
            "Corp-Target": "docker",
            "Win10-Client": "qemu",
            "Admin-Browser": "docker",
            "CustA-Routing-Peer": "qemu",
            "CustA-LAN-Switch": "ethernet_switch",
            "Private-Target": "docker",
            "CustA-Employee": "docker",
            "CustB-Routing-Peer": "qemu",
            "CustB-LAN-Switch": "ethernet_switch",
            "CustB-Target": "docker",
        }
        for name, node_type in expected_types.items():
            self.assertEqual(node_by_name(document, name)["node_type"], node_type, name)

        self.assertEqual(node_by_name(document, "NAT1")["template_id"], SYNC.NAT_TEMPLATE_ID)
        self.assertEqual(node_by_name(document, "Cloud-Switch")["template_id"], SYNC.SWITCH_TEMPLATE_ID)
        self.assertEqual(node_by_name(document, "WAN-Core-GW")["properties"]["image"], "alpine:3.20")
        self.assertEqual(node_by_name(document, "CustA-Employee")["properties"]["image"], "alpine:3.20")
        self.assertEqual(node_by_name(document, "Private-Target")["properties"]["image"], "nginx:1.27-alpine")
        self.assertEqual(node_by_name(document, "CustB-Target")["properties"]["image"], "nginx:1.27-alpine")

    def test_bootstrapped_positions_match_specification(self):
        document = bootstrapped_document()
        expected_positions = {
            "NAT1": (-180, -300),
            "WAN-Core-GW": (-20, -300),
            "Cloud-Switch": (-420, -80),
            "Mango-Server": (-420, 80),
            "Remote-NAT-GW": (-20, -90),
            "Remote-Switch": (-20, 30),
            "Win11-Client": (-20, 170),
            "HQ-Routing-Peer": (300, -300),
            "HQ-LAN-Switch": (450, -300),
            "Corp-Target": (600, -340),
            "Win10-Client": (600, -200),
            "Admin-Browser": (600, -60),
            "CustA-Routing-Peer": (300, 0),
            "CustA-LAN-Switch": (450, 0),
            "Private-Target": (600, 40),
            "CustA-Employee": (600, 180),
            "CustB-Routing-Peer": (300, 300),
            "CustB-LAN-Switch": (450, 300),
            "CustB-Target": (600, 340),
        }
        for name, (x, y) in expected_positions.items():
            node = node_by_name(document, name)
            self.assertEqual((node["x"], node["y"]), (x, y), name)

    def test_bootstrapped_links_connect_expected_endpoints(self):
        document = bootstrapped_document()
        nodes = {node["node_id"]: node["name"] for node in document["topology"]["nodes"]}
        actual = set()
        for link in document["topology"]["links"]:
            endpoints = frozenset(
                (nodes[endpoint["node_id"]], endpoint["adapter_number"], endpoint["port_number"])
                for endpoint in link["nodes"]
            )
            actual.add(endpoints)
        expected = {frozenset(connection) for connection in SYNC.LINK_CONNECTIONS}
        self.assertEqual(actual, expected)


class IdempotencyTests(SynchronizerTestCase):
    def test_second_run_reports_no_changes(self):
        document = empty_document()
        SYNC.synchronize(document)
        before = json.dumps(document, sort_keys=True)

        changes = SYNC.synchronize(document)

        self.assertEqual(changes, [])
        self.assertEqual(json.dumps(document, sort_keys=True), before)

    def test_bootstrap_run_twice_keeps_counts_stable(self):
        document = empty_document()
        SYNC.synchronize(document)
        SYNC.synchronize(document)
        self.assertEqual(len(document["topology"]["nodes"]), 19)
        self.assertEqual(len(document["topology"]["links"]), 18)


class PreservationTests(SynchronizerTestCase):
    def test_gns3_created_project_requires_no_changes_and_is_not_mutated(self):
        document = gns3_like_document()
        before = copy.deepcopy(document)

        changes = SYNC.synchronize(document)

        self.assertEqual(changes, [])
        self.assertEqual(document, before)

    def test_preserves_node_ids_macs_console_ports_symbols_and_positions(self):
        document = gns3_like_document()
        node = node_by_name(document, "WAN-Core-GW")
        node_id = node["node_id"]
        mac = node["properties"]["mac_address"]
        console = node["console"]
        symbol = node["symbol"]
        position = (node["x"], node["y"])
        container_id = node["properties"]["container_id"]

        SYNC.synchronize(document)

        self.assertEqual(node["node_id"], node_id)
        self.assertEqual(node["properties"]["mac_address"], mac)
        self.assertEqual(node["console"], console)
        self.assertEqual(node["symbol"], symbol)
        self.assertEqual((node["x"], node["y"]), position)
        self.assertEqual(node["properties"]["container_id"], container_id)

    def test_preserves_drawings(self):
        document = gns3_like_document()
        drawings = copy.deepcopy(document["topology"]["drawings"])

        SYNC.synchronize(document)

        self.assertEqual(document["topology"]["drawings"], drawings)

    def test_does_not_replace_valid_link_when_endpoints_are_reversed(self):
        document = bootstrapped_document()
        document["topology"]["links"][0]["nodes"].reverse()
        before = copy.deepcopy(document)

        changes = SYNC.synchronize(document)

        self.assertEqual(changes, [])
        self.assertEqual(document, before)

    def test_missing_node_uses_deterministic_id_and_keeps_existing_ids(self):
        document = gns3_like_document()
        existing = node_by_name(document, "NAT1")["node_id"]
        removed = document["topology"]["nodes"].pop(
            next(index for index, node in enumerate(document["topology"]["nodes"]) if node["name"] == "Corp-Target")
        )

        changes = SYNC.synchronize(document)

        self.assertIn("add Corp-Target", changes)
        self.assertEqual(node_by_name(document, "NAT1")["node_id"], existing)
        restored = node_by_name(document, "Corp-Target")
        self.assertEqual(restored["node_id"], removed["node_id"])
        self.assertEqual(restored["properties"]["image"], "nginx:1.27-alpine")


class NormalizationTests(SynchronizerTestCase):
    def test_normalizes_ram_cpus_and_adapters(self):
        document = bootstrapped_document()
        server = node_by_name(document, "Mango-Server")
        server["properties"]["ram"] = 1024
        server["properties"]["cpus"] = 1
        server["properties"]["adapters"] = 1

        changes = SYNC.synchronize(document)

        self.assertTrue(changes)
        self.assertEqual(server["properties"]["ram"], 6144)
        self.assertGreaterEqual(server["properties"]["cpus"], 2)
        self.assertGreaterEqual(server["properties"]["adapters"], 2)

    def test_normalizes_docker_image_and_min_adapters(self):
        document = bootstrapped_document()
        gateway = node_by_name(document, "WAN-Core-GW")
        gateway["properties"]["image"] = "alpine:3.19"
        gateway["properties"]["adapters"] = 2

        changes = SYNC.synchronize(document)

        self.assertTrue(changes)
        self.assertEqual(gateway["properties"]["image"], "alpine:3.20")
        self.assertGreaterEqual(gateway["properties"]["adapters"], 6)

    def test_does_not_reduce_cpus_below_existing_when_above_minimum(self):
        document = bootstrapped_document()
        routing = node_by_name(document, "HQ-Routing-Peer")
        routing["properties"]["cpus"] = 8

        SYNC.synchronize(document)

        self.assertEqual(routing["properties"]["cpus"], 8)


class NetworkConfigSeedingTests(SynchronizerTestCase):
    def test_seeds_private_corp_and_custb_target_interfaces(self):
        document = bootstrapped_document()
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            seeded = SYNC.seed_target_network_configs(project_dir, document)

            self.assertEqual(set(seeded), {"Private-Target", "Corp-Target", "CustB-Target"})
            for name, ip_address, gateway in (
                ("Private-Target", "10.10.20.10", "10.10.20.1"),
                ("Corp-Target", "10.10.10.10", "10.10.10.1"),
                ("CustB-Target", "10.10.30.10", "10.10.30.1"),
            ):
                node_id = node_by_name(document, name)["node_id"]
                interfaces = (
                    project_dir / "project-files" / "docker" / node_id / "etc" / "network" / "interfaces"
                )
                self.assertTrue(interfaces.is_file(), name)
                self.assertEqual(
                    interfaces.read_text(encoding="utf-8"),
                    "auto eth0\n"
                    "iface eth0 inet static\n"
                    f"    address {ip_address}\n"
                    "    netmask 255.255.255.0\n"
                    f"    gateway {gateway}\n",
                )

    def test_seeding_is_idempotent(self):
        document = bootstrapped_document()
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            SYNC.seed_target_network_configs(project_dir, document)
            second = SYNC.seed_target_network_configs(project_dir, document)
            self.assertEqual(second, [])

    def test_seeding_honours_environment_overrides(self):
        document = bootstrapped_document()
        os.environ["WEB_TARGET_IP"] = "10.20.30.40"
        os.environ["WEB_SUBNET_GW"] = "10.20.30.254/24"
        os.environ["CUSTB_TARGET_IP"] = "10.20.40.40"
        os.environ["CUSTB_SUBNET_GW"] = "10.20.40.254/24"
        with tempfile.TemporaryDirectory() as tmp:
            skill_dir = Path(tmp)
            SYNC.seed_target_network_configs(skill_dir, document)
            node_id = node_by_name(document, "Private-Target")["node_id"]
            content = (
                skill_dir / "project-files" / "docker" / node_id / "etc" / "network" / "interfaces"
            ).read_text(encoding="utf-8")
            self.assertIn("address 10.20.30.40", content)
            self.assertIn("gateway 10.20.30.254", content)
            custb_id = node_by_name(document, "CustB-Target")["node_id"]
            custb_content = (
                skill_dir / "project-files" / "docker" / custb_id / "etc" / "network" / "interfaces"
            ).read_text(encoding="utf-8")
            self.assertIn("address 10.20.40.40", custb_content)
            self.assertIn("gateway 10.20.40.254", custb_content)


class ConfigurationTests(SynchronizerTestCase):
    def test_default_project_file(self):
        self.assertEqual(SYNC.DEFAULT_PROJECT_FILE, "Mango-VPN-Lab.gns3")

    def test_default_backing_images(self):
        document = bootstrapped_document()
        self.assertEqual(
            node_by_name(document, "Mango-Server")["properties"]["hda_disk_image"],
            "ubuntu-24.04-cloudimg-amd64.qcow2",
        )
        self.assertEqual(
            node_by_name(document, "Win11-Client")["properties"]["hda_disk_image"],
            "golden-tiny11-lite.qcow2",
        )
        self.assertEqual(
            node_by_name(document, "Win10-Client")["properties"]["hda_disk_image"],
            "golden-win10-edu.qcow2",
        )


class ProjectFileDetectionTests(SynchronizerTestCase):
    @staticmethod
    def _write_project(project_dir, filename):
        document = {
            "name": "Mango-VPN-Lab",
            "project_id": "342a9c09-62dc-4586-ad63-582db9d2f226",
            "type": "topology",
            "version": "3.1.0a7",
            "topology": {"computes": [], "drawings": [], "links": [], "nodes": []},
        }
        path = project_dir / filename
        path.write_text(json.dumps(document), encoding="utf-8")
        return path

    def test_autodetects_single_gns3_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            expected = self._write_project(project_dir, "Mango-VPN-Lab-5Zone.gns3")

            self.assertEqual(SYNC.detect_project_file(project_dir), expected)

    def test_prefers_canonical_project_file_among_multiple(self):
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            self._write_project(project_dir, "Mango-VPN-Lab-5Zone.gns3")
            expected = self._write_project(project_dir, "Mango-VPN-Lab.gns3")

            self.assertEqual(SYNC.detect_project_file(project_dir), expected)

    def test_fails_when_multiple_gns3_files_without_canonical(self):
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            self._write_project(project_dir, "alpha.gns3")
            self._write_project(project_dir, "beta.gns3")

            with self.assertRaises(ValueError) as context:
                SYNC.detect_project_file(project_dir)

            message = str(context.exception)
            self.assertIn("multiple *.gns3 project files found", message)
            self.assertIn("alpha.gns3", message)
            self.assertIn("beta.gns3", message)

    def test_fails_when_no_gns3_file_present(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError) as context:
                SYNC.detect_project_file(Path(tmp))

            self.assertIn("no *.gns3 project file found", str(context.exception))


class MainAutoDetectionTests(SynchronizerTestCase):
    def _bootstrap_project(self, project_dir, filename):
        document = empty_document()
        SYNC.synchronize(document)
        path = project_dir / filename
        path.write_text(json.dumps(document), encoding="utf-8")
        return path

    def _run_main(self, argv):
        saved_argv = sys.argv
        saved_load_env = SYNC.load_env_file
        sys.argv = argv
        SYNC.load_env_file = lambda _path=None: None
        stdout, stderr = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                code = SYNC.main()
        finally:
            sys.argv = saved_argv
            SYNC.load_env_file = saved_load_env
        return stdout.getvalue(), stderr.getvalue(), code

    def test_main_autodetects_file_from_project_dir_flag(self):
        os.environ["GNS3_SERVER_URL"] = "http://127.0.0.1:1"
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            expected = self._bootstrap_project(project_dir, "Mango-VPN-Lab-5Zone.gns3")

            stdout, stderr, code = self._run_main(
                ["sync-gns3-topology.py", "--project-dir", str(project_dir)]
            )

            self.assertEqual(code, 0, stderr)
            self.assertIn(f"No changes needed: {expected}", stdout)

    def test_main_autodetects_file_from_env_project_dir(self):
        os.environ["GNS3_SERVER_URL"] = "http://127.0.0.1:1"
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            expected = self._bootstrap_project(project_dir, "Mango-VPN-Lab-5Zone.gns3")
            os.environ["GNS3_PROJECT_DIR"] = str(project_dir)

            stdout, stderr, code = self._run_main(["sync-gns3-topology.py"])

            self.assertEqual(code, 0, stderr)
            self.assertIn(f"No changes needed: {expected}", stdout)

    def test_main_fails_clearly_on_ambiguous_project_files(self):
        os.environ["GNS3_SERVER_URL"] = "http://127.0.0.1:1"
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            self._bootstrap_project(project_dir, "alpha.gns3")
            self._bootstrap_project(project_dir, "beta.gns3")

            stdout, stderr, code = self._run_main(
                ["sync-gns3-topology.py", "--project-dir", str(project_dir)]
            )

            self.assertEqual(code, 1)
            self.assertIn("multiple *.gns3 project files found", stderr)

    def test_main_explicit_project_file_bypasses_detection(self):
        os.environ["GNS3_SERVER_URL"] = "http://127.0.0.1:1"
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            self._bootstrap_project(project_dir, "Mango-VPN-Lab-5Zone.gns3")
            self._bootstrap_project(project_dir, "alpha.gns3")

            stdout, stderr, code = self._run_main(
                ["sync-gns3-topology.py", "--project-dir", str(project_dir), "--project-file", "alpha.gns3"]
            )

            self.assertEqual(code, 0, stderr)
            self.assertIn(f"No changes needed: {project_dir / 'alpha.gns3'}", stdout)


class LiveProjectTests(SynchronizerTestCase):
    LIVE_PROJECT = Path("/home/sobree/GNS3/projects/f5f7d57b-293e-4621-83c0-558f6f385688/Mango-VPN-Lab-5Zone.gns3")

    @unittest.skipUnless(LIVE_PROJECT.is_file(), "live MCP-created GNS3 project is not present")
    def test_live_project_reports_no_changes(self):
        document = json.loads(self.LIVE_PROJECT.read_text(encoding="utf-8"))
        before = copy.deepcopy(document)

        changes = SYNC.synchronize(document)

        self.assertEqual(changes, [])
        self.assertEqual(document, before)


if __name__ == "__main__":
    unittest.main()
