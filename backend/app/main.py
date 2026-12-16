import hashlib
import hmac
import json
import math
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
from uuid import UUID, uuid4

import httpx
from dotenv import load_dotenv
from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Path as PathParam,
    Query,
    Response,
    UploadFile,
)
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Connection, Engine, MappingResult, RowMapping
from sqlalchemy.engine.url import make_url
from sqlalchemy.exc import ArgumentError, IntegrityError

from backend.app.image_similarity import (
    MAX_HASH_DISTANCE,
    hash_distance,
    perceptual_hash,
    visual_similarity_score,
)
from backend.app.image_embedding import (
    IMAGE_EMBEDDING_MODEL,
    MIN_IMAGE_EMBEDDING_SIMILARITY,
    ImageEmbeddingUnavailable,
    cosine_similarity,
    compute_image_embedding,
    is_image_relevant,
)
from backend.app.photo_quality import is_blurry_image


ROOT_DIR = Path(__file__).resolve().parents[2]
load_dotenv(ROOT_DIR / ".env")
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
    role: Literal["citizen", "staff", "admin"] = "citizen"
    department: Literal["GBA", "BSWML", "BESCOM", "BWSSB", "SWD"] | None = None


class UserPreferences(ApiModel):
    district: Annotated[str, Field(min_length=1, max_length=100)]
    area: Annotated[str, Field(min_length=1, max_length=100)]
    coordinates: Coordinates
    language: Literal["english", "kannada", "hindi", "tamil", "telugu", "malayalam"]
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
    refresh_token: str | None = None
    user: UserIdentity


class AuthRefreshRequest(ApiModel):
    refresh_token: Annotated[str, Field(min_length=10, max_length=4096)]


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
    status: Literal["pending", "acknowledged", "in_progress", "resolved"]
    severity: int = Field(ge=1, le=10)
    type: str
    is_tamper_detected: bool | None = None
    priority: Literal["high", "medium", "low"] | None = None
    urgency: Literal["high", "medium", "low"] | None = None
    recommended_severity: int | None = Field(default=None, ge=1, le=10)
    recommended_urgency: Literal["high", "medium", "low"] | None = None
    triage_reason: str | None = None
    triage_overridden: bool = False

    @field_validator("image_url")
    @classmethod
    def image_url_must_be_a_media_url(cls, value: str) -> str:
        return validate_media_url(value)

    @field_validator("status", mode="before")
    @classmethod
    def normalize_legacy_status(cls, value: object) -> object:
        return "in_progress" if value == "submitted" else value


class Report(ReportCreate):
    id: str
    timestamp: datetime
    user_id: str | None = None
    upvotes: int = 0
    comments: list[Comment] = Field(default_factory=list)
    distance: float = 0
    has_user_upvoted: bool = False
    assigned_to: str | None = None
    resolved_at: datetime | None = None
    resolution_note: str | None = None
    resolution_image_url: str | None = None


class ReportStatusUpdate(ApiModel):
    status: Literal["pending", "acknowledged", "in_progress", "resolved"]
    note: Annotated[str | None, Field(max_length=2000)] = None


class ReportTriageUpdate(ApiModel):
    severity: int = Field(ge=1, le=10)
    urgency: Literal["high", "medium", "low"]


class CitizenReportUpdate(ApiModel):
    title: Annotated[str, Field(min_length=1, max_length=200)]
    description: Annotated[str, Field(min_length=1, max_length=5000)]
    type: Literal["road", "garbage", "water", "streetlight", "drainage", "other"]
    severity: int = Field(ge=1, le=10)
    ward: Annotated[str, Field(min_length=1, max_length=120)]
    street: Annotated[str, Field(min_length=1, max_length=200)]
    coordinates: Coordinates

    @field_validator("title", "description", "ward", "street")
    @classmethod
    def text_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be blank")
        return value


class ReportResolution(ApiModel):
    note: Annotated[str, Field(min_length=1, max_length=2000)]


class ReportAssignment(ApiModel):
    assigned_to: UUID | None


class ReportEvent(ApiModel):
    id: UUID
    report_id: str
    actor_id: UUID
    action: str
    old_status: str | None = None
    new_status: str | None = None
    note: str | None = None
    created_at: datetime


class AdminReportDetail(ApiModel):
    report: Report
    events: list[ReportEvent]


class AdminReportPage(ApiModel):
    items: list[Report]
    page: int
    page_size: int
    total: int


class AdminStats(ApiModel):
    open_count: int
    resolved_count: int
    average_resolution_hours: float | None
    by_area: dict[str, int]
    by_type: dict[str, int]
    sla_breaches: int


class StaffMember(ApiModel):
    id: str
    display_name: str
    email: str
    department: Literal["GBA", "BSWML", "BESCOM", "BWSSB", "SWD"]


class CommentCreate(ApiModel):
    text: Annotated[str, Field(min_length=1, max_length=2000)]


class MediaUploadResponse(ApiModel):
    url: str
    image_embedding_indexed: bool
    image_embedding_message: str | None = None


class ImageDuplicateCandidate(ApiModel):
    report_id: str
    title: str
    image_url: str
    ward: str
    status: Literal["pending", "acknowledged", "in_progress", "resolved"]
    distance_meters: int
    similarity_score: int
    match_method: Literal["ai_embedding", "perceptual_hash"]


