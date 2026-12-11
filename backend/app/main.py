import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import ssl
from collections.abc import Generator
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote, urlencode, urlsplit
from uuid import uuid4

import httpx
from fastapi import (
    FastAPI,
    File,
    Header,
    HTTPException,
    Path as PathParam,
    Response,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Connection, Engine, MappingResult, RowMapping
from sqlalchemy.exc import IntegrityError


ROOT_DIR = Path(__file__).resolve().parents[2]
DEFAULT_MEDIA_DIR = ROOT_DIR / "backend" / "data" / "media"
SEED_REPORTS_PATH = Path(__file__).with_name("seed_reports.json")
MAX_MEDIA_SIZE = 10 * 1024 * 1024
DEFAULT_STORAGE_BUCKET = "report-media"
PASSWORD_HASH_ITERATIONS = 310_000
SESSION_LIFETIME = timedelta(days=30)
EMAIL_VERIFICATION_LIFETIME = timedelta(hours=24)
EMAIL_RESEND_INTERVAL = timedelta(minutes=1)
MEDIA_TYPES = {
    "image/jpeg": (".jpg", lambda content: content.startswith(b"\xff\xd8\xff")),
    "image/png": (".png", lambda content: content.startswith(b"\x89PNG\r\n\x1a\n")),
    "image/webp": (
        ".webp",
        lambda content: content.startswith(b"RIFF") and content[8:12] == b"WEBP",
    ),
}
MEDIA_FILENAME_PATTERN = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$"
)
DEFAULT_DATABASE_URL = "postgresql+psycopg://localhost/jansetu"
_engine: Engine | None = None
_engine_url: str | None = None


def to_camel(value: str) -> str:
    first, *rest = value.split("_")
    return first + "".join(part.capitalize() for part in rest)


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


def validate_media_url(value: str) -> str:
    if value.startswith("/") and not value.startswith("//"):
        return value
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Media must be a relative path or an HTTP(S) URL")
    return value


class Coordinates(ApiModel):
    lat: float
    lng: float


class MediaItem(ApiModel):
    id: str
    type: Literal["image", "video"]
    url: Annotated[str, Field(min_length=1, max_length=2048)]
    thumbnail: Annotated[str | None, Field(max_length=2048)] = None

    @field_validator("url")
    @classmethod
    def url_must_be_a_media_url(cls, value: str) -> str:
        return validate_media_url(value)

    @field_validator("thumbnail")
    @classmethod
    def thumbnail_must_be_a_media_url(cls, value: str | None) -> str | None:
        return validate_media_url(value) if value is not None else None


class Comment(ApiModel):
    id: str
    text: str
    timestamp: datetime
    author: str
    user_id: str | None = None


class UserIdentity(ApiModel):
    id: str
    display_name: str
    email: str


class UserPreferences(ApiModel):
    district: Annotated[str, Field(min_length=1, max_length=100)]
    area: Annotated[str, Field(min_length=1, max_length=100)]
    coordinates: Coordinates
    language: Literal["english", "kannada", "hindi", "tamil", "telugu"]
    is_online: bool = True


