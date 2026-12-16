from datetime import datetime, timedelta, timezone
from io import BytesIO
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFilter
import pytest

from backend.app import image_embedding, main
from backend.app.main import app
from backend.app.photo_quality import is_blurry_image


def create_test_png() -> bytes:
    image = Image.new("RGB", (128, 96), (238, 238, 238))
    draw = ImageDraw.Draw(image)
    draw.rectangle((8, 8, 48, 48), fill=(20, 40, 200))
    draw.ellipse((72, 18, 118, 64), fill=(210, 45, 25))
    draw.line((8, 82, 118, 70), fill=(10, 10, 10), width=5)
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def test_blurry_photo_check_distinguishes_sharp_and_blurred_images():
    sharp_image = create_test_png()
    with Image.open(BytesIO(sharp_image)) as image:
        blurred_output = BytesIO()
        image.filter(ImageFilter.GaussianBlur(radius=8)).save(
            blurred_output,
            format="PNG",
        )

    assert is_blurry_image(sharp_image) is False
    assert is_blurry_image(blurred_output.getvalue()) is True


def test_image_relevance_flags_category_mismatch_and_unrelated_photos(monkeypatch):
    monkeypatch.setattr(
        image_embedding,
        "_photo_prompt_embeddings",
        {
            "road": [1.0, 0.0, 0.0],
            "garbage": [0.0, 1.0, 0.0],
            "water": [0.0, 1.0, 0.0],
            "streetlight": [0.0, 1.0, 0.0],
            "drainage": [0.0, 1.0, 0.0],
            "unrelated": [0.0, 0.0, 1.0],
        },
    )

    assert image_embedding.is_image_relevant([1.0, 0.0, 0.0], "road") is True
    assert image_embedding.is_image_relevant([0.0, 1.0, 0.0], "road") is False
    assert image_embedding.is_image_relevant([0.0, 0.0, 1.0], "other") is False


def test_database_url_requires_explicit_configuration(monkeypatch):
    monkeypatch.delenv("JANSETU_DATABASE_URL", raising=False)

    with pytest.raises(RuntimeError, match="JANSETU_DATABASE_URL is required"):
        main.database_url()


def test_database_url_requires_psycopg_and_ssl_for_postgres(monkeypatch):
    monkeypatch.setenv(
        "JANSETU_DATABASE_URL",
        "postgresql+psycopg://user:password@db.example.test/postgres",
    )

    with pytest.raises(RuntimeError, match="sslmode=require"):
        main.database_url()


def test_database_url_rejects_non_psycopg_scheme(monkeypatch):
    monkeypatch.setenv(
        "JANSETU_DATABASE_URL",
        "postgresql://user:password@db.example.test/postgres?sslmode=require",
    )

    with pytest.raises(RuntimeError, match="postgresql\\+psycopg://"):
        main.database_url()


def test_database_url_accepts_ssl_supabase_url(monkeypatch):
    url = (
        "postgresql+psycopg://user:password@db.example.test/postgres"
        "?sslmode=require"
    )
    monkeypatch.setenv("JANSETU_DATABASE_URL", url)

    assert main.database_url() == url


def test_frontend_url_requires_explicit_https_origin(monkeypatch):
    monkeypatch.delenv("JANSETU_FRONTEND_URL", raising=False)

    with pytest.raises(main.HTTPException, match="JANSETU_FRONTEND_URL"):
        main.frontend_url()


def test_frontend_url_accepts_local_development_origin(monkeypatch):
    monkeypatch.setenv("JANSETU_FRONTEND_URL", "http://localhost:3000/")

    assert main.frontend_url() == "http://localhost:3000"


def test_frontend_url_rejects_insecure_public_origin(monkeypatch):
    monkeypatch.setenv("JANSETU_FRONTEND_URL", "http://fixooru.example.test")

    with pytest.raises(main.HTTPException, match="HTTPS frontend origin"):
        main.frontend_url()


def test_report_event_accepts_postgres_uuid_values():
    event_id = uuid4()
    actor_id = uuid4()

    event = main.ReportEvent.model_validate(
        {
            "id": event_id,
            "report_id": "report-1",
            "actor_id": actor_id,
            "action": "status_changed",
            "created_at": datetime.now(timezone.utc),
        }
    )

    assert event.id == event_id
    assert event.actor_id == actor_id