class ImageDuplicateCheckResponse(ApiModel):
    candidates: list[ImageDuplicateCandidate]
    ai_model_available: bool
    ai_model_notice: str | None = None
    photo_warnings: list[Literal["blurry", "possibly_irrelevant"]]
    photo_relevance_available: bool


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
    url = os.environ.get("JANSETU_DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError(
            "JANSETU_DATABASE_URL is required. Set it in the repository-root "
            ".env or backend environment; for Supabase use "
            "postgresql+psycopg:// with ?sslmode=require."
        )

    # SQLite is used by the automated test suite; deployed databases must use
    # the psycopg 3 PostgreSQL driver and require TLS.
    if url.startswith("sqlite:"):
        return url
    if not url.startswith("postgresql+psycopg://"):
        raise RuntimeError(
            "JANSETU_DATABASE_URL must start with "
            "'postgresql+psycopg://' for PostgreSQL."
        )

    try:
        parsed_url = make_url(url)
    except ArgumentError:
        raise RuntimeError(
            "JANSETU_DATABASE_URL is not a valid SQLAlchemy URL."
        ) from None
    if parsed_url.query.get("sslmode") != "require":
        raise RuntimeError(
            "JANSETU_DATABASE_URL must include ?sslmode=require for Supabase."
        )
    return url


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


def distance_meters(
    first: Coordinates,
    second: Coordinates,
) -> int:
    latitude_delta = math.radians(second.lat - first.lat)
    longitude_delta = math.radians(second.lng - first.lng)
    first_latitude = math.radians(first.lat)
    second_latitude = math.radians(second.lat)
    haversine = (
        math.sin(latitude_delta / 2) ** 2
        + math.cos(first_latitude)
        * math.cos(second_latitude)
        * math.sin(longitude_delta / 2) ** 2
    )
    return round(
        2 * 6_371_000 * math.asin(math.sqrt(min(1, haversine)))
    )


def recommend_report_triage(
    report_type: str,
    title: str,
    description: str,
    submitted_severity: int,
    upvotes: int = 0,
) -> tuple[int, Literal["high", "medium", "low"], str]:
    text = f"{title} {description}".casefold()
    type_base = {
        "water": 7,
        "drainage": 7,
        "road": 6,
        "garbage": 5,
        "streetlight": 4,
    }.get(report_type.lower(), 5)

    critical_terms = (
        "accident", "fire", "electrical", "shock", "sewage", "overflow",
        "flood", "gas", "injury", "unsafe", "skid", "open manhole",
    )
    urgent_terms = (
        "danger", "dangerous", "broken", "exposed", "leak", "blocked",
        "no water", "no supply", "pitch dark", "spreading", "three days",
    )

    severity = max(submitted_severity, type_base)
    factors = [f"{report_type} issues are typically marked at severity {type_base}/10"]
    critical_hits = [term for term in critical_terms if term in text]
    urgent_hits = [term for term in urgent_terms if term in text]
    if critical_hits:
        severity += 2
        factors.append("critical wording indicates immediate safety risk")
    elif urgent_hits:
        severity += 1
        factors.append("the description indicates urgent disruption or hazard")
    if upvotes >= 100:
        severity += 2
        factors.append("more than 100 residents upvoted it")
    elif upvotes >= 30:
        severity += 1
        factors.append("strong resident upvote support")
    severity = min(10, max(1, severity))

    if severity >= 8 or critical_hits:
        urgency: Literal["high", "medium", "low"] = "high"
    elif severity >= 5 or urgent_hits or upvotes >= 30:
        urgency = "medium"
    else:
        urgency = "low"

    return severity, urgency, "Factors: " + "; ".join(factors[:3]) + "."


