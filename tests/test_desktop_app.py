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

    def test_busy_port_is_skipped(self):
        with socket.socket() as busy:
            busy.bind(("127.0.0.1", 0))
            busy.listen()
            port = busy.getsockname()[1]
            self.assertFalse(desktop_app.port_is_free(port))
            self.assertGreater(desktop_app.find_free_port(port), port)


if __name__ == "__main__":
    unittest.main()
