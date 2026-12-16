import hashlib
import os
import tempfile
import unittest
from unittest.mock import patch

from backend.accounts import (
    AUTH_ATTEMPTS, AUTH_WINDOW_SECONDS, TOKEN_TTL_SECONDS, AccountError, AccountManager,
)


class AuthTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = os.path.join(temp.name, "accounts.db")
        self.manager = AccountManager(self.path)

    def test_login_dimensions_reset_expiry_and_capacity(self):
        m = self.manager
        m.register("alice", "secret123")
        with patch("backend.accounts.time.monotonic", return_value=100) as clock:
            for i in range(AUTH_ATTEMPTS):
                with self.assertRaises(AccountError):
                    m.login(" alice ", "invalid", source=str(i))
                with self.assertRaises(AccountError):
                    m.login("missing" + str(i), "invalid", source="shared")
            with patch.object(m, "_hash_password") as hash_password:
                for name, source in [("alice", "other"), ("bobby", "shared")]:
                    with self.assertRaisesRegex(AccountError, "次數過多"):
                        m.login(name, "secret123", source=source)
                hash_password.assert_not_called()
            clock.return_value += AUTH_WINDOW_SECONDS
            with self.assertRaises(AccountError):
                m.login("alice", "invalid", source="shared")
            m.login("alice", "secret123", source="shared")
            self.assertFalse(m.attempts.entries)
            with patch("backend.accounts.AUTH_MAX_KEYS", 3):
                for i in range(10):
                    m.resume("invalid", source=str(i))
                self.assertEqual(len(m.attempts.entries), 3)

    def test_legacy_migration_fixed_expiry_and_rotation(self):
        with self.manager._connect() as db:
            db.execute("DROP TABLE accounts")
            db.execute("""CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT UNIQUE,
                        salt TEXT, password_hash TEXT, session_token TEXT, active_room_id TEXT, created_at INTEGER)""")
            db.execute("INSERT INTO accounts VALUES ('old', 'legacy', '', '', 'old-token', NULL, 1)")
        with patch("backend.accounts.time.time", return_value=1000) as now:
            m = AccountManager(self.path)
            self.assertEqual(m.resume("old-token")["id"], "old")
            first = m.register("alice", "secret123")
            second = m.login("alice", "secret123")
            self.assertIsNone(m.resume(first["token"]))
            with m._connect() as db:
                for token in ("old-token", second["token"]):
                    digest = hashlib.sha256(token.encode()).hexdigest()
                    self.assertIsNotNone(db.execute("SELECT id FROM accounts WHERE session_token=?", (digest,)).fetchone())
                    self.assertIsNone(m.resume(digest))
            now.return_value += TOKEN_TTL_SECONDS - 1
            m = AccountManager(self.path)
            self.assertTrue(m.resume("old-token"))
            now.return_value += 1
            self.assertIsNone(m.resume("old-token"))
            self.assertIsNone(m.resume(second["token"]))

    def client(self):
        if not hasattr(self, "game"):
            with patch.dict(os.environ, MAHJONG_DB_PATH=self.path):
                import app
            self.game = app
            for context in (
                patch.multiple(app, account_manager=self.manager, rooms={}, rooms_by_uid={},
                               online_sessions={}, socket_accounts={}, matchmaking_queue=[]),
                patch.object(app, "get_lan_ips", return_value=[]),
                patch.object(app.socketio, "start_background_task"),
            ):
                context.start()
                self.addCleanup(context.stop)
        client = self.game.socketio.test_client(self.game.app)
        self.addCleanup(client.disconnect)
        return client

    def auth(self, client, event="register_account", name="alice"):
        client.emit(event, {"username": name, "password": "secret123"})
        return next(e["args"][0] for e in client.get_received() if e["name"] == "auth_success")

    def test_registration_and_invalid_resume_limits(self):
        client = self.client()
        token = self.auth(client)["token"]
        for _ in range(AUTH_ATTEMPTS - 1):
            client.emit("register_account", ["bad"])
        client.get_received()
        with patch.object(self.manager, "_hash_password") as hash_password:
            client.emit("register_account", {"username": "bobby", "password": "secret123"})
            self.assertIn("次數過多", client.get_received()[0]["args"][0]["message"])
            hash_password.assert_not_called()
        for _ in range(AUTH_ATTEMPTS):
            client.emit("resume_session", {"token": ["bad"]})
        with patch.object(self.manager, "_connect") as connect:
            client.emit("resume_session", {"token": token})
            connect.assert_not_called()
        self.assertEqual([e["name"] for e in client.get_received()], ["auth_failed"] * (AUTH_ATTEMPTS + 1))

    def test_expired_resume_and_malformed_login(self):
        client = self.client()
        with patch("backend.accounts.time.time", return_value=1):
            account = self.manager.register("alice", "secret123")
        client.emit("resume_session", {"token": account["token"]})
        self.assertEqual(client.get_received()[0]["name"], "auth_failed")
        errors = []
        for name in ("alice", "bobby"):
            client.emit("login_account", {"username": name, "password": {}})
            errors.append(client.get_received()[0]["args"][0]["message"])
        self.assertEqual(errors[0], errors[1])
        self.assertFalse(self.game.socket_accounts)

    def test_relogin_logout_and_rejoin(self):
        first, second = self.client(), self.client()
        auth = self.auth(first)
        uid = auth["account"]["id"]
        first.emit("create_room", {})
        room = self.game.rooms_by_uid[uid]
        old_sid = next(iter(self.game.socket_accounts))
        fresh = self.auth(second, "login_account")
        self.assertIsNone(self.manager.resume(auth["token"]))
        self.assertIn("auth_failed", [e["name"] for e in first.get_received()])
        self.assertEqual(set(self.game.socketio.server.rooms(old_sid)), {old_sid})
        first.emit("request_social", {})
        self.assertEqual(first.get_received()[0]["name"], "server_error")
        first.emit("resume_session", {"token": fresh["token"]})
        self.assertIn("rejoin_success", [e["name"] for e in first.get_received()])
        second.emit("logout_account")
        self.assertIn("logged_out", [e["name"] for e in second.get_received()])
        self.assertIn("auth_failed", [e["name"] for e in first.get_received()])
        self.assertFalse(self.game.socket_accounts)
        self.assertFalse(self.game.online_sessions)
        self.assertFalse(self.game.rooms[room]["players"][0]["connected"])
        self.assertIsNone(self.manager.resume(fresh["token"]))

    def test_switch_and_logout_clear_queue(self):
        client = self.client()
        uid = self.auth(client)["account"]["id"]
        client.emit("join_matchmaking", {})
        self.assertTrue(self.game.matchmaking_queue)
        self.auth(client, name="bobby")
        self.assertNotIn(uid, self.game.online_sessions)
        self.assertFalse(self.game.matchmaking_queue)
        client.emit("join_ranked", {})
        self.assertTrue(self.game.matchmaking_queue)
        client.emit("logout_account", {"id": uid})
        self.assertFalse(self.game.matchmaking_queue)
