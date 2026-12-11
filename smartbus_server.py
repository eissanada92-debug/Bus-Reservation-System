import base64
import getpass
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import webbrowser
from datetime import date, datetime, timedelta
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse


ROOT = Path(__file__).resolve().parent
WEB_ROOT = ROOT / "web"
LOCAL_DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".local" / "share")))
DATABASE = Path(os.environ.get(
    "SMARTBUS_DATABASE", str(LOCAL_DATA / "SmartBus" / "smartbus.sqlite3")
)).resolve()
MAX_REQUEST_BYTES = 6 * 1024 * 1024
MAX_RECEIPT_BYTES = 4 * 1024 * 1024
SESSION_SECONDS = 12 * 60 * 60
PASSWORD_ITERATIONS = 310_000
ADMIN_PASSWORD_MIN_LENGTH = 8
SESSION_COOKIE = "smartbus_session"
STATE_LOCK = threading.RLock()
PAYMENTS = {
    "cash": {"label": "Cash to the company or supervisor", "enabled": True},
    "vodafone_cash": {"label": "Vodafone Cash", "enabled": True},
    "instapay": {"label": "InstaPay", "enabled": True},
    "visa": {"label": "Visa (temporarily unavailable)", "enabled": False},
}
PAYMENT_DESTINATIONS = {
    "vodafone_cash": {"recipient": "01152885422"},
    "instapay": {"recipient": "nada127@instapay"},
}
ALEXANDRIA_STOPS = [
    {"name": "محطة سيدي جابر", "time": "08:00"},
    {"name": "محطة سان ستيفانو", "time": "09:00"},
    {"name": "محطة الرمل", "time": "11:00"},
]
# Illustrative placeholders only; these are not verified pickup points or timetables.
SAMPLE_STOP_SCHEDULES = {
    ("Cairo", "Alexandria"): [
        {"name": "نقطة تجمع افتراضية داخل القاهرة", "time": "08:30"},
        {"name": "نقطة تجمع افتراضية في كفر الدوار", "time": "10:45"},
        {"name": "نقطة وصول افتراضية داخل الإسكندرية", "time": "12:30"},
    ],
    ("Tanta", "Cairo"): [
        {"name": "نقطة تجمع افتراضية داخل طنطا", "time": "11:00"},
        {"name": "نقطة تجمع افتراضية في بنها", "time": "12:30"},
        {"name": "نقطة وصول افتراضية داخل القاهرة", "time": "14:00"},
    ],
    ("Mansoura", "Alexandria"): [
        {"name": "نقطة تجمع افتراضية داخل المنصورة", "time": "13:30"},
        {"name": "نقطة تجمع افتراضية في دمنهور", "time": "15:15"},
        {"name": "نقطة وصول افتراضية داخل الإسكندرية", "time": "16:30"},
    ],
}
LOCAL_DEPARTURES = [
    {"id": "TRIP-1", "source": "Cairo", "destination": "Alexandria", "day": 1, "time": "09:00", "busId": "BUS-101", "seats": 40, "price": 250, "monthlyPrice": 4500, "yearlyPrice": 48000, "supervisorName": "Ahmed Hassan", "supervisorPhone": "+20 10 0000 0011"},
    {"id": "TRIP-2", "source": "Tanta", "destination": "Cairo", "day": 2, "time": "11:30", "busId": "BUS-202", "seats": 35, "price": 150, "monthlyPrice": 2700, "yearlyPrice": 28800, "supervisorName": "Mona Ali", "supervisorPhone": "+20 10 0000 0012"},
    {"id": "TRIP-3", "source": "Mansoura", "destination": "Alexandria", "day": 3, "time": "14:00", "busId": "BUS-303", "seats": 45, "price": 220, "monthlyPrice": 3960, "yearlyPrice": 42240, "supervisorName": "Omar Samir", "supervisorPhone": "+20 10 0000 0013"},
]


def connect():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    return connection


def default_state():
    today = date.today()
    trips = []
    buses = [
        {"id": "BUS-101", "model": "Mercedes Tourismo", "capacity": 40},
        {"id": "BUS-202", "model": "Volvo 9700", "capacity": 35},
        {"id": "BUS-303", "model": "Scania Touring", "capacity": 45},
    ]
    for departure in LOCAL_DEPARTURES:
        trip = dict(departure)
        trip["date"] = (today + timedelta(days=trip.pop("day"))).isoformat()
        trips.append(trip)
    return {
        "buses": buses,
        "trips": trips,
        "bookings": [],
        "subscriptions": [],
        "waitlists": {},
        "cancellations": [],
        "bookingsEnabled": False,
    }


def password_hash(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS)
    return salt.hex() + "$" + digest.hex()


def verify_password(password, stored):
    try:
        salt_hex, digest_hex = stored.split("$", 1)
        candidate = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), PASSWORD_ITERATIONS
        ).hex()
        return hmac.compare_digest(candidate, digest_hex)
    except (ValueError, TypeError):
        return False


