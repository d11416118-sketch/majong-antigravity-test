import os
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import desktop_app


class DesktopAppTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.program = Path(temp.name) / "program"
        self.user = Path(temp.name) / "user"
        self.program.mkdir()
        self.user.mkdir()

    def configure(self, home):
        clean = {k: v for k, v in os.environ.items() if not k.startswith("MAHJONG_")}
        with mock.patch.dict(os.environ, clean, clear=True):
            desktop_app.configure_environment(self.program, home)
            return Path(os.environ["MAHJONG_DB_PATH"]), os.environ["MAHJONG_ASYNC_MODE"]

    def test_existing_database_beside_program_is_kept(self):
        self.assertEqual(desktop_app.choose_home(self.program, self.user), self.user)
        (self.program / "data").mkdir()
        (self.program / "data" / "mahjong.db").touch()
        self.assertEqual(desktop_app.choose_home(self.program, self.user), self.program)

    def test_default_database_is_in_home(self):
        self.assertEqual(self.configure(self.user), (self.user / "data" / "mahjong.db", "threading"))

    def test_relative_database_path_never_uses_temporary_bundle(self):
        (self.program / ".env").write_text("MAHJONG_DB_PATH=saves/game.db\n", encoding="utf-8")
        self.assertEqual(self.configure(self.user)[0], self.user / "saves" / "game.db")

    def test_mac_app_uses_folder_containing_the_app(self):
        executable = self.program / "TaiwanMahjong.app" / "Contents" / "MacOS" / "TaiwanMahjong"
        with mock.patch.object(sys, "frozen", True, create=True), mock.patch.object(
            sys, "executable", str(executable)
        ):
            self.assertEqual(desktop_app.program_dir(), self.program.resolve())

    @staticmethod
    def response(body=None, server="Werkzeug/3.1.9", status=200, token=None, mime="text/html"):
        response = mock.MagicMock(status=status)
        response.__enter__.return_value = response
        response.headers.get_content_type.return_value = mime
        headers = {"Server": server, "X-Mahjong-Startup": token}
        response.getheader.side_effect = headers.get
        response.read.return_value = body if body is not None else (
            b'static/js/socket.io.js id="lobby-lan-share" id="lobby-fill-ai-button"'
        )
        return response

    @mock.patch("desktop_app.http.client.HTTPConnection")
    def test_reuse_requires_game_page_and_server(self, connection):
        conn = connection.return_value
        for response in (self.response(b"static/js/socket.io.js"), self.response(server="other"),
                         self.response(status=302), self.response(mime="text/plain")):
            conn.getresponse.return_value = response
            self.assertFalse(desktop_app.is_mahjong_server(5001))
        conn.getresponse.return_value = self.response()
        self.assertTrue(desktop_app.is_mahjong_server(5001))
        connection.assert_called_with("127.0.0.1", 5001, timeout=3)
        self.assertEqual(conn.request.call_count, 5)

    @mock.patch("desktop_app.http.client.HTTPConnection")
    def test_missing_server_header_requires_matching_info(self, connection):
        for port in (5001, 5002):
            info = b'{"port":%d,"local_url":"http://127.0.0.1:5001/","lan_urls":[]}' % port
            connection.return_value.getresponse.side_effect = [
                self.response(server=""), self.response(info, mime="application/json")
            ]
            self.assertEqual(desktop_app.is_mahjong_server(5001), port == 5001)

    @mock.patch("desktop_app.http.client.HTTPConnection")
    def test_startup_requires_this_launch_token(self, connection):
        for token in (None, "wrong", "current"):
            connection.return_value.getresponse.return_value = self.response(token=token)
            self.assertEqual(desktop_app.is_mahjong_server(5001, "current"), token == "current")

    def test_only_local_probe_gets_startup_token(self):
        from flask import Flask

        app = Flask(__name__)
        app.add_url_rule("/", "index", lambda: "ok")
        desktop_app.mark_startup(app, "current")
        client = app.test_client()
        probe = {"X-Mahjong-Probe": "1"}
        header = "X-Mahjong-Startup"
        self.assertNotIn(header, client.get("/").headers)
        remote = client.get("/", headers=probe, environ_base={"REMOTE_ADDR": "192.168.1.2"})
        self.assertNotIn(header, remote.headers)
        self.assertEqual(client.get("/", headers=probe).headers[header], "current")

    def test_busy_port_is_skipped(self):
        with socket.socket() as busy:
            busy.bind(("127.0.0.1", 0))
            busy.listen()
            port = busy.getsockname()[1]
            self.assertFalse(desktop_app.port_is_free(port))
            self.assertGreater(desktop_app.find_free_port(port), port)


if __name__ == "__main__":
    unittest.main()