def initialize_database() -> None:
    with database_connection() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS reports (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                payload TEXT NOT NULL,
                user_id TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                type TEXT,
                ward TEXT,
                title TEXT,
                priority TEXT,
                upvote_count INTEGER NOT NULL DEFAULT 0,
                assigned_to TEXT,
                resolved_at TEXT,
                resolution_note TEXT,
                resolution_image_url TEXT
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS report_image_similarity (
                image_url TEXT PRIMARY KEY,
                report_id TEXT UNIQUE,
                perceptual_hash TEXT NOT NULL,
                image_embedding TEXT,
                embedding_model TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        for column_name, column_definition in {
            "image_embedding": "TEXT",
            "embedding_model": "TEXT",
        }.items():
            if not connection.has_column("report_image_similarity", column_name):
                connection.execute(
                    "ALTER TABLE report_image_similarity "
                    f"ADD COLUMN {column_name} {column_definition}"
                )
        connection.execute(
            """
            CREATE INDEX IF NOT EXISTS report_image_similarity_report_id_idx
            ON report_image_similarity (report_id)
            """
        )
        report_columns = {
            "user_id": "TEXT",
            "status": "TEXT NOT NULL DEFAULT 'pending'",
            "type": "TEXT",
            "ward": "TEXT",
            "title": "TEXT",
            "priority": "TEXT",
            "upvote_count": "INTEGER NOT NULL DEFAULT 0",
            "assigned_to": "TEXT",
            "resolved_at": "TEXT",
            "resolution_note": "TEXT",
            "resolution_image_url": "TEXT",
        }
        for column_name, column_definition in report_columns.items():
            if not connection.has_column("reports", column_name):
                connection.execute(
                    f"ALTER TABLE reports ADD COLUMN {column_name} {column_definition}"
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
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS profiles (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                display_name TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'citizen',
                department TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS comments (
                id TEXT PRIMARY KEY,
                report_id TEXT NOT NULL REFERENCES reports(id),
                user_id TEXT,
                author TEXT NOT NULL,
                text TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS upvotes (
                report_id TEXT NOT NULL REFERENCES reports(id),
                user_id TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (report_id, user_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS report_events (
                id TEXT PRIMARY KEY,
                report_id TEXT NOT NULL REFERENCES reports(id),
                actor_id TEXT NOT NULL,
                action TEXT NOT NULL,
                old_status TEXT,
                new_status TEXT,
                note TEXT,
                created_at TEXT NOT NULL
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
            recommended_severity, recommended_urgency, triage_reason = recommend_report_triage(
                report.type,
                report.title,
                report.description,
                report.severity,
                report.upvotes,
            )
            report = report.model_copy(
                update={
                    "urgency": report.priority or recommended_urgency,
                    "recommended_severity": recommended_severity,
                    "recommended_urgency": recommended_urgency,
                    "triage_reason": triage_reason,
                    "triage_overridden": False,
                }
            )
            connection.execute(
                """
                INSERT INTO reports
                    (id, created_at, payload, status, type, ward, title, priority, upvote_count)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report.id,
                    report.timestamp.isoformat(),
                    serialize_report(report),
                    report.status,
                    report.type,
                    report.ward,
                    report.title,
                    report.priority,
                    report.upvotes,
                ),
            )
            for comment in report.comments:
                connection.execute(
                    """
                    INSERT INTO comments
                        (id, report_id, user_id, author, text, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        comment.id,
                        report.id,
                        comment.user_id,
                        comment.author,
                        comment.text,
                        comment.timestamp.isoformat(),
                    ),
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


def get_editable_report_or_404(
    connection: DatabaseConnection,
    report_id: str,
    user: UserIdentity,
) -> Report:
    row = connection.execute(
        "SELECT payload, user_id FROM reports WHERE id = ?"
        + connection.for_update(),
        (report_id,),
    ).fetchone()
    if row is None or row["user_id"] is None or str(row["user_id"]) != user.id:
        raise HTTPException(status_code=404, detail="Report not found")

    report = Report.model_validate_json(row["payload"])
    created_at = report.timestamp
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    if datetime.now(timezone.utc) - created_at > timedelta(hours=24):
        raise HTTPException(
            status_code=403,
            detail="Reports can only be edited or deleted within 24 hours of submission.",
        )
    return report


def hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PASSWORD_HASH_ITERATIONS
    ).hex()


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def supabase_auth_settings() -> tuple[str, str]:
    project_url = (
        os.environ.get("JANSETU_SUPABASE_URL")
        or os.environ.get("SUPABASE_URL", "")
    ).strip().rstrip("/")
    anon_key = (
        os.environ.get("JANSETU_SUPABASE_ANON_KEY")
        or os.environ.get("SUPABASE_ANON_KEY")
        or os.environ.get("SUPABASE_PUBLISHABLE_KEY")
        or ""
    ).strip()
    parsed_url = urlsplit(project_url)
    if parsed_url.scheme != "https" or not parsed_url.netloc or not anon_key:
        raise HTTPException(
            status_code=503,
            detail=(
                "Supabase Auth is not configured. Set SUPABASE_URL and "
                "SUPABASE_ANON_KEY."
            ),
        )
    return f"{parsed_url.scheme}://{parsed_url.netloc}", anon_key


def supabase_auth_request(
    method: str,
    path: str,
    *,
    access_token: str | None = None,
    body: dict[str, object] | None = None,
    params: dict[str, str] | None = None,
) -> dict[str, object]:
    project_url, anon_key = supabase_auth_settings()
    headers = {"apikey": anon_key}
    if access_token is not None:
        headers["Authorization"] = f"Bearer {access_token}"
    try:
        result = httpx.request(
            method,
            f"{project_url}/auth/v1/{path.lstrip('/')}",
            headers=headers,
            json=body,
            params=params,
            timeout=10,
        )
    except httpx.RequestError as error:
        raise HTTPException(
            status_code=503, detail="Could not reach Supabase Auth"
        ) from error

    if result.status_code >= 400:
        try:
            error_body = result.json()
        except ValueError:
            error_body = {}
        detail = (
            error_body.get("msg")
            or error_body.get("message")
            or error_body.get("error_description")
            or "Supabase Auth request failed"
        )
        status_code = result.status_code
        if status_code == 400 and path.startswith("token"):
            status_code = 401
        raise HTTPException(status_code=status_code, detail=str(detail))
    try:
        value = result.json()
    except ValueError as error:
        raise HTTPException(
            status_code=502, detail="Supabase Auth returned an invalid response"
        ) from error
    if not isinstance(value, dict):
        raise HTTPException(
            status_code=502, detail="Supabase Auth returned an invalid response"
        )
    return value


def user_from_auth_response(
    auth_user: dict[str, object],
    *,
    access_token: str | None = None,
    refresh_token: str | None = None,
) -> AuthResponse:
    user_id = auth_user.get("id")
    email = auth_user.get("email")
    metadata = auth_user.get("user_metadata")
    display_name = (
        metadata.get("display_name")
        if isinstance(metadata, dict)
        else None
    )
    if not isinstance(user_id, str) or not isinstance(email, str):
        raise HTTPException(
            status_code=502, detail="Supabase Auth returned an invalid user"
        )
    identity = UserIdentity(
        id=user_id,
        display_name=display_name if isinstance(display_name, str) else email,
        email=email,
    )
    return AuthResponse(
        access_token=access_token or "",
        refresh_token=refresh_token,
        user=identity,
    )


def enrich_auth_response(auth_response: AuthResponse) -> AuthResponse:
    with database_connection() as connection:
        profile = connection.execute(
            "SELECT display_name, role, department FROM profiles WHERE id = ?",
            (auth_response.user.id,),
        ).fetchone()
    if profile is None:
        return auth_response
    return auth_response.model_copy(
        update={
            "user": auth_response.user.model_copy(
                update={
                    "display_name": profile["display_name"],
                    "role": profile["role"],
                    "department": profile["department"],
                }
            )
        }
    )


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


def frontend_url() -> str:
    value = os.environ.get("JANSETU_FRONTEND_URL", "").strip()
    parsed_url = urlsplit(value)
    if (
        parsed_url.scheme not in {"https", "http"}
        or parsed_url.hostname is None
        or parsed_url.path not in {"", "/"}
        or parsed_url.query
        or parsed_url.fragment
        or parsed_url.username
        or parsed_url.password
        or (
            parsed_url.scheme == "http"
            and parsed_url.hostname not in {"localhost", "127.0.0.1", "::1"}
        )
    ):
        raise HTTPException(
            status_code=503,
            detail=(
                "Set JANSETU_FRONTEND_URL to the deployed HTTPS frontend origin. "
                "HTTP is allowed only for localhost development."
            ),
        )
    try:
        parsed_url.port
    except ValueError as error:
        raise HTTPException(
            status_code=503, detail="JANSETU_FRONTEND_URL is not a valid URL"
        ) from error
    return f"{parsed_url.scheme}://{parsed_url.netloc}"


def send_verification_email(email: str, token: str) -> None:
    host, port, sender, username, password, use_starttls = smtp_settings()
    app_url = frontend_url()
    verification_link = (
        f"{app_url}/?{urlencode({'verify': token})}"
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

    auth_user = supabase_auth_request(
        "GET", "user", access_token=token.strip()
    )
    user_id = auth_user.get("id")
    email = auth_user.get("email")
    if not isinstance(user_id, str) or not isinstance(email, str):
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    row = connection.execute(
        "SELECT display_name, role, department FROM profiles WHERE id = ?",
        (user_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=403, detail="User profile is not provisioned")
    return UserIdentity(
        id=user_id,
        display_name=row["display_name"],
        email=email,
        role=row["role"],
        department=row["department"],
    )


bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(bearer_scheme)
    ],
) -> UserIdentity:
    authorization = (
        f"Bearer {credentials.credentials}" if credentials is not None else None
    )
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def require_role(*roles: str):
    def role_dependency(
        user: Annotated[UserIdentity, Depends(get_current_user)],
    ) -> UserIdentity:
        if user.role not in roles:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return user

    return role_dependency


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
            "SELECT 1 FROM upvotes WHERE report_id = ? AND user_id = ?",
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
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["*"],
)


@app.api_route("/api/health", methods=["GET", "HEAD"])
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post(
    "/api/auth/register",
    response_model=AuthResponse | VerificationNotice,
)
def register(
    auth_data: AuthRegister, response: Response
) -> AuthResponse | VerificationNotice:
    app_url = frontend_url()
    auth_result = supabase_auth_request(
        "POST",
        "signup",
        body={
            "email": auth_data.email,
            "password": auth_data.password,
            "data": {"display_name": auth_data.display_name},
        },
        params={"redirect_to": app_url},
    )
    access_token = auth_result.get("access_token")
    auth_user = auth_result.get("user")
    if not isinstance(auth_user, dict):
        auth_user = auth_result
    if not isinstance(access_token, str) or not access_token:
        response.status_code = 202
        return VerificationNotice(
            email=auth_data.email,
            message="Check your email for a link to verify your JanSetu account.",
        )
    return enrich_auth_response(
        user_from_auth_response(
            auth_user,
            access_token=access_token,
            refresh_token=(
                auth_result.get("refresh_token")
                if isinstance(auth_result.get("refresh_token"), str)
                else None
            ),
        )
    )


@app.post("/api/auth/verify-email", response_model=AuthResponse)
def verify_email(token_request: EmailTokenRequest) -> AuthResponse:
    auth_result = supabase_auth_request(
        "POST",
        "verify",
        body={"token_hash": token_request.token, "type": "signup"},
    )
    auth_user = auth_result.get("user")
    access_token = auth_result.get("access_token")
    if not isinstance(auth_user, dict) or not isinstance(access_token, str):
        raise HTTPException(status_code=502, detail="Supabase Auth returned an invalid response")
    return enrich_auth_response(
        user_from_auth_response(
            auth_user,
            access_token=access_token,
            refresh_token=(
                auth_result.get("refresh_token")
                if isinstance(auth_result.get("refresh_token"), str)
                else None
            ),
        )
    )


@app.post(
    "/api/auth/resend-verification",
    response_model=VerificationNotice,
    status_code=202,
)
def resend_verification(
    request_data: ResendVerificationRequest,
) -> VerificationNotice:
    email = request_data.email
    supabase_auth_request(
        "POST",
        "resend",
        body={"type": "signup", "email": email},
        params={"redirect_to": frontend_url()},
    )
    return VerificationNotice(
        email=email,
        message="If this address has a pending account, a verification link will be sent.",
    )


@app.post("/api/auth/login", response_model=AuthResponse)
def login(auth_data: AuthLogin) -> AuthResponse:
    auth_result = supabase_auth_request(
        "POST",
        "token",
        body={"email": auth_data.email, "password": auth_data.password},
        params={"grant_type": "password"},
    )
    auth_user = auth_result.get("user")
    access_token = auth_result.get("access_token")
    if not isinstance(auth_user, dict) or not isinstance(access_token, str):
        raise HTTPException(status_code=502, detail="Supabase Auth returned an invalid response")
    return enrich_auth_response(
        user_from_auth_response(
            auth_user,
            access_token=access_token,
            refresh_token=(
                auth_result.get("refresh_token")
                if isinstance(auth_result.get("refresh_token"), str)
                else None
            ),
        )
    )


@app.post("/api/auth/refresh", response_model=AuthResponse)
def refresh_auth_session(request_data: AuthRefreshRequest) -> AuthResponse:
    auth_result = supabase_auth_request(
        "POST",
        "token",
        body={"refresh_token": request_data.refresh_token},
        params={"grant_type": "refresh_token"},
    )
    auth_user = auth_result.get("user")
    access_token = auth_result.get("access_token")
    if not isinstance(auth_user, dict) or not isinstance(access_token, str):
        raise HTTPException(status_code=502, detail="Supabase Auth returned an invalid response")
    return enrich_auth_response(
        user_from_auth_response(
            auth_user,
            access_token=access_token,
            refresh_token=(
                auth_result.get("refresh_token")
                if isinstance(auth_result.get("refresh_token"), str)
                else None
            ),
        )
    )


@app.get("/api/auth/me", response_model=UserIdentity)
def auth_me(user: Annotated[UserIdentity, Depends(get_current_user)]) -> UserIdentity:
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
    if authorization is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    scheme, separator, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not separator or not token.strip():
        raise HTTPException(status_code=401, detail="Authentication required")
    supabase_auth_request("POST", "logout", access_token=token.strip())


def upload_image_to_supabase(content: bytes, media_type: str) -> str:
    project_url, service_key, bucket = supabase_storage_settings()
    extension = MEDIA_TYPES[media_type][0]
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
    return f"{project_url}/storage/v1/object/public/{storage_path}"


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

    try:
        image_hash = perceptual_hash(content)
    except ValueError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error
    try:
        image_embedding = compute_image_embedding(content)
        embedding_message = None
    except ImageEmbeddingUnavailable:
        image_embedding = None
        embedding_message = (
            "AI photo matching is unavailable for this upload; "
            "perceptual-hash matching remains available."
        )

    media_url = upload_image_to_supabase(content, media_type)
    with database_connection() as connection:
        connection.execute(
            """
            INSERT INTO report_image_similarity
                (
                    image_url, perceptual_hash, image_embedding,
                    embedding_model, created_at
                )
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                media_url,
                image_hash,
                json.dumps(image_embedding, separators=(",", ":"))
                if image_embedding is not None
                else None,
                IMAGE_EMBEDDING_MODEL if image_embedding is not None else None,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
    return MediaUploadResponse(
        url=media_url,
        image_embedding_indexed=image_embedding is not None,
        image_embedding_message=embedding_message,
    )


@app.post(
    "/api/reports/image-duplicates",
    response_model=ImageDuplicateCheckResponse,
)
def find_image_duplicate_candidates(
    file: UploadFile = File(...),
    issue_type: Annotated[
        Literal["road", "garbage", "water", "streetlight", "drainage", "other"],
        Form(alias="type"),
    ] = ...,
    latitude: float = Form(...),
    longitude: float = Form(...),
    authorization: Annotated[str | None, Header()] = None,
) -> ImageDuplicateCheckResponse:
    with database_connection() as connection:
        if resolve_user(connection, authorization) is None:
            raise HTTPException(status_code=401, detail="Authentication required")

    if not math.isfinite(latitude) or not -90 <= latitude <= 90:
        raise HTTPException(status_code=422, detail="Latitude must be between -90 and 90")
    if not math.isfinite(longitude) or not -180 <= longitude <= 180:
        raise HTTPException(status_code=422, detail="Longitude must be between -180 and 180")
    if file.content_type not in MEDIA_TYPES:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG, and WebP images are allowed")

    content = file.file.read(MAX_MEDIA_SIZE + 1)
    if len(content) > MAX_MEDIA_SIZE:
        raise HTTPException(status_code=413, detail="Image must be 10 MiB or smaller")
    if not MEDIA_TYPES[file.content_type][1](content):
        raise HTTPException(status_code=415, detail="Uploaded file does not match its image type")
    try:
        candidate_hash = perceptual_hash(content)
    except ValueError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error
    try:
        blurry = is_blurry_image(content)
    except ValueError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error
    try:
        candidate_embedding = compute_image_embedding(content)
        ai_model_available = True
    except ImageEmbeddingUnavailable:
        candidate_embedding = None
        ai_model_available = False
    photo_relevance_available = False
    is_relevant = None
    if candidate_embedding is not None:
        try:
            is_relevant = is_image_relevant(candidate_embedding, issue_type)
            photo_relevance_available = True
        except ImageEmbeddingUnavailable:
            pass

    candidate_location = Coordinates(lat=latitude, lng=longitude)
    matches: list[ImageDuplicateCandidate] = []
    with database_connection() as connection:
        rows = connection.execute(
            """
            SELECT
                reports.payload,
                report_image_similarity.perceptual_hash,
                report_image_similarity.image_embedding,
                report_image_similarity.embedding_model
            FROM reports
            JOIN report_image_similarity
                ON report_image_similarity.report_id = reports.id
            WHERE reports.type = ?
                AND reports.status != 'resolved'
            """,
            (issue_type,),
        ).fetchall()

    for row in rows:
        report = Report.model_validate_json(row["payload"])
        distance = distance_meters(candidate_location, report.coordinates)
        if distance > 300:
            continue
        hash_difference = hash_distance(candidate_hash, row["perceptual_hash"])
        similarity_score = None
        match_method = None
        if (
            candidate_embedding is not None
            and row["image_embedding"] is not None
            and row["embedding_model"] == IMAGE_EMBEDDING_MODEL
        ):
            stored_embedding = json.loads(row["image_embedding"])
            embedding_similarity = cosine_similarity(
                candidate_embedding,
                stored_embedding,
            )
            if embedding_similarity >= MIN_IMAGE_EMBEDDING_SIMILARITY:
                similarity_score = round(embedding_similarity * 100)
                match_method = "ai_embedding"
        if similarity_score is None and hash_difference <= MAX_HASH_DISTANCE:
            similarity_score = visual_similarity_score(hash_difference)
            match_method = "perceptual_hash"
        if similarity_score is None:
            continue
        matches.append(
            ImageDuplicateCandidate(
                report_id=report.id,
                title=report.title,
                image_url=report.image_url,
                ward=report.ward,
                status=report.status,
                distance_meters=distance,
                similarity_score=similarity_score,
                match_method=match_method,
            )
        )

    return ImageDuplicateCheckResponse(
        candidates=sorted(
            matches,
            key=lambda match: (-match.similarity_score, match.distance_meters),
        )[:3],
        ai_model_available=ai_model_available,
        photo_warnings=[
            warning
            for warning, should_warn in (
                ("blurry", blurry),
                ("possibly_irrelevant", is_relevant is False),
            )
            if should_warn
        ],
        photo_relevance_available=photo_relevance_available,
        ai_model_notice=(
            None
            if ai_model_available
            else (
                "AI photo matching is unavailable; showing only "
                "perceptual-hash matches."
            )
        ),
    )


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

        recommended_severity, recommended_urgency, triage_reason = recommend_report_triage(
            report_data.type,
            report_data.title,
            report_data.description,
            report_data.severity,
        )
        report = Report(
            **report_data.model_dump(
                exclude={
                    "status",
                    "severity",
                    "priority",
                    "urgency",
                    "recommended_severity",
                    "recommended_urgency",
                    "triage_reason",
                    "triage_overridden",
                }
            ),
            status="pending",
            severity=report_data.severity,
            priority=recommended_urgency,
            urgency=recommended_urgency,
            recommended_severity=recommended_severity,
            recommended_urgency=recommended_urgency,
            triage_reason=triage_reason,
            triage_overridden=False,
            id=str(uuid4()),
            timestamp=datetime.now(timezone.utc),
            user_id=user.id,
            upvotes=0,
            comments=[],
            distance=0,
            has_user_upvoted=False,
        )
        connection.execute(
            """
            INSERT INTO reports
                (id, created_at, payload, user_id, status, type, ward, title, priority, upvote_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                report.id,
                report.timestamp.isoformat(),
                serialize_report(report),
                user.id,
                report.status,
                report.type,
                report.ward,
                report.title,
                report.priority,
                report.upvotes,
            ),
        )
        connection.execute(
            """
            UPDATE report_image_similarity
            SET report_id = ?
            WHERE image_url = ? AND report_id IS NULL
            """,
            (report.id, report.image_url),
        )
    return report


@app.patch("/api/reports/{report_id}", response_model=Report)
def update_owned_report(
    report_id: Annotated[str, PathParam(min_length=1)],
    update: CitizenReportUpdate,
    authorization: Annotated[str | None, Header()] = None,
) -> Report:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")

        report = get_editable_report_or_404(connection, report_id, user)
        recommended_severity, recommended_urgency, triage_reason = recommend_report_triage(
            update.type,
            update.title,
            update.description,
            update.severity,
            report.upvotes,
        )
        effective_severity = report.severity if report.triage_overridden else update.severity
        effective_urgency = report.priority if report.triage_overridden else recommended_urgency
        updated_fields = update.model_dump()
        updated_fields["coordinates"] = update.coordinates
        updated_fields["severity"] = effective_severity
        updated_fields["priority"] = effective_urgency
        updated_fields["urgency"] = effective_urgency
        updated_fields["recommended_severity"] = recommended_severity
        updated_fields["recommended_urgency"] = recommended_urgency
        updated_fields["triage_reason"] = triage_reason
        updated = report.model_copy(
            update=updated_fields
        )
        values: dict[str, object] = {
            "title": updated.title,
            "description": updated.description,
            "type": updated.type,
            "ward": updated.ward,
            "street": updated.street,
            "latitude": updated.coordinates.lat,
            "longitude": updated.coordinates.lng,
            "severity": updated.severity,
            "priority": updated.priority,
            "payload": serialize_report(updated),
        }
        assignments = ["payload = ?"]
        parameters: list[object] = [values.pop("payload")]
        for column, value in values.items():
            if connection.has_column("reports", column):
                assignments.append(f"{column} = ?")
                parameters.append(value)
        parameters.extend((report_id, user.id))
        connection.execute(
            f"UPDATE reports SET {', '.join(assignments)} "
            "WHERE id = ? AND user_id = ?",
            tuple(parameters),
        )
        return report_for_user(connection, updated, user)


@app.delete("/api/reports/{report_id}", status_code=204)
def delete_owned_report(
    report_id: Annotated[str, PathParam(min_length=1)],
    authorization: Annotated[str | None, Header()] = None,
) -> None:
    with database_connection() as connection:
        user = resolve_user(connection, authorization)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")

        get_editable_report_or_404(connection, report_id, user)
        for table in ("comments", "upvotes", "report_upvotes", "report_events"):
            connection.execute(
                f"DELETE FROM {table} WHERE report_id = ?", (report_id,)
            )
        connection.execute(
            "DELETE FROM report_image_similarity WHERE report_id = ?",
            (report_id,),
        )
        connection.execute(
            "DELETE FROM reports WHERE id = ? AND user_id = ?",
            (report_id, user.id),
        )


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
            "SELECT 1 FROM upvotes WHERE report_id = ? AND user_id = ?",
            (report_id, user.id),
        ).fetchone()
        is_upvoted = existing_vote is None
        if is_upvoted:
            connection.execute(
                "INSERT INTO upvotes (report_id, user_id, created_at) VALUES (?, ?, ?)",
                (report_id, user.id, datetime.now(timezone.utc).isoformat()),
            )
        else:
            connection.execute(
                "DELETE FROM upvotes WHERE report_id = ? AND user_id = ?",
                (report_id, user.id),
            )
        updated = report.model_copy(
            update={
                "has_user_upvoted": is_upvoted,
                "upvotes": max(0, report.upvotes + (1 if is_upvoted else -1)),
            }
        )
        connection.execute(
            "UPDATE reports SET payload = ?, upvote_count = ? WHERE id = ?",
            (serialize_report(updated), updated.upvotes, report_id),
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
            """
            INSERT INTO comments (id, report_id, user_id, author, text, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                comment.id,
                report.id,
                user.id,
                comment.author,
                comment.text,
                comment.timestamp.isoformat(),
            ),
        )
        connection.execute(
            "UPDATE reports SET payload = ? WHERE id = ?",
            (serialize_report(updated), report_id),
        )
    return updated


def report_department(issue_type: str) -> str:
    return {
        "garbage": "BSWML",
        "streetlight": "BESCOM",
        "water": "BWSSB",
        "drainage": "SWD",
    }.get(issue_type.lower(), "GBA")


def require_report_department(report: Report, user: UserIdentity) -> None:
    if user.role == "staff" and report_department(report.type) != user.department:
        raise HTTPException(status_code=404, detail="Report not found")


def save_admin_report(connection: DatabaseConnection, report: Report) -> None:
    connection.execute(
        """
        UPDATE reports
        SET payload = ?, status = ?, type = ?, ward = ?, title = ?, priority = ?,
            upvote_count = ?, assigned_to = ?, resolved_at = ?, resolution_note = ?,
            resolution_image_url = ?
        WHERE id = ?
        """,
        (
            serialize_report(report),
            report.status,
            report.type,
            report.ward,
            report.title,
            report.priority,
            report.upvotes,
            report.assigned_to,
            report.resolved_at.isoformat() if report.resolved_at else None,
            report.resolution_note,
            report.resolution_image_url,
            report.id,
        ),
    )


def add_report_event(
    connection: DatabaseConnection,
    *,
    report: Report,
    actor: UserIdentity,
    action: str,
    old_status: str | None,
    new_status: str | None,
    note: str | None,
) -> None:
    connection.execute(
        """
        INSERT INTO report_events
            (id, report_id, actor_id, action, old_status, new_status, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            str(uuid4()),
            report.id,
            actor.id,
            action,
            old_status,
            new_status,
            note,
            datetime.now(timezone.utc).isoformat(),
        ),
    )


@app.get("/api/admin/reports", response_model=AdminReportPage)
def list_admin_reports(
    user: Annotated[UserIdentity, Depends(require_role("staff", "admin"))],
    status: Literal["pending", "acknowledged", "in_progress", "resolved"] | None = None,
    issue_type: Annotated[str | None, Query(alias="type")] = None,
    area: str | None = None,
    priority: Literal["high", "medium", "low"] | None = None,
    search: str | None = None,
    sort: Literal["newest", "upvotes"] = "newest",
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
) -> AdminReportPage:
    with database_connection() as connection:
        rows = connection.execute(
            "SELECT payload FROM reports"
        ).fetchall()
        reports = [
            Report.model_validate_json(row["payload"])
            for row in rows
        ]

    reports = [
        report for report in reports
        if user.role == "admin"
        or report_department(report.type) == user.department
    ]
    if status is not None:
        reports = [report for report in reports if report.status == status]
    if issue_type:
        reports = [
            report for report in reports
            if report.type.casefold() == issue_type.casefold()
        ]
    if area:
        area_query = area.casefold()
        reports = [
            report for report in reports
            if area_query in " ".join(
                (report.ward, report.street, report.district)
            ).casefold()
        ]
    if priority:
        reports = [
            report for report in reports
            if report.priority == priority
        ]
    if search:
        search_query = search.casefold()
        reports = [
            report for report in reports
            if search_query in " ".join(
                (report.title, report.description, report.ward, report.street, report.district)
            ).casefold()
        ]

    reports.sort(
        key=(
            (lambda report: (report.upvotes, report.timestamp))
            if sort == "upvotes"
            else (lambda report: report.timestamp)
        ),
        reverse=True,
    )
    total = len(reports)
    start = (page - 1) * page_size
    return AdminReportPage(
        items=reports[start : start + page_size],
        page=page,
        page_size=page_size,
        total=total,
    )


@app.get("/api/admin/reports/{report_id}", response_model=AdminReportDetail)
def get_admin_report(
    report_id: Annotated[str, PathParam(min_length=1)],
    user: Annotated[UserIdentity, Depends(require_role("staff", "admin"))],
) -> AdminReportDetail:
    with database_connection() as connection:
        report = get_report_or_404(connection, report_id)
        require_report_department(report, user)
        event_rows = connection.execute(
            """
            SELECT id, report_id, actor_id, action, old_status, new_status, note, created_at
            FROM report_events WHERE report_id = ? ORDER BY created_at ASC
            """,
            (report_id,),
        ).fetchall()
    return AdminReportDetail(
        report=report,
        events=[ReportEvent.model_validate(dict(row)) for row in event_rows],
    )


@app.patch("/api/admin/reports/{report_id}/status", response_model=Report)
def update_admin_report_status(
    report_id: Annotated[str, PathParam(min_length=1)],
    update: ReportStatusUpdate,
    user: Annotated[UserIdentity, Depends(require_role("staff", "admin"))],
) -> Report:
    with database_connection() as connection:
        report = get_report_or_404(connection, report_id, lock=True)
        require_report_department(report, user)
        now = datetime.now(timezone.utc)
        updated = report.model_copy(
            update={
                "status": update.status,
                "resolved_at": now if update.status == "resolved" else None,
                "resolution_note": update.note or report.resolution_note,
            }
        )
        save_admin_report(connection, updated)
        add_report_event(
            connection,
            report=updated,
            actor=user,
            action="status_changed",
            old_status=report.status,
            new_status=updated.status,
            note=update.note,
        )
    return updated


@app.patch("/api/admin/reports/{report_id}/triage", response_model=Report)
def update_admin_report_triage(
    report_id: Annotated[str, PathParam(min_length=1)],
    update: ReportTriageUpdate,
    user: Annotated[UserIdentity, Depends(require_role("staff", "admin"))],
) -> Report:
    with database_connection() as connection:
        report = get_report_or_404(connection, report_id, lock=True)
        require_report_department(report, user)
        updated = report.model_copy(
            update={
                "severity": update.severity,
                "priority": update.urgency,
                "urgency": update.urgency,
                "triage_overridden": True,
            }
        )
        save_admin_report(connection, updated)
        add_report_event(
            connection,
            report=updated,
            actor=user,
            action="triage_updated",
            old_status=report.status,
            new_status=updated.status,
            note=f"Severity set to {update.severity}/10 and urgency set to {update.urgency}.",
        )
    return updated


@app.post("/api/admin/reports/{report_id}/resolution", response_model=Report)
def resolve_admin_report(
    report_id: Annotated[str, PathParam(min_length=1)],
    file: UploadFile = File(...),
    note: str = Form(..., min_length=1, max_length=2000),
    user: UserIdentity = Depends(require_role("staff", "admin")),
) -> Report:
    if file.content_type not in MEDIA_TYPES:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG, and WebP images are allowed")
    content = file.file.read(MAX_MEDIA_SIZE + 1)
    if len(content) > MAX_MEDIA_SIZE:
        raise HTTPException(status_code=413, detail="Image must be 10 MiB or smaller")
    if not MEDIA_TYPES[file.content_type][1](content):
        raise HTTPException(status_code=415, detail="Uploaded file does not match its image type")

    with database_connection() as connection:
        report = get_report_or_404(connection, report_id)
        require_report_department(report, user)

    image_url = upload_image_to_supabase(content, file.content_type)
    with database_connection() as connection:
        report = get_report_or_404(connection, report_id, lock=True)
        require_report_department(report, user)
        now = datetime.now(timezone.utc)
        updated = report.model_copy(
            update={
                "status": "resolved",
                "resolved_at": now,
                "resolution_note": note.strip(),
                "resolution_image_url": image_url,
            }
        )
        save_admin_report(connection, updated)
        add_report_event(
            connection,
            report=updated,
            actor=user,
            action="resolved",
            old_status=report.status,
            new_status="resolved",
            note=note.strip(),
        )
    return updated


@app.patch("/api/admin/reports/{report_id}/assign", response_model=Report)
def assign_admin_report(
    report_id: Annotated[str, PathParam(min_length=1)],
    assignment: ReportAssignment,
    user: Annotated[UserIdentity, Depends(require_role("admin"))],
) -> Report:
    with database_connection() as connection:
        report = get_report_or_404(connection, report_id, lock=True)
        assigned_to = str(assignment.assigned_to) if assignment.assigned_to else None
        if assigned_to is not None:
            staff = connection.execute(
                "SELECT role, department FROM profiles WHERE id = ?",
                (assigned_to,),
            ).fetchone()
            if staff is None or staff["role"] != "staff":
                raise HTTPException(status_code=404, detail="Staff member not found")
            if staff["department"] != report_department(report.type):
                raise HTTPException(
                    status_code=422,
                    detail="Staff member must belong to the report's department",
                )
        updated = report.model_copy(update={"assigned_to": assigned_to})
        save_admin_report(connection, updated)
        add_report_event(
            connection,
            report=updated,
            actor=user,
            action="assigned",
            old_status=report.status,
            new_status=report.status,
            note=f"Assigned to {assigned_to}" if assigned_to else "Unassigned",
        )
    return updated


@app.get("/api/admin/staff", response_model=list[StaffMember])
def list_staff(
    user: Annotated[UserIdentity, Depends(require_role("admin"))],
) -> list[StaffMember]:
    with database_connection() as connection:
        rows = connection.execute(
            """
            SELECT id, display_name, email, department
            FROM profiles WHERE role = 'staff' ORDER BY display_name
            """
        ).fetchall()
    return [StaffMember.model_validate(dict(row)) for row in rows]


@app.get("/api/admin/stats", response_model=AdminStats)
def get_admin_stats(
    user: Annotated[UserIdentity, Depends(require_role("staff", "admin"))],
) -> AdminStats:
    with database_connection() as connection:
        rows = connection.execute(
            "SELECT payload FROM reports"
        ).fetchall()
    reports = [Report.model_validate_json(row["payload"]) for row in rows]
    if user.role == "staff":
        reports = [
            report for report in reports
            if report_department(report.type) == user.department
        ]

    now = datetime.now(timezone.utc)
    resolved_hours = [
        (report.resolved_at - report.timestamp).total_seconds() / 3600
        for report in reports
        if report.status == "resolved" and report.resolved_at is not None
    ]
    areas: dict[str, int] = {}
    types: dict[str, int] = {}
    for report in reports:
        areas[report.ward] = areas.get(report.ward, 0) + 1
        types[report.type] = types.get(report.type, 0) + 1
    sla_breaches = sum(
        1 for report in reports
        if report.status != "resolved"
        and (now - report.timestamp).total_seconds() > 5 * 24 * 60 * 60
    )
    return AdminStats(
        open_count=sum(report.status != "resolved" for report in reports),
        resolved_count=sum(report.status == "resolved" for report in reports),
        average_resolution_hours=(
            sum(resolved_hours) / len(resolved_hours) if resolved_hours else None
        ),
        by_area=areas,
        by_type=types,
        sla_breaches=sla_breaches,
    )