def initialize_database(require_admin=True):
    connection = connect()
    try:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL CHECK (role IN ('admin', 'passenger')),
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                csrf_token TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS login_attempts (
                ip TEXT NOT NULL,
                attempted_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS app_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                state_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS receipts (
                target_id TEXT PRIMARY KEY,
                image BLOB NOT NULL,
                mime_type TEXT NOT NULL,
                uploaded_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
            CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts(ip, attempted_at);
            """
        )
        connection.execute(
            "INSERT OR IGNORE INTO app_state(id, state_json) VALUES(1, ?)",
            (json.dumps(default_state(), ensure_ascii=False),),
        )
        username = os.environ.get("SMARTBUS_ADMIN_USERNAME", "admin").strip()
        password = os.environ.get("SMARTBUS_ADMIN_PASSWORD", "")
        existing = connection.execute(
            "SELECT id FROM users WHERE username = ? AND role = 'admin'", (username,)
        ).fetchone()
        if require_admin and not existing:
            if len(password) < ADMIN_PASSWORD_MIN_LENGTH:
                raise RuntimeError(
                    f"Set SMARTBUS_ADMIN_PASSWORD to a private password with at least "
                    f"{ADMIN_PASSWORD_MIN_LENGTH} characters "
                    "before the first start. Do not share it in chat."
                )
            connection.execute(
                "INSERT INTO users(username, display_name, role, password_hash, created_at) "
                "VALUES(?, ?, 'admin', ?, ?)",
                (username, "SmartBus Administrator", password_hash(password), int(time.time())),
            )
        connection.execute("DELETE FROM sessions WHERE expires_at < ?", (int(time.time()),))
        connection.commit()
    finally:
        connection.close()


def admin_account_exists():
    connection = connect()
    try:
        return connection.execute(
            "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
        ).fetchone() is not None
    finally:
        connection.close()


def create_admin_account():
    username = input("Admin username [admin]: ").strip().lower() or "admin"
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", username):
        raise ValueError("Username must be 3–32 letters or numbers.")
    password = getpass.getpass(
        f"Choose admin password (at least {ADMIN_PASSWORD_MIN_LENGTH} characters): "
    )
    confirmation = getpass.getpass("Confirm admin password: ")
    if len(password) < ADMIN_PASSWORD_MIN_LENGTH:
        raise ValueError(
            f"Admin password must contain at least {ADMIN_PASSWORD_MIN_LENGTH} characters."
        )
    if not hmac.compare_digest(password, confirmation):
        raise ValueError("Passwords do not match.")
    connection = connect()
    try:
        existing = connection.execute(
            "SELECT id FROM users WHERE role = 'admin'"
        ).fetchone()
        if existing:
            raise ValueError("An admin account already exists; use its sign-in instead.")
        connection.execute(
            "INSERT INTO users(username, display_name, role, password_hash, created_at) "
            "VALUES(?, ?, 'admin', ?, ?)",
            (username, "SmartBus Administrator", password_hash(password), int(time.time())),
        )
        connection.commit()
    finally:
        connection.close()
    print(f"Admin account '{username}' created. Keep the password private.")


def reset_admin_password():
    username = input("Admin username to reset: ").strip().lower()
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", username):
        raise ValueError("Username must be 3–32 letters or numbers.")
    password = getpass.getpass(
        f"Choose new admin password (at least {ADMIN_PASSWORD_MIN_LENGTH} characters): "
    )
    confirmation = getpass.getpass("Confirm new admin password: ")
    if len(password) < ADMIN_PASSWORD_MIN_LENGTH:
        raise ValueError(
            f"Admin password must contain at least {ADMIN_PASSWORD_MIN_LENGTH} characters."
        )
    if not hmac.compare_digest(password, confirmation):
        raise ValueError("Passwords do not match.")

    connection = connect()
    try:
        admin = connection.execute(
            "SELECT id FROM users WHERE username = ? AND role = 'admin'", (username,)
        ).fetchone()
        if not admin:
            raise ValueError(f"No admin account found with username '{username}'.")
        connection.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (password_hash(password), admin["id"]),
        )
        connection.execute("DELETE FROM sessions WHERE user_id = ?", (admin["id"],))
        connection.commit()
    finally:
        connection.close()
    print(f"Password reset for admin account '{username}'. Sign in with the new password.")


def recover_admin_account():
    new_username = input("New admin username: ").strip().lower()
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", new_username):
        raise ValueError("Username must be 3–32 letters or numbers.")
    password = getpass.getpass(
        f"Choose new admin password (at least {ADMIN_PASSWORD_MIN_LENGTH} characters): "
    )
    confirmation = getpass.getpass("Confirm new admin password: ")
    if len(password) < ADMIN_PASSWORD_MIN_LENGTH:
        raise ValueError(
            f"Admin password must contain at least {ADMIN_PASSWORD_MIN_LENGTH} characters."
        )
    if not hmac.compare_digest(password, confirmation):
        raise ValueError("Passwords do not match.")

    connection = connect()
    try:
        admins = connection.execute(
            "SELECT id FROM users WHERE role = 'admin' ORDER BY id"
        ).fetchall()
        if not admins:
            raise ValueError("No admin account exists; use --create-admin instead.")
        if len(admins) != 1:
            raise ValueError(
                "More than one admin account exists; recovery requires exactly one admin."
            )
        admin_id = admins[0]["id"]
        conflicting_user = connection.execute(
            "SELECT 1 FROM users WHERE username = ? AND id != ?",
            (new_username, admin_id),
        ).fetchone()
        if conflicting_user:
            raise ValueError(f"Username '{new_username}' is already in use.")
        connection.execute(
            "UPDATE users SET username = ?, password_hash = ? WHERE id = ?",
            (new_username, password_hash(password), admin_id),
        )
        connection.execute("DELETE FROM sessions WHERE user_id = ?", (admin_id,))
        connection.commit()
    finally:
        connection.close()
    print(f"Admin account recovered. Sign in as '{new_username}' with the new password.")


def update_admin_account():
    current_username = input("Current admin username: ").strip().lower()
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", current_username):
        raise ValueError("Username must be 3–32 letters or numbers.")
    new_username = input("New admin username: ").strip().lower()
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", new_username):
        raise ValueError("Username must be 3–32 letters or numbers.")
    password = getpass.getpass(
        f"Choose new admin password (at least {ADMIN_PASSWORD_MIN_LENGTH} characters): "
    )
    confirmation = getpass.getpass("Confirm new admin password: ")
    if len(password) < ADMIN_PASSWORD_MIN_LENGTH:
        raise ValueError(
            f"Admin password must contain at least {ADMIN_PASSWORD_MIN_LENGTH} characters."
        )
    if not hmac.compare_digest(password, confirmation):
        raise ValueError("Passwords do not match.")

    connection = connect()
    try:
        admin = connection.execute(
            "SELECT id FROM users WHERE username = ? AND role = 'admin'",
            (current_username,),
        ).fetchone()
        if not admin:
            raise ValueError(f"No admin account found with username '{current_username}'.")
        conflicting_user = connection.execute(
            "SELECT 1 FROM users WHERE username = ? AND id != ?",
            (new_username, admin["id"]),
        ).fetchone()
        if conflicting_user:
            raise ValueError(f"Username '{new_username}' is already in use.")
        connection.execute(
            "UPDATE users SET username = ?, password_hash = ? WHERE id = ?",
            (new_username, password_hash(password), admin["id"]),
        )
        connection.execute("DELETE FROM sessions WHERE user_id = ?", (admin["id"],))
        connection.commit()
    finally:
        connection.close()
    print(f"Admin account updated. Sign in as '{new_username}' with the new password.")


class SmartBusHandler(BaseHTTPRequestHandler):
    server_version = "SmartBus/1.0"

    def log_message(self, format_string, *args):
        # Avoid writing request data such as account names to the console log.
        sys.stderr.write("%s - %s\n" % (self.address_string(), format_string % args))

    def send_json(self, status, value, extra_headers=None):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
        if extra_headers:
            for name, value in extra_headers.items():
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path):
        try:
            content = path.read_bytes()
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        suffix = path.suffix.lower()
        content_type = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".svg": "image/svg+xml",
        }.get(suffix, "application/octet-stream")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
        self.end_headers()
        self.wfile.write(content)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid request length.")
        if length < 1 or length > MAX_REQUEST_BYTES:
            raise ValueError("Request is empty or exceeds the 6 MB limit.")
        try:
            value = json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise ValueError("Request body must be valid JSON.") from error
        if not isinstance(value, dict):
            raise ValueError("Request body must be a JSON object.")
        return value

    def client_ip(self):
        return self.client_address[0]

    def session(self):
        cookie = SimpleCookie()
        cookie.load(self.headers.get("Cookie", ""))
        morsel = cookie.get(SESSION_COOKIE)
        if not morsel:
            return None
        token_hash = hashlib.sha256(morsel.value.encode("utf-8")).hexdigest()
        connection = connect()
        try:
            row = connection.execute(
                "SELECT users.id, users.username, users.display_name, users.phone, users.role, "
                "sessions.csrf_token FROM sessions JOIN users ON users.id = sessions.user_id "
                "WHERE sessions.token_hash = ? AND sessions.expires_at >= ?",
                (token_hash, int(time.time())),
            ).fetchone()
            return dict(row) if row else None
        finally:
            connection.close()

    def require_role(self, role=None):
        user = self.session()
        if not user:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Sign in to continue."})
            return None
        if role and user["role"] != role:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "This page is not available for this account."})
            return None
        return user

    def verify_mutation(self, user=None, require_session=False):
        origin = self.headers.get("Origin")
        host = self.headers.get("Host", "")
        if not origin or urlparse(origin).netloc.lower() != host.lower():
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Request origin was rejected."})
            return False
        if require_session and not user:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Sign in to continue."})
            return False
        if user and not hmac.compare_digest(
            self.headers.get("X-CSRF-Token", ""), user["csrf_token"]
        ):
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Security token expired; sign in again."})
            return False
        return True

    def do_GET(self):
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path == "/favicon.ico":
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return
        if path == "/":
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/customer")
            self.end_headers()
            return
        if path == "/customer":
            self.send_file(WEB_ROOT / "customer.html")
            return
        if path == "/admin":
            self.send_file(WEB_ROOT / "index.html")
            return
        if path == "/api/session":
            user = self.session()
            self.send_json(HTTPStatus.OK, {
                "user": {key: user[key] for key in ("username", "display_name", "phone", "role")} if user else None,
                "csrfToken": user["csrf_token"] if user else None,
            })
            return
        if path == "/api/trips":
            state = self.get_state()
            trips = []
            for trip in state["trips"]:
                item = {key: value for key, value in trip.items()
                        if key not in {"supervisorPhone"}}
                route_key = (trip.get("source"), trip.get("destination"))
                if not item.get("stops"):
                    item["stops"] = SAMPLE_STOP_SCHEDULES.get(route_key, [])
                    item["stopsAreSample"] = True
                else:
                    item["stopsAreSample"] = False
                taken = [booking.get("seat") for booking in state["bookings"]
                         if booking.get("tripId") == trip["id"]
                         and booking.get("paymentStatus") != "rejected"]
                item["bookedSeats"] = taken
                item["seatsAvailable"] = max(0, int(trip["seats"]) - len(taken))
                trips.append(item)
            self.send_json(HTTPStatus.OK, {
                "trips": trips,
                "alexandriaStops": ALEXANDRIA_STOPS,
                "alexandriaStopsSource": "Provided by the project owner; not independently verified.",
                "bookingsEnabled": bool(state.get("bookingsEnabled", False)),
            })
            return
        if path == "/api/payment-options":
            self.send_json(HTTPStatus.OK, {
                "methods": PAYMENTS,
                "destinations": PAYMENT_DESTINATIONS,
                "visaNote": "Card payments are unavailable until a Fawry or Paymob merchant checkout link is configured.",
            })
            return
        if path == "/api/my":
            user = self.require_role("passenger")
            if user:
                state = self.get_state()
                bookings = [item for item in state["bookings"] if item.get("userId") == user["id"]]
                subscriptions = [item for item in state["subscriptions"] if item.get("userId") == user["id"]]
                self.send_json(HTTPStatus.OK, {"bookings": bookings, "subscriptions": subscriptions})
            return
        if path == "/api/admin/state":
            if self.require_role("admin"):
                self.send_json(HTTPStatus.OK, self.get_state())
            return
        if path == "/api/admin/receipts":
            if not self.require_role("admin"):
                return
            state = self.get_state()
            pending_ids = {
                item["id"] for item in state["bookings"] + state["subscriptions"]
                if item.get("paymentStatus") == "pending"
            }
            connection = connect()
            try:
                rows = connection.execute(
                    "SELECT target_id, mime_type, uploaded_at FROM receipts ORDER BY uploaded_at DESC"
                ).fetchall()
            finally:
                connection.close()
            receipts = [
                {"targetId": row["target_id"], "mimeType": row["mime_type"],
                 "uploadedAt": row["uploaded_at"]}
                for row in rows if row["target_id"] in pending_ids
            ]
            self.send_json(HTTPStatus.OK, {"receipts": receipts})
            return
        if path.startswith("/api/admin/receipt/"):
            if not self.require_role("admin"):
                return
            target_id = path.rsplit("/", 1)[-1]
            connection = connect()
            try:
                row = connection.execute(
                    "SELECT image, mime_type FROM receipts WHERE target_id = ?", (target_id,)
                ).fetchone()
            finally:
                connection.close()
            if not row:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Receipt not found."})
                return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", row["mime_type"])
            self.send_header("Content-Length", str(len(row["image"])))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(row["image"])
            return
        relative = path.lstrip("/")
        if not relative:
            relative = "customer.html"
        resolved = (WEB_ROOT / relative).resolve()
        if not resolved.is_relative_to(WEB_ROOT.resolve()) or not resolved.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        self.send_file(resolved)

    def do_POST(self):
        path = urlparse(self.path).path
        user = self.session()
        auth_endpoint = path in ("/api/login", "/api/register")
        if not self.verify_mutation(
            None if auth_endpoint else user,
            require_session=not auth_endpoint,
        ):
            return
        if path.startswith("/api/admin/") and (not user or user["role"] != "admin"):
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Admin access is required."})
            return
        if path in ("/api/bookings", "/api/subscriptions", "/api/bookings/cancel") \
                and (not user or user["role"] != "passenger"):
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Passenger sign-in is required."})
            return
        try:
            data = self.read_json()
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return
        try:
            if path == "/api/register":
                self.register(data)
            elif path == "/api/login":
                self.login(data)
            elif path == "/api/logout":
                self.logout(user)
            elif path == "/api/admin/state":
                with STATE_LOCK:
                    self.replace_state(data, user)
            elif path == "/api/bookings":
                with STATE_LOCK:
                    self.create_booking(data, user)
            elif path == "/api/subscriptions":
                with STATE_LOCK:
                    self.create_subscription(data, user)
            elif path == "/api/bookings/cancel":
                with STATE_LOCK:
                    self.cancel_booking(data, user)
            elif path.startswith("/api/admin/receipt/") and path.endswith("/approve"):
                with STATE_LOCK:
                    self.review_payment(path.split("/")[-2], True, user)
            elif path.startswith("/api/admin/receipt/") and path.endswith("/reject"):
                with STATE_LOCK:
                    self.review_payment(path.split("/")[-2], False, user)
            else:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "API route not found."})
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except sqlite3.IntegrityError:
            self.send_json(HTTPStatus.CONFLICT, {"error": "That account or booking already exists."})
        except Exception:
            self.log_error("Request failed on %s", path)
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "The request could not be completed."})

    def do_PUT(self):
        path = urlparse(self.path).path
        user = self.require_role("admin")
        if not user or not self.verify_mutation(user, require_session=True):
            return
        try:
            data = self.read_json()
            with STATE_LOCK:
                self.replace_state(data, user)
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})

    def register(self, data):
        username = str(data.get("username", "")).strip().lower()
        display_name = str(data.get("displayName", "")).strip()
        phone = str(data.get("phone", "")).strip()
        password = str(data.get("password", ""))
        if not re.fullmatch(r"[a-z0-9._-]{3,32}", username):
            raise ValueError("Username must be 3–32 letters or numbers.")
        if not display_name or len(display_name) > 70 or not re.fullmatch(r"[+()\d\s-]{7,24}", phone):
            raise ValueError("Enter your name and a valid phone number.")
        if len(password) < 12 or len(password) > 200:
            raise ValueError("Choose a password with at least 12 characters.")
        connection = connect()
        try:
            cursor = connection.execute(
                "INSERT INTO users(username, display_name, phone, role, password_hash, created_at) "
                "VALUES(?, ?, ?, 'passenger', ?, ?)",
                (username, display_name, phone, password_hash(password), int(time.time())),
            )
            user = {"id": cursor.lastrowid, "username": username, "display_name": display_name,
                    "phone": phone, "role": "passenger"}
            self.start_session(user, connection)
            connection.commit()
        finally:
            connection.close()

    def login(self, data):
        username = str(data.get("username", "")).strip().lower()
        password = str(data.get("password", ""))
        connection = connect()
        try:
            cutoff = int(time.time()) - 15 * 60
            connection.execute("DELETE FROM login_attempts WHERE attempted_at < ?", (cutoff,))
            failures = connection.execute(
                "SELECT COUNT(*) AS count FROM login_attempts WHERE ip = ? AND attempted_at >= ?",
                (self.client_ip(), cutoff),
            ).fetchone()["count"]
            if failures >= 8:
                self.send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "Too many sign-in attempts. Try again in 15 minutes."})
                return
            row = connection.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            valid = row and verify_password(password, row["password_hash"])
            if not valid:
                connection.execute(
                    "INSERT INTO login_attempts(ip, attempted_at) VALUES(?, ?)",
                    (self.client_ip(), int(time.time())),
                )
                connection.commit()
                self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Username or password is incorrect."})
                return
            connection.execute("DELETE FROM login_attempts WHERE ip = ?", (self.client_ip(),))
            self.start_session(dict(row), connection)
            connection.commit()
        finally:
            connection.close()

    def start_session(self, user, connection):
        token = secrets.token_urlsafe(32)
        csrf_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        expires = int(time.time()) + SESSION_SECONDS
        connection.execute("DELETE FROM sessions WHERE user_id = ?", (user["id"],))
        connection.execute(
            "INSERT INTO sessions(token_hash, user_id, csrf_token, expires_at) VALUES(?, ?, ?, ?)",
            (token_hash, user["id"], csrf_token, expires),
        )
        secure = "; Secure" if os.environ.get("SMARTBUS_SECURE_COOKIES") == "1" else ""
        cookie = (
            f"{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; "
            f"Max-Age={SESSION_SECONDS}{secure}"
        )
        self.send_json(HTTPStatus.OK, {
            "user": {key: user.get(key, "") for key in ("username", "display_name", "phone", "role")},
            "csrfToken": csrf_token,
        }, {"Set-Cookie": cookie})

    def logout(self, user):
        cookie = SimpleCookie()
        cookie.load(self.headers.get("Cookie", ""))
        morsel = cookie.get(SESSION_COOKIE)
        if morsel:
            token_hash = hashlib.sha256(morsel.value.encode("utf-8")).hexdigest()
            connection = connect()
            try:
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
                connection.commit()
            finally:
                connection.close()
        self.send_json(HTTPStatus.OK, {"ok": True}, {
            "Set-Cookie": f"{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"
        })

    def get_state(self):
        connection = connect()
        try:
            row = connection.execute("SELECT state_json FROM app_state WHERE id = 1").fetchone()
            return json.loads(row["state_json"]) if row else default_state()
        finally:
            connection.close()

    def replace_state(self, data, user):
        if not user or user["role"] != "admin":
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Admin access is required."})
            return
        allowed = {
            "buses", "trips", "bookings", "subscriptions", "waitlists", "cancellations",
            "bookingsEnabled",
        }
        state = data.get("state", data)
        if not isinstance(state, dict) or not {"buses", "trips", "bookings", "subscriptions", "waitlists", "cancellations"}.issubset(state):
            raise ValueError("Admin state is missing required collections.")
        if any(not isinstance(state[key], list) for key in ("buses", "trips", "bookings", "subscriptions", "cancellations")):
            raise ValueError("State collections must be lists.")
        if not isinstance(state["waitlists"], dict) or len(json.dumps(state, ensure_ascii=False)) > MAX_REQUEST_BYTES:
            raise ValueError("Admin state is invalid or too large.")
        if "bookingsEnabled" in state and not isinstance(state["bookingsEnabled"], bool):
            raise ValueError("Booking availability must be enabled or paused.")
        if not allowed.issuperset(state):
            raise ValueError("Unexpected admin state fields.")
        connection = connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            current_row = connection.execute(
                "SELECT state_json FROM app_state WHERE id = 1"
            ).fetchone()
            current = json.loads(current_row["state_json"]) if current_row else default_state()
            cancelled_ids = {item.get("id") for item in state["cancellations"]}
            submitted_booking_ids = {item.get("id") for item in state["bookings"]}
            for existing in current["bookings"]:
                if existing.get("userId") and existing.get("id") not in submitted_booking_ids \
                        and existing.get("id") not in cancelled_ids:
                    state["bookings"].append(existing)
                elif existing.get("userId") and existing.get("id") in submitted_booking_ids:
                    submitted = next(item for item in state["bookings"] if item.get("id") == existing.get("id"))
                    submitted.update({key: value for key, value in existing.items()
                                      if key in {"paymentStatus", "approvedAt", "rejectedAt"}})
            submitted_subscription_ids = {item.get("id") for item in state["subscriptions"]}
            for existing in current["subscriptions"]:
                if existing.get("userId") and existing.get("id") not in submitted_subscription_ids:
                    state["subscriptions"].append(existing)
                elif existing.get("userId") and existing.get("id") in submitted_subscription_ids:
                    submitted = next(item for item in state["subscriptions"] if item.get("id") == existing.get("id"))
                    submitted.update({key: value for key, value in existing.items()
                                      if key in {"paymentStatus", "approvedAt", "rejectedAt"}})
            connection.execute(
                "UPDATE app_state SET state_json = ? WHERE id = 1",
                (json.dumps(state, ensure_ascii=False),),
            )
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()
        self.send_json(HTTPStatus.OK, {"ok": True})

    def parse_receipt(self, data):
        encoded = data.get("receiptData")
        mime_type = data.get("receiptMime")
        if mime_type not in ("image/jpeg", "image/png", "image/webp") or not isinstance(encoded, str):
            raise ValueError("Upload a JPG, PNG or WebP transfer receipt.")
        if len(encoded) > MAX_RECEIPT_BYTES * 4 // 3 + 16:
            raise ValueError("Receipt must be 4 MB or smaller.")
        try:
            image = base64.b64decode(encoded, validate=True)
        except ValueError as error:
            raise ValueError("The receipt image could not be read.") from error
        if not image or len(image) > MAX_RECEIPT_BYTES:
            raise ValueError("Receipt must be 4 MB or smaller.")
        signatures = {
            "image/jpeg": image.startswith(b"\xff\xd8\xff"),
            "image/png": image.startswith(b"\x89PNG\r\n\x1a\n"),
            "image/webp": image.startswith(b"RIFF") and image[8:12] == b"WEBP",
        }
        if not signatures[mime_type]:
            raise ValueError("The uploaded file does not match its image type.")
        return image, mime_type

    def create_booking(self, data, user):
        if user["role"] != "passenger":
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Passenger sign-in is required to book."})
            return
        trip_id = str(data.get("tripId", ""))
        seat = data.get("seat")
        payment_method = str(data.get("paymentMethod", ""))
        if payment_method not in PAYMENTS or not PAYMENTS[payment_method]["enabled"]:
            raise ValueError("Choose an available payment method.")
        state = self.get_state()
        if not state.get("bookingsEnabled", False):
            raise ValueError("Bookings are not open yet. Check back after the admin confirms the routes and fares.")
        trip = next((item for item in state["trips"] if item["id"] == trip_id), None)
        if not trip:
            raise ValueError("That trip is no longer available.")
        try:
            seat = int(seat)
            departure = datetime.fromisoformat(f"{trip['date']}T{trip['time']}")
        except (TypeError, ValueError, KeyError) as error:
            raise ValueError("Trip or seat details are invalid.") from error
        if departure <= datetime.now():
            raise ValueError("This trip has already departed.")
        if not 1 <= seat <= int(trip["seats"]):
            raise ValueError("Choose a valid seat.")
        if any(item.get("tripId") == trip_id and int(item.get("seat", 0)) == seat
               and item.get("paymentStatus") != "rejected" for item in state["bookings"]):
            raise ValueError("That seat has already been reserved.")
        if any(item.get("tripId") == trip_id and item.get("userId") == user["id"]
               and item.get("paymentStatus") != "rejected" for item in state["bookings"]):
            raise ValueError("You already have a reservation on this trip.")
        image, mime_type = self.parse_receipt(data) if payment_method != "cash" else (None, None)
        booking_id = "BK-" + secrets.token_hex(4).upper()
        booking = {
            "id": booking_id, "tripId": trip_id, "seat": seat,
            "name": user["display_name"], "phone": user["phone"], "userId": user["id"],
            "paymentMethod": payment_method, "amount": float(trip["price"]),
            "paymentStatus": "confirmed" if payment_method == "cash" else "pending",
            "createdAt": datetime.now().astimezone().isoformat(),
        }
        state["bookings"].append(booking)
        self.update_state_and_receipt(state, booking_id, image, mime_type)
        self.send_json(HTTPStatus.CREATED, {
            "booking": booking,
            "message": "Booking confirmed. Pay cash to the supervisor." if payment_method == "cash"
                       else "Receipt received. Your seat is held while an admin checks the transfer.",
        })

    def create_subscription(self, data, user):
        if user["role"] != "passenger":
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Passenger sign-in is required."})
            return
        trip_id = str(data.get("tripId", ""))
        plan = str(data.get("plan", ""))
        payment_method = str(data.get("paymentMethod", ""))
        if plan not in ("monthly", "yearly"):
            raise ValueError("Choose a monthly or yearly subscription.")
        if payment_method not in PAYMENTS or not PAYMENTS[payment_method]["enabled"] or payment_method == "cash":
            raise ValueError("Choose Vodafone Cash or InstaPay for a subscription.")
        state = self.get_state()
        if not state.get("bookingsEnabled", False):
            raise ValueError("Subscriptions are not open yet. Check back after the admin confirms the routes and fares.")
        trip = next((item for item in state["trips"] if item["id"] == trip_id), None)
        if not trip:
            raise ValueError("That route is no longer available.")
        if any(item.get("tripId") == trip_id and item.get("userId") == user["id"]
               and item.get("paymentStatus") in ("pending", "confirmed")
               and item.get("endDate", "") >= date.today().isoformat()
               for item in state["subscriptions"]):
            raise ValueError("You already have a current subscription for this route.")
        try:
            start_date = date.fromisoformat(str(data.get("startDate")))
        except ValueError as error:
            raise ValueError("Enter a valid subscription start date.") from error
        if plan == "monthly":
            month = start_date.month % 12 + 1
            year = start_date.year + (1 if start_date.month == 12 else 0)
            next_month = date(year, month, 1)
            end_date = next_month - timedelta(days=1)
        else:
            try:
                end_date = start_date.replace(year=start_date.year + 1) - timedelta(days=1)
            except ValueError:
                end_date = start_date.replace(year=start_date.year + 1, day=28) - timedelta(days=1)
        image, mime_type = self.parse_receipt(data)
        subscription_id = "SUB-" + secrets.token_hex(4).upper()
        subscription = {
            "id": subscription_id, "tripId": trip_id, "userId": user["id"],
            "name": user["display_name"], "phone": user["phone"], "plan": plan,
            "amount": float(trip["monthlyPrice"] if plan == "monthly" else trip["yearlyPrice"]),
            "paymentMethod": payment_method, "paymentStatus": "pending",
            "startDate": start_date.isoformat(), "endDate": end_date.isoformat(),
            "createdAt": datetime.now().astimezone().isoformat(),
        }
        state["subscriptions"].append(subscription)
        self.update_state_and_receipt(state, subscription_id, image, mime_type)
        self.send_json(HTTPStatus.CREATED, {
            "subscription": subscription,
            "message": "Subscription request received. It becomes active after admin payment review.",
        })

    def update_state_and_receipt(self, state, target_id, image, mime_type):
        connection = connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "UPDATE app_state SET state_json = ? WHERE id = 1",
                (json.dumps(state, ensure_ascii=False),),
            )
            if image is not None:
                connection.execute(
                    "INSERT OR REPLACE INTO receipts(target_id, image, mime_type, uploaded_at) VALUES(?, ?, ?, ?)",
                    (target_id, image, mime_type, int(time.time())),
                )
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def review_payment(self, target_id, approve, user):
        if user["role"] != "admin":
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Admin access is required."})
            return
        state = self.get_state()
        target = next((item for collection in ("bookings", "subscriptions")
                       for item in state[collection] if item["id"] == target_id), None)
        if not target or target.get("paymentStatus") != "pending":
            raise ValueError("This payment request is no longer pending.")
        if approve:
            target["paymentStatus"] = "confirmed"
            target["approvedAt"] = datetime.now().astimezone().isoformat()
        else:
            target["paymentStatus"] = "rejected"
            target["rejectedAt"] = datetime.now().astimezone().isoformat()
        connection = connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "UPDATE app_state SET state_json = ? WHERE id = 1",
                (json.dumps(state, ensure_ascii=False),),
            )
            connection.execute("DELETE FROM receipts WHERE target_id = ?", (target_id,))
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()
        self.send_json(HTTPStatus.OK, {"ok": True, "paymentStatus": target["paymentStatus"]})

    def cancel_booking(self, data, user):
        if user["role"] != "passenger":
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Passenger sign-in is required."})
            return
        booking_id = str(data.get("bookingId", ""))
        state = self.get_state()
        booking = next((item for item in state["bookings"]
                        if item["id"] == booking_id and item.get("userId") == user["id"]), None)
        if not booking:
            raise ValueError("Booking not found.")
        trip = next((item for item in state["trips"] if item["id"] == booking["tripId"]), None)
        if not trip:
            raise ValueError("The trip for this booking could not be found.")
        departure = datetime.fromisoformat(f"{trip['date']}T{trip['time']}")
        if (departure - datetime.now()).total_seconds() < 60 * 60:
            raise ValueError("Cancellation is closed during the final hour before departure.")
        state["bookings"].remove(booking)
        state["cancellations"].append(booking)
        self.update_state_and_receipt(state, booking_id, None, None)
        self.send_json(HTTPStatus.OK, {"ok": True})


def main():
    if sys.argv[1:] == ["--create-admin"]:
        try:
            initialize_database(require_admin=False)
            create_admin_account()
        except (RuntimeError, ValueError, sqlite3.Error) as error:
            print(f"Admin setup failed: {error}", file=sys.stderr)
            return 1
        return 0
    if sys.argv[1:] == ["--reset-admin-password"]:
        try:
            initialize_database(require_admin=False)
            reset_admin_password()
        except (RuntimeError, ValueError, EOFError, sqlite3.Error) as error:
            print(f"Admin password reset failed: {error}", file=sys.stderr)
            return 1
        return 0
    if sys.argv[1:] == ["--update-admin-account"]:
        try:
            initialize_database(require_admin=False)
            update_admin_account()
        except (RuntimeError, ValueError, EOFError, sqlite3.Error) as error:
            print(f"Admin account update failed: {error}", file=sys.stderr)
            return 1
        return 0
    if sys.argv[1:] == ["--recover-admin-account"]:
        try:
            initialize_database(require_admin=False)
            recover_admin_account()
        except (RuntimeError, ValueError, EOFError, sqlite3.Error) as error:
            print(f"Admin account recovery failed: {error}", file=sys.stderr)
            return 1
        return 0
    open_browser = sys.argv[1:] == ["--open-browser"]
    if sys.argv[1:] and not open_browser:
        print(
            "Usage: python smartbus_server.py "
            "[--create-admin|--reset-admin-password|--update-admin-account|"
            "--recover-admin-account|--open-browser]",
            file=sys.stderr,
        )
        return 2
    try:
        initialize_database(require_admin=False)
        if not admin_account_exists():
            if os.environ.get("SMARTBUS_ADMIN_PASSWORD"):
                initialize_database()
            else:
                print("First-time setup: create your SmartBus administrator account.")
                create_admin_account()
    except (RuntimeError, ValueError, EOFError, sqlite3.Error) as error:
        print(f"SmartBus startup failed: {error}", file=sys.stderr)
        return 1
    host = os.environ.get("SMARTBUS_HOST", "127.0.0.1")
    port = int(os.environ.get("SMARTBUS_PORT", "8766"))
    server = ThreadingHTTPServer((host, port), SmartBusHandler)
    server.daemon_threads = True
    print(f"SmartBus passenger site: http://{host}:{port}/customer")
    print(f"SmartBus admin sign-in: http://{host}:{port}/admin")
    if open_browser:
        threading.Timer(0.75, webbrowser.open, args=(f"http://{host}:{port}/customer",)).start()
    if host not in ("127.0.0.1", "localhost", "::1"):
        print("WARNING: Public/network access requires HTTPS via a trusted reverse proxy.", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSmartBus server stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
