import json
import struct
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def png_size(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise AssertionError(f"Not a PNG file: {path}")
    return struct.unpack(">II", data[16:24])


class TestPwaPackaging(unittest.TestCase):
    def test_manifest_icons_exist_at_declared_sizes(self):
        manifest = json.loads((ROOT / "static" / "manifest.webmanifest").read_text(encoding="utf-8"))

        self.assertEqual(manifest["display"], "standalone")
        self.assertEqual(manifest["orientation"], "any")
        self.assertEqual(manifest["lang"], "zh-TW")
        self.assertTrue(any(icon.get("purpose") == "maskable" for icon in manifest["icons"]))

        for icon in manifest["icons"]:
            relative_path = icon["src"].removeprefix("/")
            icon_path = ROOT / relative_path
            expected_size = tuple(int(value) for value in icon["sizes"].split("x"))
            self.assertTrue(icon_path.is_file(), icon_path)
            self.assertEqual(png_size(icon_path), expected_size)

    def test_html_includes_mobile_install_metadata(self):
        html = (ROOT / "templates" / "index.html").read_text(encoding="utf-8")

        self.assertIn("viewport-fit=cover", html)
        self.assertIn('rel="manifest"', html)
        self.assertIn('rel="apple-touch-icon"', html)
        self.assertIn("apple-mobile-web-app-title", html)
        self.assertIn('id="turn-status-banner"', html)
        self.assertEqual(png_size(ROOT / "static" / "icons" / "app-icon-32.png"), (32, 32))
        self.assertEqual(png_size(ROOT / "static" / "icons" / "apple-touch-icon.png"), (180, 180))

    def test_service_worker_precaches_install_icons(self):
        worker = (ROOT / "static" / "service-worker.js").read_text(encoding="utf-8")

        for name in (
            "app-icon-192.png",
            "app-icon-512.png",
            "app-icon-maskable-512.png",
            "apple-touch-icon.png",
        ):
            self.assertIn(name, worker)

    def test_fbx_loader_dependencies_are_packaged(self):
        worker = (ROOT / "static" / "service-worker.js").read_text(encoding="utf-8")
        dependencies = (
            "vendor/three/addons/loaders/FBXLoader.js",
            "vendor/three/addons/libs/fflate.module.js",
            "vendor/three/addons/curves/NURBSCurve.js",
            "vendor/three/addons/curves/NURBSUtils.js",
        )

        for relative_path in dependencies:
            self.assertTrue((ROOT / "static" / relative_path).is_file(), relative_path)
            self.assertIn(f"/static/{relative_path}", worker)

    def test_lobby_character_scales_fbx_center_translation(self):
        viewer = (ROOT / "static" / "js" / "lobby-character.js").read_text(encoding="utf-8")

        self.assertIn("model.position.copy(center).multiplyScalar(-scale);", viewer)

    def test_android_server_packaging_files_exist(self):
        expected_files = (
            "android/settings.gradle",
            "android/build.gradle",
            "android/app/build.gradle",
            "android/app/src/main/AndroidManifest.xml",
            "android/app/src/main/python/android_server.py",
            "android/app/src/main/java/com/twmahjong/server/MainActivity.java",
            "scripts/start_termux.sh",
            "build_android_apk.bat",
        )
        for relative_path in expected_files:
            self.assertTrue((ROOT / relative_path).is_file(), relative_path)

    def test_server_info_endpoint_and_ai_bot_fill(self):
        import app as app_module

        with app_module.app.test_client() as http_client:
            resp = http_client.get("/api/server-info")
            self.assertEqual(resp.status_code, 200)
            payload = resp.get_json()
            self.assertIn("port", payload)
            self.assertIn("lan_urls", payload)
            self.assertIn("local_url", payload)

        client = app_module.socketio.test_client(app_module.app)
        username = f"mobhost_{id(self) % 100000:05d}"
        client.emit("register_account", {"username": username, "password": "password123"})
        received = client.get_received()
        auth_events = [item for item in received if item["name"] == "auth_success"]
        self.assertTrue(auth_events)
        self.assertIn("server_info", auth_events[-1]["args"][0])

        client.emit("create_room", {"track_stats": False, "base_stake": 10, "fill_ai": True})
        room_events = client.get_received()
        event_names = [item["name"] for item in room_events]
        self.assertIn("room_created", event_names)
        self.assertIn("game_start", event_names)
        self.assertIn("game_update", event_names)

        client.disconnect()


if __name__ == "__main__":
    unittest.main()