class AuthRegister(ApiModel):
    display_name: Annotated[str, Field(min_length=1, max_length=80)]
    email: Annotated[str, Field(min_length=3, max_length=254)]
    password: Annotated[str, Field(min_length=8, max_length=128)]

    @field_validator("display_name", mode="before")
    @classmethod
    def display_name_must_not_be_blank(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Name must be text")
        return value.strip()

    @field_validator("email", mode="before")
    @classmethod
    def email_must_be_valid(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Email must be text")
        email = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ValueError("Enter a valid email address")
        return email


class AuthLogin(ApiModel):
    email: Annotated[str, Field(min_length=3, max_length=254)]
    password: Annotated[str, Field(min_length=8, max_length=128)]

    @field_validator("email", mode="before")
    @classmethod
    def email_must_be_valid(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Email must be text")
        email = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ValueError("Enter a valid email address")
        return email


class AuthResponse(ApiModel):
    access_token: str
    user: UserIdentity


class VerificationNotice(ApiModel):
    email: str
    message: str


class EmailTokenRequest(ApiModel):
    token: Annotated[str, Field(min_length=20, max_length=256)]


class ResendVerificationRequest(ApiModel):
    email: Annotated[str, Field(min_length=3, max_length=254)]

    @field_validator("email", mode="before")
    @classmethod
    def email_must_be_valid(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("Email must be text")
        email = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ValueError("Enter a valid email address")
        return email


class ReportCreate(ApiModel):
    title: str
    description: str
    image_url: Annotated[str, Field(min_length=1, max_length=2048)]
    media: list[MediaItem] = Field(default_factory=list)
    district: str
    ward: str
    street: str
    coordinates: Coordinates
    ai_tag: str
    ai_confidence: int = Field(ge=0, le=100)
    status: Literal["pending", "acknowledged", "submitted", "resolved"]
    severity: int = Field(ge=1, le=10)
    type: str
    is_tamper_detected: bool | None = None
    priority: Literal["high", "medium", "low"] | None = None

    @field_validator("image_url")
    @classmethod
    def image_url_must_be_a_media_url(cls, value: str) -> str:
        return validate_media_url(value)


class Report(ReportCreate):
    id: str
    timestamp: datetime
    user_id: str | None = None
    upvotes: int = 0
    comments: list[Comment] = Field(default_factory=list)
    distance: float = 0
    has_user_upvoted: bool = False


class CommentCreate(ApiModel):
    text: Annotated[str, Field(min_length=1, max_length=2000)]


class MediaUploadResponse(ApiModel):
    url: str


def media_directory() -> Path:
    return Path(os.environ.get("JANSETU_MEDIA_DIR", DEFAULT_MEDIA_DIR))


def supabase_storage_settings() -> tuple[str, str, str]:
    project_url = (
        os.environ.get("JANSETU_SUPABASE_URL")
        or os.environ.get("SUPABASE_URL", "")
    ).strip().rstrip("/")
    server_key = (
        os.environ.get("JANSETU_SUPABASE_SECRET_KEY")
        or os.environ.get("SUPABASE_SECRET_KEY", "")
    ).strip()
    if not server_key:
        server_key = os.environ.get(
            "JANSETU_SUPABASE_SERVICE_ROLE_KEY", ""
        ).strip()
    if not server_key:
        server_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    bucket = os.environ.get(
        "JANSETU_SUPABASE_STORAGE_BUCKET", DEFAULT_STORAGE_BUCKET
    ).strip()
    parsed_url = urlsplit(project_url)
    if (
        parsed_url.scheme != "https"
        or not parsed_url.netloc
        or parsed_url.path not in {"", "/"}
        or parsed_url.query
        or parsed_url.fragment
        or not (
            server_key.startswith("sb_secret_")
            or server_key.startswith("eyJ")
        )
        or not bucket
    ):
        raise HTTPException(
            status_code=503,
            detail=(
                "Supabase Storage is not configured. Set SUPABASE_URL and "
                "SUPABASE_SECRET_KEY."
            ),
        )
    return f"{parsed_url.scheme}://{parsed_url.netloc}", server_key, bucket


def database_url() -> str:
    return os.environ.get("JANSETU_DATABASE_URL", DEFAULT_DATABASE_URL)


@contextmanager
def database_connection() -> Generator["DatabaseConnection", None, None]:
    global _engine, _engine_url

    url = database_url()
    if _engine is None or _engine_url != url:
        if _engine is not None:
            _engine.dispose()
        engine_options: dict[str, object] = {"pool_pre_ping": True}
        if url.startswith("sqlite"):
            engine_options["connect_args"] = {"check_same_thread": False}
        _engine = create_engine(url, **engine_options)
        _engine_url = url
    with _engine.begin() as connection:
        yield DatabaseConnection(connection)


class DatabaseConnection:
    def __init__(self, connection: Connection):
        self._connection = connection

    def execute(
        self, statement: str, parameters: tuple[object, ...] = ()
    ) -> MappingResult[RowMapping]:
        for index in range(len(parameters)):
            statement = statement.replace("?", f":param_{index}", 1)
        bound_parameters = {
            f"param_{index}": value for index, value in enumerate(parameters)
        }
        return self._connection.execute(text(statement), bound_parameters).mappings()

    def for_update(self, table: str | None = None) -> str:
        if self._connection.dialect.name != "postgresql":
            return ""
        return f" FOR UPDATE OF {table}" if table else " FOR UPDATE"

    def has_column(self, table_name: str, column_name: str) -> bool:
        return any(
            column["name"] == column_name
            for column in inspect(self._connection).get_columns(table_name)
        )


def serialize_report(report: Report) -> str:
    return report.model_dump_json(by_alias=True, exclude={"has_user_upvoted"})


def initialize_database() -> None:
    with database_connection() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS reports (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                payload TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                password_salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                email_verified BOOLEAN NOT NULL DEFAULT TRUE
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id),
                expires_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS user_preferences (
                user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                district TEXT NOT NULL,
                area TEXT NOT NULL,
                latitude DOUBLE PRECISION NOT NULL,
                longitude DOUBLE PRECISION NOT NULL,
                language TEXT NOT NULL,
                is_online BOOLEAN NOT NULL DEFAULT TRUE
            )
            """
        )
        if not connection.has_column("user_preferences", "is_online"):
            connection.execute(
                "ALTER TABLE user_preferences "
                "ADD COLUMN is_online BOOLEAN NOT NULL DEFAULT TRUE"
            )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS email_verification_tokens (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id),
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS report_upvotes (
                report_id TEXT NOT NULL REFERENCES reports(id),
                user_id TEXT NOT NULL REFERENCES users(id),
                PRIMARY KEY (report_id, user_id)
            )
            """
        )
        report_count = connection.execute(
            "SELECT COUNT(*) AS count FROM reports"
        ).fetchone()["count"]
        if report_count:
            return

        with SEED_REPORTS_PATH.open(encoding="utf-8") as seed_file:
            seeds = json.load(seed_file)

        now = datetime.now(timezone.utc)
        for seed in seeds:
            hours_ago = seed.pop("hoursAgo")
            seed["timestamp"] = (now - timedelta(hours=hours_ago)).isoformat()
            for comment in seed["comments"]:
                comment["timestamp"] = now.isoformat()
            report = Report.model_validate(seed)
            connection.execute(
                "INSERT INTO reports (id, created_at, payload) VALUES (?, ?, ?)",
                (report.id, report.timestamp.isoformat(), serialize_report(report)),
            )


def get_report_or_404(
    connection: DatabaseConnection, report_id: str, *, lock: bool = False
) -> Report:
    row = connection.execute(
        "SELECT payload FROM reports WHERE id = ?"
        + (connection.for_update() if lock else ""),
        (report_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Report not found")
    return Report.model_validate_json(row["payload"])


def hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PASSWORD_HASH_ITERATIONS
    ).hex()


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def smtp_settings() -> tuple[str, int, str, str | None, str | None, bool]:
    host = os.environ.get("JANSETU_SMTP_HOST", "").strip()
    sender = os.environ.get("JANSETU_SMTP_FROM", "").strip()
    username = os.environ.get("JANSETU_SMTP_USERNAME") or None
    password = os.environ.get("JANSETU_SMTP_PASSWORD") or None
    starttls_value = os.environ.get("JANSETU_SMTP_STARTTLS", "true").lower()
    try:
        port = int(os.environ.get("JANSETU_SMTP_PORT", "587"))
    except ValueError as error:
        raise HTTPException(status_code=503, detail="Email delivery is misconfigured") from error

    if (
        not host
        or not sender
        or not 1 <= port <= 65535
        or (username is None) != (password is None)
        or starttls_value not in {"true", "false", "1", "0", "yes", "no"}
    ):
        raise HTTPException(
            status_code=503,
            detail="Email delivery is not configured. Set the JANSETU_SMTP_* settings.",
        )
    use_starttls = starttls_value in {"true", "1", "yes"}
    return host, port, sender, username, password, use_starttls


def email_verification_enabled() -> bool:
    value = os.environ.get("JANSETU_EMAIL_VERIFICATION_ENABLED", "false").strip().lower()
    if value not in {"true", "false"}:
        raise HTTPException(
            status_code=503,
            detail="Email verification setting must be either true or false",
        )
    return value == "true"


def send_verification_email(email: str, token: str) -> None:
    host, port, sender, username, password, use_starttls = smtp_settings()
    frontend_url = os.environ.get(
        "JANSETU_FRONTEND_URL", "http://localhost:3000"
    ).rstrip("/")
    verification_link = (
        f"{frontend_url}/?{urlencode({'verify': token})}"
    )
    message = EmailMessage()
    message["Subject"] = "Verify your JanSetu email"
    message["From"] = sender
    message["To"] = email
    message.set_content(
        "Confirm your email address to activate your JanSetu account:\n\n"
        f"{verification_link}\n\n"
        "This link expires in 24 hours. If you did not create this account, "
        "you can ignore this message."
    )

    try:
        with smtplib.SMTP(host, port, timeout=10) as smtp:
            smtp.ehlo()
            if use_starttls:
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
            if username is not None and password is not None:
                smtp.login(username, password)
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as error:
        raise HTTPException(
            status_code=503,
            detail="Could not send the verification email. Please try again.",
        ) from error


def issue_email_verification(
    connection: DatabaseConnection, user_id: str
) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    connection.execute(
        "DELETE FROM email_verification_tokens WHERE user_id = ?", (user_id,)
    )
    connection.execute(
        """
        INSERT INTO email_verification_tokens
            (token_hash, user_id, created_at, expires_at)
        VALUES (?, ?, ?, ?)
        """,
        (
            token_digest(token),
            user_id,
            now.isoformat(),
            (now + EMAIL_VERIFICATION_LIFETIME).isoformat(),
        ),
    )
    return token


def resolve_user(
    connection: DatabaseConnection, authorization: str | None
) -> UserIdentity | None:
    if authorization is None:
        return None
    scheme, separator, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not separator or not token.strip():
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session",
            headers={"WWW-Authenticate": "Bearer"},
        )

    row = connection.execute(
        """
        SELECT users.id, users.display_name, users.email
        FROM sessions
        JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ? AND sessions.expires_at > ?
        """,
        (
            token_digest(token.strip()),
            datetime.now(timezone.utc).isoformat(),
        ),
    ).fetchone()
    if row is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return UserIdentity(
        id=row["id"], display_name=row["display_name"], email=row["email"]
    )


def create_session(
    connection: DatabaseConnection, user: UserIdentity
) -> AuthResponse:
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + SESSION_LIFETIME
    connection.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (token_digest(token), user.id, expires_at.isoformat()),
    )
    return AuthResponse(access_token=token, user=user)


def report_for_user(
    connection: DatabaseConnection, report: Report, user: UserIdentity | None
) -> Report:
    has_user_upvoted = False
    if user is not None:
        has_user_upvoted = connection.execute(
            "SELECT 1 FROM report_upvotes WHERE report_id = ? AND user_id = ?",
            (report.id, user.id),
        ).fetchone() is not None
    return report.model_copy(update={"has_user_upvoted": has_user_upvoted})


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    yield


app = FastAPI(title="JanSetu API", version="0.1.0", lifespan=lifespan)

allowed_origins = os.environ.get(
    "JANSETU_ALLOWED_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in allowed_origins.split(",") if origin.strip()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post(
    "/api/auth/register",
    response_model=AuthResponse | VerificationNotice,
)
def register(
    auth_data: AuthRegister, response: Response
) -> AuthResponse | VerificationNotice:
    salt = secrets.token_bytes(16)
    user = UserIdentity(
        id=str(uuid4()),
        display_name=auth_data.display_name,
        email=auth_data.email,
    )
    verification_required = email_verification_enabled()
    verification_token: str | None = None
    auth_response: AuthResponse | None = None
    with database_connection() as connection:
        existing_user = connection.execute(
            "SELECT 1 FROM users WHERE email = ?", (user.email,)
        ).fetchone()
        if existing_user is not None:
            raise HTTPException(
                status_code=409, detail="An account with this email already exists"
            )
        if verification_required:
            smtp_settings()
        try:
            connection.execute(
                """
                INSERT INTO users
                    (id, email, display_name, password_salt, password_hash, created_at, email_verified)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user.id,
                    user.email,
                    user.display_name,
                    salt.hex(),
                    hash_password(auth_data.password, salt),
                    datetime.now(timezone.utc).isoformat(),
                    not verification_required,
                ),
            )
            if verification_required:
                verification_token = issue_email_verification(connection, user.id)
            else:
                auth_response = create_session(connection, user)
        except IntegrityError as error:
            raise HTTPException(
                status_code=409, detail="An account with this email already exists"
            ) from error
    if verification_token is not None:
        send_verification_email(user.email, verification_token)
        response.status_code = 202
        return VerificationNotice(
            email=user.email,
            message="Check your email for a link to verify your JanSetu account.",
        )
    if auth_response is None:
        raise RuntimeError("Account registration did not produce a response")
    return auth_response


@app.post("/api/auth/verify-email", response_model=AuthResponse)
def verify_email(token_request: EmailTokenRequest) -> AuthResponse:
    with database_connection() as connection:
        row = connection.execute(
            """
            SELECT users.id, users.display_name, users.email
            FROM email_verification_tokens
            JOIN users ON users.id = email_verification_tokens.user_id
            WHERE email_verification_tokens.token_hash = ?
                AND email_verification_tokens.expires_at > ?
                AND users.email_verified = FALSE
            """
            + connection.for_update("email_verification_tokens"),
            (
                token_digest(token_request.token),
                datetime.now(timezone.utc).isoformat(),
            ),
        ).fetchone()
        if row is None:
            raise HTTPException(
                status_code=400, detail="Verification link is invalid or expired"
            )

        connection.execute(
            "UPDATE users SET email_verified = TRUE WHERE id = ?", (row["id"],)
        )
        connection.execute(
            "DELETE FROM email_verification_tokens WHERE user_id = ?", (row["id"],)
        )
        user = UserIdentity(
            id=row["id"], display_name=row["display_name"], email=row["email"]
        )
        return create_session(connection, user)


@app.post(
    "/api/auth/resend-verification",
    response_model=VerificationNotice,
    status_code=202,
)
def resend_verification(
    request_data: ResendVerificationRequest,
) -> VerificationNotice:
    email = request_data.email
    verification_token: str | None = None
    with database_connection() as connection:
        user = connection.execute(
            "SELECT id, email_verified FROM users WHERE email = ?", (email,)
        ).fetchone()
        if user is not None and not user["email_verified"]:
            previous = connection.execute(
                """
                SELECT created_at FROM email_verification_tokens
                WHERE user_id = ?
                """,
                (user["id"],),
            ).fetchone()
            last_sent = (
                datetime.fromisoformat(previous["created_at"])
                if previous is not None
                else None
            )
            now = datetime.now(timezone.utc)
            if last_sent is None or now - last_sent >= EMAIL_RESEND_INTERVAL:
                smtp_settings()
                verification_token = issue_email_verification(connection, user["id"])

    if user is not None and not user["email_verified"] and verification_token is not None:
        send_verification_email(email, verification_token)
    return VerificationNotice(
        email=email,
        message=(
            "If this address has a pending account, a verification link will be sent. "
            "Please wait one minute before requesting another."
        ),
    )


@app.post("/api/auth/login", response_model=AuthResponse)
def login(auth_data: AuthLogin) -> AuthResponse:
    with database_connection() as connection:
        row = connection.execute(
            """
            SELECT id, email, display_name, password_salt, password_hash, email_verified
            FROM users WHERE email = ?
            """,
            (auth_data.email,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=401, detail="Invalid email or password")

        salt = bytes.fromhex(row["password_salt"])
        password_hash = hash_password(auth_data.password, salt)
        if not hmac.compare_digest(password_hash, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password")
        if email_verification_enabled() and not row["email_verified"]:
            raise HTTPException(
                status_code=403,
                detail="Verify your email address before signing in.",
            )

        user = UserIdentity(
            id=row["id"], display_name=row["display_name"], email=row["email"]
        )
        return create_session(connection, user)


@app.get("/api/auth/me", response_model=UserIdentity)
def get_current_user(
    authorization: Annotated[str | None, Header()] = None,
) -> UserIdentity:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user


@app.get("/api/auth/preferences", response_model=UserPreferences | None)
def get_user_preferences(
    authorization: Annotated[str | None, Header()] = None,
) -> UserPreferences | None:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        row = connection.execute(
            """
            SELECT district, area, latitude, longitude, language, is_online
            FROM user_preferences WHERE user_id = ?
            """,
            (user.id,),
        ).fetchone()
    if row is None:
        return None
    return UserPreferences(
        district=row["district"],
        area=row["area"],
        coordinates=Coordinates(lat=row["latitude"], lng=row["longitude"]),
        language=row["language"],
        is_online=row["is_online"],
    )


@app.post("/api/auth/preferences", response_model=UserPreferences)
def save_user_preferences(
    preferences: UserPreferences,
    authorization: Annotated[str | None, Header()] = None,
) -> UserPreferences:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        connection.execute(
            """
            INSERT INTO user_preferences
                (user_id, district, area, latitude, longitude, language, is_online)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (user_id) DO UPDATE SET
                district = excluded.district,
                area = excluded.area,
                latitude = excluded.latitude,
                longitude = excluded.longitude,
                language = excluded.language,
                is_online = excluded.is_online
            """,
            (
                user.id,
                preferences.district,
                preferences.area,
                preferences.coordinates.lat,
                preferences.coordinates.lng,
                preferences.language,
                preferences.is_online,
            ),
        )
    return preferences


@app.post("/api/auth/logout", status_code=204)
def logout(authorization: Annotated[str | None, Header()] = None) -> None:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        _, _, token = authorization.partition(" ")
        connection.execute(
            "DELETE FROM sessions WHERE token_hash = ?", (token_digest(token.strip()),)
        )


@app.post("/api/media", response_model=MediaUploadResponse, status_code=201)
def upload_media(
    file: UploadFile = File(...),
    authorization: Annotated[str | None, Header()] = None,
) -> MediaUploadResponse:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")

    media_type = file.content_type
    if media_type not in MEDIA_TYPES:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG, and WebP images are allowed")

    content = file.file.read(MAX_MEDIA_SIZE + 1)
    if len(content) > MAX_MEDIA_SIZE:
        raise HTTPException(status_code=413, detail="Image must be 10 MiB or smaller")

    extension, is_valid_image = MEDIA_TYPES[media_type]
    if not is_valid_image(content):
        raise HTTPException(status_code=415, detail="Uploaded file does not match its image type")

    project_url, service_key, bucket = supabase_storage_settings()
    filename = f"{uuid4()}{extension}"
    storage_path = f"{quote(bucket, safe='')}/{filename}"
    storage_url = f"{project_url}/storage/v1/object/{storage_path}"
    headers = {
        "apikey": service_key,
        "Content-Type": media_type,
        "x-upsert": "false",
    }
    if not service_key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {service_key}"
    try:
        storage_response = httpx.post(
            storage_url,
            content=content,
            headers=headers,
            timeout=15,
        )
        storage_response.raise_for_status()
    except httpx.HTTPStatusError as error:
        raise HTTPException(
            status_code=502,
            detail=(
                "Supabase Storage rejected the upload "
                f"(HTTP {error.response.status_code})"
            ),
        ) from error
    except httpx.RequestError as error:
        raise HTTPException(
            status_code=502, detail="Could not reach Supabase Storage"
        ) from error

    public_url = f"{project_url}/storage/v1/object/public/{storage_path}"
    return MediaUploadResponse(url=public_url)


@app.get("/api/media/{filename}")
def get_media(
    filename: Annotated[str, PathParam(pattern=MEDIA_FILENAME_PATTERN.pattern)],
) -> FileResponse:
    media_path = media_directory() / filename
    if not media_path.is_file():
        raise HTTPException(status_code=404, detail="Media not found")
    media_type = {
        ".jpg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }[media_path.suffix]
    return FileResponse(media_path, media_type=media_type)


@app.get("/api/reports", response_model=list[Report])
def list_reports(
    authorization: Annotated[str | None, Header()] = None,
) -> list[Report]:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        rows = connection.execute(
            "SELECT payload FROM reports ORDER BY created_at DESC"
        ).fetchall()
        return [
            report_for_user(connection, Report.model_validate_json(row["payload"]), user)
            for row in rows
        ]


@app.get("/api/reports/{report_id}", response_model=Report)
def get_report(
    report_id: Annotated[str, PathParam(min_length=1)],
    authorization: Annotated[str | None, Header()] = None,
) -> Report:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        return report_for_user(
            connection, get_report_or_404(connection, report_id), user
        )


@app.post("/api/reports", response_model=Report, status_code=201)
def create_report(
    report_data: ReportCreate,
    authorization: Annotated[str | None, Header()] = None,
) -> Report:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")

        report = Report(
            **report_data.model_dump(),
            id=str(uuid4()),
            timestamp=datetime.now(timezone.utc),
            user_id=user.id,
            upvotes=0,
            comments=[],
            distance=0,
            has_user_upvoted=False,
        )
        connection.execute(
            "INSERT INTO reports (id, created_at, payload) VALUES (?, ?, ?)",
            (report.id, report.timestamp.isoformat(), serialize_report(report)),
        )
    return report


@app.patch("/api/reports/{report_id}/upvote", response_model=Report)
def toggle_upvote(
    report_id: Annotated[str, PathParam(min_length=1)],
    authorization: Annotated[str | None, Header()] = None,
) -> Report:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        report = get_report_or_404(connection, report_id, lock=True)
        existing_vote = connection.execute(
            "SELECT 1 FROM report_upvotes WHERE report_id = ? AND user_id = ?",
            (report_id, user.id),
        ).fetchone()
        is_upvoted = existing_vote is None
        if is_upvoted:
            connection.execute(
                "INSERT INTO report_upvotes (report_id, user_id) VALUES (?, ?)",
                (report_id, user.id),
            )
        else:
            connection.execute(
                "DELETE FROM report_upvotes WHERE report_id = ? AND user_id = ?",
                (report_id, user.id),
            )
        updated = report.model_copy(
            update={
                "has_user_upvoted": is_upvoted,
                "upvotes": max(0, report.upvotes + (1 if is_upvoted else -1)),
            }
        )
        connection.execute(
            "UPDATE reports SET payload = ? WHERE id = ?",
            (serialize_report(updated), report_id),
        )
    return updated


@app.post(
    "/api/reports/{report_id}/comments",
    response_model=Report,
    status_code=201,
)
def add_comment(
    report_id: Annotated[str, PathParam(min_length=1)],
    comment_data: CommentCreate,
    authorization: Annotated[str | None, Header()] = None,
) -> Report:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        report = get_report_or_404(connection, report_id, lock=True)
        comment = Comment(
            id=str(uuid4()),
            text=comment_data.text.strip(),
            timestamp=datetime.now(timezone.utc),
            author=user.display_name,
            user_id=user.id,
        )
        if not comment.text:
            raise HTTPException(status_code=422, detail="Comment cannot be blank")
        report = report_for_user(connection, report, user)
        updated = report.model_copy(update={"comments": [*report.comments, comment]})
        connection.execute(
            "UPDATE reports SET payload = ? WHERE id = ?",
            (serialize_report(updated), report_id),
        )
    return updated
