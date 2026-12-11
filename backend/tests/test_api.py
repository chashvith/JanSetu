from datetime import timedelta

from fastapi.testclient import TestClient
import pytest

from backend.app import main
from backend.app.main import app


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
        "/api/auth/verify-email", json={"token": sent_emails[-1][1]}
    )
    assert verify_response.status_code == 200
    result = verify_response.json()
    return {"Authorization": f"Bearer {result['accessToken']}"}, result["user"]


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
def client(tmp_path, monkeypatch, sent_emails):
    monkeypatch.setenv(
        "JANSETU_DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}"
    )
    monkeypatch.setenv("JANSETU_MEDIA_DIR", str(tmp_path / "media"))
    monkeypatch.setenv("JANSETU_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("JANSETU_SMTP_FROM", "no-reply@example.test")
    monkeypatch.setenv("JANSETU_EMAIL_VERIFICATION_ENABLED", "true")
    monkeypatch.setenv("SUPABASE_URL", "https://project.supabase.co")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_test_storage_key")
    monkeypatch.setenv("JANSETU_SUPABASE_STORAGE_BUCKET", "report-media")
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def auth_headers(client, sent_emails):
    headers, _ = create_account(client, sent_emails)
    return headers


def test_media_upload_returns_public_supabase_url(client, auth_headers, monkeypatch):
    image = b"\x89PNG\r\n\x1a\nimage-content"
    storage_requests = []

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


def test_media_upload_requires_supabase_storage_configuration(
    client, auth_headers, monkeypatch
):
    monkeypatch.delenv("SUPABASE_SECRET_KEY")

    response = client.post(
        "/api/media",
        files={"file": ("photo.png", b"\x89PNG\r\n\x1a\nimage-content", "image/png")},
        headers=auth_headers,
    )

    assert response.status_code == 503
    assert "Supabase Storage is not configured" in response.json()["detail"]


@pytest.mark.parametrize(
    ("filename", "content", "content_type", "expected_status"),
    [
        ("photo.gif", b"GIF89a", "image/gif", 415),
        ("photo.png", b"not a PNG", "image/png", 415),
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


def test_new_account_cannot_sign_in_until_email_is_verified(client, sent_emails):
    registration = client.post(
        "/api/auth/register",
        json={
            "displayName": "New Citizen",
            "email": "new@example.com",
            "password": "secure password 123",
        },
    )
    assert registration.status_code == 202
    assert "accessToken" not in registration.json()

    login_before_verification = client.post(
        "/api/auth/login",
        json={"email": "new@example.com", "password": "secure password 123"},
    )
    assert login_before_verification.status_code == 403

    verified = client.post(
        "/api/auth/verify-email", json={"token": sent_emails[-1][1]}
    )
    assert verified.status_code == 200
    assert verified.json()["user"]["email"] == "new@example.com"
    assert client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {verified.json()['accessToken']}"},
    ).status_code == 200
    assert client.post(
        "/api/auth/verify-email", json={"token": sent_emails[-1][1]}
    ).status_code == 400


def test_resending_verification_rotates_the_single_use_token(
    client, sent_emails, monkeypatch
):
    registration = client.post(
        "/api/auth/register",
        json={
            "displayName": "New Citizen",
            "email": "new@example.com",
            "password": "secure password 123",
        },
    )
    assert registration.status_code == 202
    old_token = sent_emails[-1][1]
    monkeypatch.setattr(main, "EMAIL_RESEND_INTERVAL", timedelta(0))

    resent = client.post(
        "/api/auth/resend-verification", json={"email": "NEW@example.com"}
    )

    assert resent.status_code == 202
    assert len(sent_emails) == 2
    assert client.post(
        "/api/auth/verify-email", json={"token": old_token}
    ).status_code == 400
    assert client.post(
        "/api/auth/verify-email", json={"token": sent_emails[-1][1]}
    ).status_code == 200


def test_registration_skips_verification_without_smtp(client, sent_emails, monkeypatch):
    monkeypatch.delenv("JANSETU_EMAIL_VERIFICATION_ENABLED")
    monkeypatch.delenv("JANSETU_SMTP_HOST")
    monkeypatch.delenv("JANSETU_SMTP_FROM")

    response = client.post(
        "/api/auth/register",
        json={
            "displayName": "New Citizen",
            "email": "new@example.com",
            "password": "secure password 123",
        },
    )

    assert response.status_code == 200
    assert response.json()["user"]["email"] == "new@example.com"
    assert response.json()["accessToken"]
    assert sent_emails == []
    assert client.post(
        "/api/auth/login",
        json={"email": "new@example.com", "password": "secure password 123"},
    ).status_code == 200


def test_registration_requires_email_delivery_configuration(client, monkeypatch):
    monkeypatch.setenv("JANSETU_EMAIL_VERIFICATION_ENABLED", "true")
    monkeypatch.delenv("JANSETU_SMTP_HOST")

    response = client.post(
        "/api/auth/register",
        json={
            "displayName": "New Citizen",
            "email": "new@example.com",
            "password": "secure password 123",
        },
    )

    assert response.status_code == 503
    assert "not configured" in response.json()["detail"]


def test_verification_email_uses_configured_starttls_smtp(monkeypatch):
    sent_messages = []
    smtp_calls = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            smtp_calls.append(("connect", host, port, timeout))

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def ehlo(self):
            smtp_calls.append(("ehlo",))

        def starttls(self, context):
            smtp_calls.append(("starttls", context))

        def login(self, username, password):
            smtp_calls.append(("login", username, password))

        def send_message(self, message):
            sent_messages.append(message)

    monkeypatch.setenv("JANSETU_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("JANSETU_SMTP_PORT", "587")
    monkeypatch.setenv("JANSETU_SMTP_FROM", "no-reply@example.test")
    monkeypatch.setenv("JANSETU_SMTP_USERNAME", "smtp-user")
    monkeypatch.setenv("JANSETU_SMTP_PASSWORD", "smtp-password")
    monkeypatch.setenv("JANSETU_SMTP_STARTTLS", "true")
    monkeypatch.setenv("JANSETU_FRONTEND_URL", "https://jansetu.example")
    monkeypatch.setattr(main.smtplib, "SMTP", FakeSMTP)

    main.send_verification_email("citizen@example.com", "random-token")

    assert smtp_calls[0] == ("connect", "smtp.example.test", 587, 10)
    assert any(call[0] == "starttls" for call in smtp_calls)
    assert ("login", "smtp-user", "smtp-password") in smtp_calls
    assert sent_messages[0]["To"] == "citizen@example.com"
    assert "https://jansetu.example/?verify=random-token" in sent_messages[0].get_content()