def create_account(
    client, sent_emails, email="citizen@example.com", display_name="City Citizen"
):
    response = client.post(
        "/api/auth/register",
        json={
            "displayName": display_name,
            "email": email,
            "password": "secure password 123",
        },
    )
    assert response.status_code == 202
    verify_response = client.post(
        "/api/auth/verify-email", json={"token": "test-token-hash-for-verification"}
    )
    assert verify_response.status_code == 200
    result = verify_response.json()
    return {"Authorization": f"Bearer {result['accessToken']}"}, result["user"]


def create_user_report(client, headers):
    response = client.post(
        "/api/reports",
        headers=headers,
        json={
            "title": "New pothole",
            "description": "A pothole near the bus stop",
            "imageUrl": "/images/road-1.svg",
            "district": "Bengaluru",
            "ward": "Indiranagar",
            "street": "100 Feet Road",
            "coordinates": {"lat": 12.9784, "lng": 77.6408},
            "aiTag": "Road Issue",
            "aiConfidence": 90,
            "status": "pending",
            "severity": 5,
            "type": "road",
        },
    )
    assert response.status_code == 201
    return response.json()


def test_signup_and_resend_redirect_to_configured_frontend(client, supabase_auth):
    registration = client.post(
        "/api/auth/register",
        json={
            "displayName": "City Citizen",
            "email": "citizen@example.com",
            "password": "secure password 123",
        },
    )
    assert registration.status_code == 202
    assert supabase_auth[-1]["path"] == "signup"
    assert supabase_auth[-1]["params"] == {
        "redirect_to": "https://fixooru.example.test"
    }

    resent = client.post(
        "/api/auth/resend-verification",
        json={"email": "citizen@example.com"},
    )
    assert resent.status_code == 202
    assert supabase_auth[-1]["path"] == "resend"
    assert supabase_auth[-1]["params"] == {
        "redirect_to": "https://fixooru.example.test"
    }


@pytest.fixture
def sent_emails(monkeypatch):
    emails = []
    monkeypatch.setattr(
        main,
        "send_verification_email",
        lambda email, token: emails.append((email, token)),
    )
    return emails


@pytest.fixture
def supabase_auth(monkeypatch):
    users = {}
    tokens = {}
    refresh_tokens = {}
    requests = []

    def fake_auth_request(method, path, *, access_token=None, body=None, params=None):
        body = body or {}
        requests.append(
            {
                "method": method,
                "path": path,
                "body": body.copy(),
                "params": (params or {}).copy(),
            }
        )
        if path == "signup":
            email = body["email"].lower()
            if email in users:
                raise main.HTTPException(status_code=409, detail="User already registered")
            identity = {
                "id": str(uuid4()),
                "email": email,
                "user_metadata": body.get("data", {}),
            }
            users[email] = {"identity": identity, "password": body["password"], "verified": False}
            return {"user": identity}
        if path == "verify":
            pending = next((entry for entry in users.values() if not entry["verified"]), None)
            if pending is None:
                raise main.HTTPException(status_code=400, detail="Invalid verification token")
            pending["verified"] = True
            token = f"access-{uuid4()}"
            tokens[token] = pending["identity"]
            refresh_token = f"refresh-{uuid4()}"
            refresh_tokens[refresh_token] = pending["identity"]
            identity = pending["identity"]
            with main.database_connection() as connection:
                connection.execute(
                    """
                    INSERT INTO users
                        (id, email, display_name, password_salt, password_hash, created_at, email_verified)
                    VALUES (?, ?, ?, ?, ?, ?, TRUE)
                    """,
                    (
                        identity["id"],
                        identity["email"],
                        identity["user_metadata"]["display_name"],
                        "00",
                        "00",
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
                connection.execute(
                    """
                    INSERT INTO profiles (id, email, display_name, role, department, created_at)
                    VALUES (?, ?, ?, 'citizen', NULL, ?)
                    """,
                    (
                        identity["id"],
                        identity["email"],
                        identity["user_metadata"]["display_name"],
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
            return {"user": identity, "access_token": token, "refresh_token": refresh_token}
        if path == "token":
            if "refresh_token" in body:
                identity = refresh_tokens.get(body["refresh_token"])
                if identity is None:
                    raise main.HTTPException(status_code=401, detail="Invalid refresh token")
                token = f"access-{uuid4()}"
                refresh_token = f"refresh-{uuid4()}"
                tokens[token] = identity
                refresh_tokens[refresh_token] = identity
                return {"user": identity, "access_token": token, "refresh_token": refresh_token}
            account = users.get(str(body.get("email", "")).lower())
            if account is None or account["password"] != body.get("password"):
                raise main.HTTPException(status_code=401, detail="Invalid email or password")
            if not account["verified"]:
                raise main.HTTPException(status_code=403, detail="Email not confirmed")
            token = f"access-{uuid4()}"
            tokens[token] = account["identity"]
            refresh_token = f"refresh-{uuid4()}"
            refresh_tokens[refresh_token] = account["identity"]
            return {
                "user": account["identity"],
                "access_token": token,
                "refresh_token": refresh_token,
            }
        if path == "user":
            identity = tokens.get(access_token)
            if identity is None:
                raise main.HTTPException(status_code=401, detail="Invalid token")
            return identity
        if path == "logout":
            tokens.pop(access_token, None)
            return {}
        if path == "resend":
            return {}
        raise AssertionError(f"Unexpected Supabase Auth request: {method} {path}")

    monkeypatch.setattr(main, "supabase_auth_request", fake_auth_request)
    return requests


@pytest.fixture
def client(tmp_path, monkeypatch, sent_emails, supabase_auth):
    monkeypatch.setenv(
        "JANSETU_DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}"
    )
    monkeypatch.setenv("JANSETU_MEDIA_DIR", str(tmp_path / "media"))
    monkeypatch.setenv("JANSETU_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("JANSETU_SMTP_FROM", "no-reply@example.test")
    monkeypatch.setenv("JANSETU_EMAIL_VERIFICATION_ENABLED", "true")
    monkeypatch.setenv("SUPABASE_URL", "https://project.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "test-anon-key")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_test_storage_key")
    monkeypatch.setenv("JANSETU_SUPABASE_STORAGE_BUCKET", "report-media")
    monkeypatch.setenv("JANSETU_FRONTEND_URL", "https://fixooru.example.test")
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def auth_headers(client, sent_emails):
    headers, _ = create_account(client, sent_emails)
    return headers


def test_media_upload_returns_public_supabase_url(client, auth_headers, monkeypatch):
    image = create_test_png()
    storage_requests = []
    monkeypatch.setattr(main, "compute_image_embedding", lambda content: [1.0, 0.0])

    class FakeStorageResponse:
        def raise_for_status(self):
            return None

    def fake_storage_upload(url, *, content, headers, timeout):
        storage_requests.append((url, content, headers, timeout))
        return FakeStorageResponse()

    monkeypatch.setattr(main.httpx, "post", fake_storage_upload)
    response = client.post(
        "/api/media",
        files={"file": ("photo.png", image, "image/png")},
        headers=auth_headers,
    )

    assert response.status_code == 201
    media_url = response.json()["url"]
    assert response.json()["imageEmbeddingIndexed"] is True
    assert media_url.startswith(
        "https://project.supabase.co/storage/v1/object/public/report-media/"
    )
    assert len(storage_requests) == 1
    upload_url, uploaded_content, headers, timeout = storage_requests[0]
    assert upload_url.startswith(
        "https://project.supabase.co/storage/v1/object/report-media/"
    )
    assert uploaded_content == image
    assert headers["apikey"] == "sb_secret_test_storage_key"
    assert "Authorization" not in headers
    assert headers["Content-Type"] == "image/png"
    assert headers["x-upsert"] == "false"
    assert timeout == 15


def test_image_duplicate_candidates_match_nearby_open_reports(
    client, auth_headers, monkeypatch
):
    class FakeStorageResponse:
        def raise_for_status(self):
            return None

    monkeypatch.setattr(
        main.httpx,
        "post",
        lambda *args, **kwargs: FakeStorageResponse(),
    )
    monkeypatch.setattr(main, "compute_image_embedding", lambda content: [1.0, 0.0])
    monkeypatch.setattr(main, "is_image_relevant", lambda embedding, issue_type: True)
    monkeypatch.setattr(main, "is_blurry_image", lambda content: False)
    image = create_test_png()
    upload_response = client.post(
        "/api/media",
        files={"file": ("photo.png", image, "image/png")},
        headers=auth_headers,
    )
    assert upload_response.status_code == 201
    image_url = upload_response.json()["url"]
    assert upload_response.json()["imageEmbeddingIndexed"] is True

    report_response = client.post(
        "/api/reports",
        headers=auth_headers,
        json={
            "title": "Road issue near bus stop",
            "description": "Broken road beside the bus stop",
            "imageUrl": image_url,
            "district": "Bengaluru",
            "ward": "Indiranagar",
            "street": "100 Feet Road",
            "coordinates": {"lat": 12.9784, "lng": 77.6408},
            "aiTag": "Road Issue",
            "aiConfidence": 0,
            "status": "pending",
            "severity": 5,
            "type": "road",
        },
    )
    assert report_response.status_code == 201
    report_id = report_response.json()["id"]

    response = client.post(
        "/api/reports/image-duplicates",
        data={"type": "road", "latitude": "12.9784", "longitude": "77.6408"},
        files={"file": ("new-photo.png", image, "image/png")},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "candidates": [
            {
                "reportId": report_id,
                "title": "Road issue near bus stop",
                "imageUrl": image_url,
                "ward": "Indiranagar",
                "status": "pending",
                "distanceMeters": 0,
                "similarityScore": 100,
                "matchMethod": "ai_embedding",
            }
        ],
        "aiModelAvailable": True,
        "aiModelNotice": None,
        "photoWarnings": [],
        "photoRelevanceAvailable": True,
    }

    monkeypatch.setattr(main, "is_image_relevant", lambda embedding, issue_type: False)
    monkeypatch.setattr(main, "is_blurry_image", lambda content: True)
    photo_warning_response = client.post(
        "/api/reports/image-duplicates",
        data={"type": "road", "latitude": "12.9784", "longitude": "77.6408"},
        files={"file": ("unrelated.png", image, "image/png")},
        headers=auth_headers,
    )
    assert photo_warning_response.status_code == 200
    assert photo_warning_response.json()["photoWarnings"] == [
        "blurry",
        "possibly_irrelevant",
    ]

    other_type_response = client.post(
        "/api/reports/image-duplicates",
        data={"type": "water", "latitude": "12.9784", "longitude": "77.6408"},
        files={"file": ("new-photo.png", image, "image/png")},
        headers=auth_headers,
    )
    assert other_type_response.status_code == 200
    assert other_type_response.json()["candidates"] == []

    distant_response = client.post(
        "/api/reports/image-duplicates",
        data={"type": "road", "latitude": "13.00", "longitude": "77.64"},
        files={"file": ("new-photo.png", image, "image/png")},
        headers=auth_headers,
    )
    assert distant_response.status_code == 200
    assert distant_response.json()["candidates"] == []

    def unavailable_embedding(_):
        raise main.ImageEmbeddingUnavailable("Model is unavailable")

    monkeypatch.setattr(main, "compute_image_embedding", unavailable_embedding)
    fallback_response = client.post(
        "/api/reports/image-duplicates",
        data={"type": "road", "latitude": "12.9784", "longitude": "77.6408"},
        files={"file": ("new-photo.png", image, "image/png")},
        headers=auth_headers,
    )
    assert fallback_response.status_code == 200
    assert fallback_response.json()["aiModelAvailable"] is False
    assert fallback_response.json()["photoRelevanceAvailable"] is False
    assert fallback_response.json()["candidates"][0]["matchMethod"] == "perceptual_hash"
    assert "perceptual-hash matches" in fallback_response.json()["aiModelNotice"]

    fallback_upload = client.post(
        "/api/media",
        files={"file": ("photo.png", image, "image/png")},
        headers=auth_headers,
    )
    assert fallback_upload.status_code == 201
    assert fallback_upload.json()["imageEmbeddingIndexed"] is False
    assert "perceptual-hash matching remains available" in fallback_upload.json()[
        "imageEmbeddingMessage"
    ]


def test_media_upload_requires_supabase_storage_configuration(
    client, auth_headers, monkeypatch
):
    monkeypatch.delenv("SUPABASE_SECRET_KEY")
    monkeypatch.setattr(main, "compute_image_embedding", lambda content: [1.0, 0.0])

    response = client.post(
        "/api/media",
        files={"file": ("photo.png", create_test_png(), "image/png")},
        headers=auth_headers,
    )

    assert response.status_code == 503
    assert "Supabase Storage is not configured" in response.json()["detail"]


@pytest.mark.parametrize(
    ("filename", "content", "content_type", "expected_status"),
    [
        ("photo.gif", b"GIF89a", "image/gif", 415),
        ("photo.png", b"not a PNG", "image/png", 415),
        ("photo.png", b"\x89PNG\r\n\x1a\nnot-an-image", "image/png", 415),
        ("photo.png", b"\x89PNG\r\n\x1a\n" + b"x" * (10 * 1024 * 1024), "image/png", 413),
    ],
)
def test_media_upload_rejects_unsupported_or_invalid_files(
    client, auth_headers, filename, content, content_type, expected_status
):
    response = client.post(
        "/api/media",
        files={"file": (filename, content, content_type)},
        headers=auth_headers,
    )

    assert response.status_code == expected_status


def test_media_upload_requires_authentication(client):
    response = client.post(
        "/api/media",
        files={"file": ("photo.png", b"\x89PNG\r\n\x1a\nimage-content", "image/png")},
    )

    assert response.status_code == 401


def test_seed_reports_are_available(client):
    response = client.get("/api/reports")

    assert response.status_code == 200
    assert len(response.json()) == 7
    assert response.json()[0]["title"] == "Giant pothole under the Silk Board flyover"


def test_report_creation_upvote_and_comment_are_persisted(client, sent_emails):
    headers, user = create_account(client, sent_emails)
    _, another_user = create_account(
        client, sent_emails, email="other@example.com", display_name="Other Citizen"
    )
    report_data = {
        "title": "New pothole",
        "description": "A pothole near the bus stop",
        "imageUrl": "/images/road-1.svg",
        "district": "Bengaluru",
        "ward": "Indiranagar",
        "street": "100 Feet Road",
        "coordinates": {"lat": 12.9784, "lng": 77.6408},
        "aiTag": "Road Issue",
        "aiConfidence": 90,
        "status": "pending",
        "severity": 5,
        "type": "road",
    }

    embedded_image = {**report_data, "imageUrl": "data:image/png;base64,aGVsbG8="}
    assert client.post("/api/reports", json=embedded_image).status_code == 422

    assert client.post("/api/reports", json=report_data).status_code == 401

    created = client.post(
        "/api/reports",
        json={**report_data, "userId": another_user["id"]},
        headers=headers,
    )
    assert created.status_code == 201
    report = created.json()
    assert report["userId"] == user["id"]
    assert report["upvotes"] == 0
    assert report["comments"] == []

    client_supplied_resolution = client.post(
        "/api/reports",
        json={**report_data, "title": "Pretend resolved report", "status": "resolved"},
        headers=headers,
    )
    assert client_supplied_resolution.status_code == 201
    assert client_supplied_resolution.json()["status"] == "pending"

    upvoted = client.patch(f"/api/reports/{report['id']}/upvote", headers=headers)
    assert upvoted.status_code == 200
    assert upvoted.json()["upvotes"] == 1
    assert upvoted.json()["hasUserUpvoted"] is True

    commented = client.post(
        f"/api/reports/{report['id']}/comments",
        json={"text": "I see this too."},
        headers=headers,
    )
    assert commented.status_code == 201
    assert commented.json()["comments"][0]["text"] == "I see this too."

    fetched = client.get(f"/api/reports/{report['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["userId"] == user["id"]
    assert fetched.json()["upvotes"] == 1
    assert fetched.json()["comments"][0]["author"] == "City Citizen"


def test_report_owner_can_edit_report_within_24_hours(client, sent_emails):
    headers, _ = create_account(client, sent_emails)
    report = create_user_report(client, headers)

    response = client.patch(
        f"/api/reports/{report['id']}",
        headers=headers,
        json={
            "title": "Corrected pothole location",
            "description": "The pothole is beside the bus stop.",
            "type": "road",
            "severity": 8,
            "ward": "Koramangala",
            "street": "5th Block Main Road",
            "coordinates": {"lat": 12.9352, "lng": 77.6245},
        },
    )

    assert response.status_code == 200
    assert response.json()["title"] == "Corrected pothole location"
    assert response.json()["coordinates"] == {"lat": 12.9352, "lng": 77.6245}
    assert response.json()["priority"] == "high"


def test_report_edit_and_delete_are_owner_only_and_expire_after_24_hours(
    client, sent_emails
):
    owner_headers, _ = create_account(client, sent_emails)
    other_headers, _ = create_account(
        client, sent_emails, email="other@example.com"
    )
    report = create_user_report(client, owner_headers)

    not_owner = client.patch(
        f"/api/reports/{report['id']}",
        headers=other_headers,
        json={
            "title": "Changed",
            "description": "Changed",
            "type": "road",
            "severity": 5,
            "ward": "Indiranagar",
            "street": "100 Feet Road",
            "coordinates": {"lat": 12.9784, "lng": 77.6408},
        },
    )
    assert not_owner.status_code == 404

    expired_at = datetime.now(timezone.utc) - timedelta(hours=25)
    with main.database_connection() as connection:
        payload = connection.execute(
            "SELECT payload FROM reports WHERE id = ?", (report["id"],)
        ).fetchone()["payload"]
    expired_report = main.Report.model_validate_json(payload)
    # Keep the payload and indexed creation timestamp in sync for this boundary case.
    expired_report = expired_report.model_copy(update={"timestamp": expired_at})
    with main.database_connection() as connection:
        connection.execute(
            "UPDATE reports SET payload = ?, created_at = ? WHERE id = ?",
            (
                main.serialize_report(expired_report),
                expired_at.isoformat(),
                report["id"],
            ),
        )

    expired_edit = client.patch(
        f"/api/reports/{report['id']}",
        headers=owner_headers,
        json={
            "title": "Too late",
            "description": "Too late",
            "type": "road",
            "severity": 5,
            "ward": "Indiranagar",
            "street": "100 Feet Road",
            "coordinates": {"lat": 12.9784, "lng": 77.6408},
        },
    )
    expired_delete = client.delete(
        f"/api/reports/{report['id']}", headers=owner_headers
    )
    assert expired_edit.status_code == 403
    assert expired_delete.status_code == 403


def test_report_owner_can_delete_report_and_related_rows_within_24_hours(
    client, sent_emails
):
    owner_headers, _ = create_account(client, sent_emails)
    other_headers, _ = create_account(
        client, sent_emails, email="other@example.com"
    )
    report = create_user_report(client, owner_headers)
    client.post(
        f"/api/reports/{report['id']}/comments",
        headers=owner_headers,
        json={"text": "Extra detail"},
    )
    client.patch(f"/api/reports/{report['id']}/upvote", headers=owner_headers)

    not_owner = client.delete(
        f"/api/reports/{report['id']}", headers=other_headers
    )
    assert not_owner.status_code == 404

    deleted = client.delete(
        f"/api/reports/{report['id']}", headers=owner_headers
    )

    assert deleted.status_code == 204
    assert client.get(f"/api/reports/{report['id']}").status_code == 404
    with main.database_connection() as connection:
        for table in ("comments", "upvotes", "report_upvotes", "report_events"):
            count = connection.execute(
                f"SELECT COUNT(*) AS count FROM {table} WHERE report_id = ?",
                (report["id"],),
            ).fetchone()["count"]
            assert count == 0


def test_unknown_report_returns_not_found(client, sent_emails):
    headers, _ = create_account(client, sent_emails)
    response = client.patch("/api/reports/missing/upvote", headers=headers)

    assert response.status_code == 404
    assert response.json()["detail"] == "Report not found"


def test_votes_and_comments_require_an_authenticated_account(client):
    report = client.get("/api/reports").json()[0]

    vote = client.patch(f"/api/reports/{report['id']}/upvote")
    comment = client.post(
        f"/api/reports/{report['id']}/comments", json={"text": "I see this too."}
    )

    assert vote.status_code == 401
    assert comment.status_code == 401
    assert client.get(f"/api/reports/{report['id']}").json()["hasUserUpvoted"] is False


def test_vote_state_and_comment_author_are_specific_to_the_signed_in_user(
    client, sent_emails
):
    alice_headers, alice = create_account(
        client, sent_emails, email="alice@example.com", display_name="Alice Citizen"
    )
    bob_headers, _ = create_account(
        client, sent_emails, email="bob@example.com", display_name="Bob Citizen"
    )
    report = client.get("/api/reports").json()[0]

    first_vote = client.patch(
        f"/api/reports/{report['id']}/upvote", headers=alice_headers
    )
    assert first_vote.status_code == 200
    assert first_vote.json()["hasUserUpvoted"] is True
    assert first_vote.json()["upvotes"] == report["upvotes"] + 1

    alice_report = client.get(
        f"/api/reports/{report['id']}", headers=alice_headers
    ).json()
    bob_report = client.get(f"/api/reports/{report['id']}", headers=bob_headers).json()
    assert alice_report["hasUserUpvoted"] is True
    assert bob_report["hasUserUpvoted"] is False
    assert alice_report["upvotes"] == bob_report["upvotes"]
    alice_list_report = next(
        entry
        for entry in client.get("/api/reports", headers=alice_headers).json()
        if entry["id"] == report["id"]
    )
    bob_list_report = next(
        entry
        for entry in client.get("/api/reports", headers=bob_headers).json()
        if entry["id"] == report["id"]
    )
    assert alice_list_report["hasUserUpvoted"] is True
    assert bob_list_report["hasUserUpvoted"] is False

    second_vote = client.patch(
        f"/api/reports/{report['id']}/upvote", headers=bob_headers
    )
    assert second_vote.json()["upvotes"] == report["upvotes"] + 2

    commented = client.post(
        f"/api/reports/{report['id']}/comments",
        json={"text": "I see this too."},
        headers=alice_headers,
    )
    assert commented.status_code == 201
    new_comment = commented.json()["comments"][-1]
    assert new_comment["text"] == "I see this too."
    assert new_comment["author"] == alice["displayName"]
    assert new_comment["userId"] == alice["id"]

    toggled_off = client.patch(
        f"/api/reports/{report['id']}/upvote", headers=alice_headers
    )
    assert toggled_off.json()["upvotes"] == report["upvotes"] + 1
    assert toggled_off.json()["hasUserUpvoted"] is False
    assert client.get(
        f"/api/reports/{report['id']}", headers=bob_headers
    ).json()["hasUserUpvoted"] is True


def test_registration_login_and_logout_manage_sessions(client, sent_emails):
    headers, user = create_account(
        client, sent_emails, email="Citizen@Example.com"
    )

    assert client.post(
        "/api/auth/register",
        json={
            "displayName": "Duplicate",
            "email": "citizen@example.com",
            "password": "secure password 123",
        },
    ).status_code == 409
    assert client.get("/api/auth/me", headers=headers).json()["id"] == user["id"]

    login = client.post(
        "/api/auth/login",
        json={"email": "CITIZEN@example.com", "password": "secure password 123"},
    )
    assert login.status_code == 200
    login_headers = {"Authorization": f"Bearer {login.json()['accessToken']}"}

    assert client.post("/api/auth/logout", headers=login_headers).status_code == 204
    assert client.get("/api/auth/me", headers=login_headers).status_code == 401
    assert client.post(
        "/api/auth/login",
        json={"email": "citizen@example.com", "password": "wrong password"},
    ).status_code == 401


def test_supabase_refresh_endpoint_rotates_tokens(client, sent_emails):
    headers, user = create_account(client, sent_emails)
    login = client.post(
        "/api/auth/login",
        json={"email": user["email"], "password": "secure password 123"},
    ).json()
    refreshed = client.post(
        "/api/auth/refresh",
        json={"refreshToken": login["refreshToken"]},
    )
    assert refreshed.status_code == 200
    assert refreshed.json()["accessToken"] != login["accessToken"]
    assert refreshed.json()["refreshToken"] != login["refreshToken"]
    assert refreshed.json()["user"]["role"] == "citizen"


def test_user_preferences_are_persisted_per_account(client, sent_emails):
    alice_headers, _ = create_account(
        client, sent_emails, email="alice@example.com"
    )
    bob_headers, _ = create_account(
        client, sent_emails, email="bob@example.com"
    )
    preferences = {
        "district": "Bengaluru",
        "area": "Indiranagar",
        "coordinates": {"lat": 12.9784, "lng": 77.6408},
        "language": "kannada",
        "isOnline": False,
    }

    saved = client.post(
        "/api/auth/preferences", json=preferences, headers=alice_headers
    )

    assert saved.status_code == 200
    assert client.get(
        "/api/auth/preferences", headers=alice_headers
    ).json() == preferences

    malayalam_preferences = {**preferences, "language": "malayalam"}
    saved_malayalam = client.post(
        "/api/auth/preferences", json=malayalam_preferences, headers=alice_headers
    )
    assert saved_malayalam.status_code == 200
    assert saved_malayalam.json()["language"] == "malayalam"

    assert client.get(
        "/api/auth/preferences", headers=bob_headers
    ).json() is None
    assert client.get("/api/auth/preferences").status_code == 401


def test_initialize_database_adds_online_mode_to_existing_preferences(
    tmp_path, monkeypatch
):
    database_url = f"sqlite:///{tmp_path / 'legacy.db'}"
    engine = main.create_engine(database_url)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            """
            CREATE TABLE user_preferences (
                user_id TEXT PRIMARY KEY,
                district TEXT NOT NULL,
                area TEXT NOT NULL,
                latitude DOUBLE PRECISION NOT NULL,
                longitude DOUBLE PRECISION NOT NULL,
                language TEXT NOT NULL
            )
            """
        )
    engine.dispose()
    monkeypatch.setenv("JANSETU_DATABASE_URL", database_url)

    main.initialize_database()

    with main.database_connection() as connection:
        assert connection.has_column("user_preferences", "is_online")


def set_profile_role(user_id, role, department=None):
    with main.database_connection() as connection:
        connection.execute(
            "UPDATE profiles SET role = ?, department = ? WHERE id = ?",
            (role, department, user_id),
        )


def test_admin_endpoints_require_staff_role_and_scope_staff_department(client, sent_emails):
    citizen_headers, citizen = create_account(client, sent_emails)
    assert client.get("/api/admin/reports").status_code == 401
    assert client.get("/api/admin/reports", headers=citizen_headers).status_code == 403

    set_profile_role(citizen["id"], "staff", "GBA")
    response = client.get("/api/admin/reports", headers=citizen_headers)
    assert response.status_code == 200
    assert response.json()["total"] == 2
    assert {item["type"] for item in response.json()["items"]} == {"road"}

    hidden = client.get("/api/admin/reports/2", headers=citizen_headers)
    assert hidden.status_code == 404
    denied = client.patch(
        "/api/admin/reports/2/status",
        json={"status": "in_progress"},
        headers=citizen_headers,
    )
    assert denied.status_code == 404


def test_admin_queue_filters_sort_and_pagination(client, sent_emails):
    headers, user = create_account(client, sent_emails)
    set_profile_role(user["id"], "admin")
    response = client.get(
        "/api/admin/reports?type=road&sort=upvotes&page=1&page_size=1",
        headers=headers,
    )
    assert response.status_code == 200
    assert response.json()["total"] == 2
    assert len(response.json()["items"]) == 1
    assert response.json()["items"][0]["id"] == "1"

    active = client.get(
        "/api/admin/reports?status=in_progress", headers=headers
    )
    assert active.json()["total"] == 2


def test_status_updates_write_audit_events(client, sent_emails):
    headers, user = create_account(client, sent_emails)
    set_profile_role(user["id"], "admin")
    updated = client.patch(
        "/api/admin/reports/1/status",
        json={"status": "acknowledged", "note": "Crew notified"},
        headers=headers,
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "acknowledged"

    detail = client.get("/api/admin/reports/1", headers=headers)
    assert detail.status_code == 200
    event = detail.json()["events"][-1]
    assert event["oldStatus"] == "pending"
    assert event["newStatus"] == "acknowledged"
    assert event["note"] == "Crew notified"


def test_resolution_upload_marks_report_resolved_and_records_event(
    client, sent_emails, monkeypatch
):
    headers, user = create_account(client, sent_emails)
    set_profile_role(user["id"], "admin")
    uploaded = []

    class FakeStorageResponse:
        def raise_for_status(self):
            return None

    def fake_storage_upload(url, *, content, headers, timeout):
        uploaded.append((url, content, headers, timeout))
        return FakeStorageResponse()

    monkeypatch.setattr(main.httpx, "post", fake_storage_upload)
    response = client.post(
        "/api/admin/reports/1/resolution",
        headers=headers,
        data={"note": "The road surface has been repaired."},
        files={"file": ("after.png", b"\x89PNG\r\n\x1a\nrepaired", "image/png")},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "resolved"
    assert response.json()["resolutionNote"] == "The road surface has been repaired."
    assert response.json()["resolutionImageUrl"].startswith(
        "https://project.supabase.co/storage/v1/object/public/report-media/"
    )
    assert uploaded[0][1] == b"\x89PNG\r\n\x1a\nrepaired"
    event = client.get("/api/admin/reports/1", headers=headers).json()["events"][-1]
    assert event["action"] == "resolved"


def test_assignment_is_admin_only_and_department_matched(client, sent_emails):
    admin_headers, admin = create_account(
        client, sent_emails, email="admin@example.com", display_name="Admin"
    )
    staff_headers, staff = create_account(
        client, sent_emails, email="staff@example.com", display_name="Staff"
    )
    set_profile_role(admin["id"], "admin")
    set_profile_role(staff["id"], "staff", "GBA")

    denied = client.patch(
        "/api/admin/reports/1/assign",
        json={"assignedTo": staff["id"]},
        headers=staff_headers,
    )
    assert denied.status_code == 403
    assigned = client.patch(
        "/api/admin/reports/1/assign",
        json={"assignedTo": staff["id"]},
        headers=admin_headers,
    )
    assert assigned.status_code == 200
    assert assigned.json()["assignedTo"] == staff["id"]

    wrong_department = client.patch(
        "/api/admin/reports/2/assign",
        json={"assignedTo": staff["id"]},
        headers=admin_headers,
    )
    assert wrong_department.status_code == 422
    assert client.get("/api/admin/staff", headers=admin_headers).json()[0]["id"] == staff["id"]


def test_admin_stats_are_department_scoped(client, sent_emails):
    staff_headers, user = create_account(client, sent_emails)
    set_profile_role(user["id"], "staff", "BSWML")
    response = client.get("/api/admin/stats", headers=staff_headers)
    assert response.status_code == 200
    assert response.json()["openCount"] == 1
    assert response.json()["byType"] == {"garbage": 1}
