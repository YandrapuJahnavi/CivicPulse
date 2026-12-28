import io
from unittest.mock import MagicMock, patch
import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from accounts.models import CustomUser
from complaints.models import CaptureSession, Complaint, ComplaintImage, SLAConfiguration
from departments.models import Department, IssueCategory


def make_test_jpg(name="capture.jpg", size=(48, 48)):
    buf = io.BytesIO()
    img = Image.new("RGB", size, color=(16, 185, 129))
    img.save(buf, format="JPEG")
    buf.seek(0)
    return SimpleUploadedFile(name, buf.read(), content_type="image/jpeg")


@pytest.fixture
def gps_seed(db):
    SLAConfiguration.objects.create(priority_level="CRITICAL", resolution_hours=24, duplicate_radius_meters=100)
    SLAConfiguration.objects.create(priority_level="HIGH", resolution_hours=48, duplicate_radius_meters=100)
    SLAConfiguration.objects.create(priority_level="MEDIUM", resolution_hours=120, duplicate_radius_meters=100)
    SLAConfiguration.objects.create(priority_level="LOW", resolution_hours=168, duplicate_radius_meters=100)

    roads = Department.objects.create(name="Roads & Bridges", code="ROADS")
    pothole_cat = IssueCategory.objects.create(
        name="Potholes & Damaged Roads",
        department=roads,
        base_severity=65,
        base_safety_risk=60,
        keywords="pothole,road,asphalt",
    )
    auth_roads = CustomUser.objects.create_user(
        username="auth_gps_roads",
        email="auth.gps@test.gov",
        password="Password123!",
        role=CustomUser.Role.AUTHORITY,
        department=roads,
    )
    citizen1 = CustomUser.objects.create_user(
        username="citizen_gps_1",
        email="cgps1@test.in",
        password="Password123!",
        role=CustomUser.Role.CITIZEN,
    )
    citizen2 = CustomUser.objects.create_user(
        username="citizen_gps_2",
        email="cgps2@test.in",
        password="Password123!",
        role=CustomUser.Role.CITIZEN,
    )
    return {
        "roads": roads,
        "pothole_cat": pothole_cat,
        "auth_roads": auth_roads,
        "citizen1": citizen1,
        "citizen2": citizen2,
    }


@pytest.mark.django_db
def test_reverse_geocode_and_search_location_endpoints(gps_seed):
    client = APIClient()
    client.force_authenticate(user=gps_seed["citizen1"])

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "display_name": "Banjara Hills Road No 12, Hyderabad, Telangana, India",
        "address": {
            "road": "Road No 12",
            "suburb": "Banjara Hills",
            "city": "Hyderabad",
            "state": "Telangana",
            "postcode": "500034",
            "country": "India",
        },
    }

    with patch("complaints.services.geocoding_service.requests.get", return_value=mock_resp):
        res = client.post(
            "/api/complaints/reverse-geocode/",
            {"latitude": 17.4126, "longitude": 78.4482},
            format="json",
        )
    assert res.status_code == 200
    assert res.data["city"] == "Hyderabad"
    assert "Banjara Hills" in res.data["display_name"]

    # Out-of-bounds rejected
    bad = client.post(
        "/api/complaints/reverse-geocode/",
        {"latitude": 120.0, "longitude": 78.4482},
        format="json",
    )
    assert bad.status_code == 400

    # Manual search endpoint
    mock_search_resp = MagicMock()
    mock_search_resp.status_code = 200
    mock_search_resp.json.return_value = [
        {
            "display_name": "Connaught Place, New Delhi, Delhi, India",
            "lat": "28.631500",
            "lon": "77.216700",
            "address": {"city": "New Delhi"},
        }
    ]
    with patch("complaints.services.geocoding_service.requests.get", return_value=mock_search_resp):
        s_res = client.get("/api/complaints/search-location/?q=Delhi")
    assert s_res.status_code == 200
    assert len(s_res.data["results"]) == 1
    assert s_res.data["results"][0]["city"] == "New Delhi"


@pytest.mark.django_db
def test_gps_photo_capture_session_validation_and_authoritative_coordinates(gps_seed):
    c1 = APIClient()
    c1.force_authenticate(user=gps_seed["citizen1"])

    # Issue server capture session
    sess_res = c1.post("/api/complaints/capture-session/")
    assert sess_res.status_code == 201
    session_id = sess_res.data["capture_session_id"]

    # Require GPS photo rejects missing image
    no_img = c1.post(
        "/api/complaints/",
        {
            "title": "Broken culvert",
            "description": "Missing photo should fail when require_gps_photo is set.",
            "category": gps_seed["pothole_cat"].id,
            "require_gps_photo": "true",
            "photo_latitude": "17.412600",
            "photo_longitude": "78.448200",
            "capture_session_id": session_id,
        },
        format="multipart",
    )
    assert no_img.status_code == 400

    # Mock reverse geocode at actual problem site (Hyderabad) while citizen submits
    # even if legacy latitude/longitude tried to send another city (Delhi)
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "display_name": "Jubilee Hills Check Post, Hyderabad, Telangana",
        "address": {"suburb": "Jubilee Hills", "city": "Hyderabad"},
    }
    with patch("complaints.services.geocoding_service.requests.get", return_value=mock_resp):
        ok_res = c1.post(
            "/api/complaints/",
            {
                "title": "Collapsed road edge near Jubilee Hills",
                "description": "Entered details earlier at home, captured photo on site.",
                "category": gps_seed["pothole_cat"].id,
                "require_gps_photo": "true",
                "latitude": "28.613900",  # Earlier login/home location (Delhi) - must be ignored!
                "longitude": "77.209000",
                "photo_latitude": "17.429800",  # Photo capture location (Hyderabad)
                "photo_longitude": "78.412500",
                "gps_accuracy": "14.5",
                "photo_captured_at": timezone.now().isoformat(),
                "capture_session_id": session_id,
                "suggested_address": "Near Metro Pillar 18",
                "primary_image": make_test_jpg(),
            },
            format="multipart",
        )
    assert ok_res.status_code == 201
    data = ok_res.data
    assert data["latitude"] == "17.429800"
    assert data["longitude"] == "78.412500"
    assert data["photo_latitude"] == "17.429800"
    assert data["photo_longitude"] == "78.412500"
    assert data["location_verification_status"] == "VERIFIED_AT_CAPTURE"
    assert "Jubilee Hills" in data["address"]
    assert data["suggested_address"] == "Near Metro Pillar 18"

    # Capture session marked used and cannot be replayed
    sess_obj = CaptureSession.objects.get(session_id=session_id)
    assert sess_obj.is_used is True
    assert sess_obj.server_received_at is not None

    replay = c1.post(
        "/api/complaints/",
        {
            "title": "Replay attempt",
            "description": "Trying to reuse capture session ID.",
            "category": gps_seed["pothole_cat"].id,
            "require_gps_photo": "true",
            "photo_latitude": "17.429800",
            "photo_longitude": "78.412500",
            "capture_session_id": session_id,
            "primary_image": make_test_jpg(),
        },
        format="multipart",
    )
    assert replay.status_code == 400

    # Image record stores capture metadata
    img_obj = ComplaintImage.objects.get(complaint_id=data["id"])
    assert str(img_obj.captured_latitude) == "17.429800"
    assert img_obj.gps_accuracy == 14.5


@pytest.mark.django_db
def test_low_accuracy_manual_adjustment_privacy_and_duplicate_check(gps_seed):
    c1 = APIClient()
    c1.force_authenticate(user=gps_seed["citizen1"])
    c2 = APIClient()
    c2.force_authenticate(user=gps_seed["citizen2"])
    auth = APIClient()
    auth.force_authenticate(user=gps_seed["auth_roads"])

    # Low accuracy (> 30m) flagged as LOW_ACCURACY_CAPTURE
    s1 = c1.post("/api/complaints/capture-session/").data["capture_session_id"]
    low_acc = c1.post(
        "/api/complaints/",
        {
            "title": "Pothole with weak GPS",
            "description": "Testing >30m accuracy classification.",
            "category": gps_seed["pothole_cat"].id,
            "require_gps_photo": "true",
            "photo_latitude": "17.440000",
            "photo_longitude": "78.390000",
            "gps_accuracy": "85.0",
            "address": "HITEC City Main Road, Hyderabad",
            "capture_session_id": s1,
            "primary_image": make_test_jpg(),
        },
        format="multipart",
    )
    assert low_acc.status_code == 201
    cid = low_acc.data["id"]
    assert low_acc.data["location_verification_status"] == "LOW_ACCURACY_CAPTURE"

    # Manually adjusted flagged as MANUALLY_ADJUSTED
    s2 = c1.post("/api/complaints/capture-session/").data["capture_session_id"]
    manual_res = c1.post(
        "/api/complaints/",
        {
            "title": "Adjusted pin issue",
            "description": "Testing manually adjusted location flag.",
            "category": gps_seed["pothole_cat"].id,
            "require_gps_photo": "true",
            "photo_latitude": "17.450000",
            "photo_longitude": "78.395000",
            "gps_accuracy": "12.0",
            "manually_adjusted": "true",
            "address": "Madhapur, Hyderabad",
            "capture_session_id": s2,
            "primary_image": make_test_jpg(),
        },
        format="multipart",
    )
    assert manual_res.status_code == 201
    assert manual_res.data["location_verification_status"] == "MANUALLY_ADJUSTED"

    # Unauthorized coordinate modification via PATCH is blocked (403)
    patch_block = c1.patch(
        f"/api/complaints/{cid}/",
        {"latitude": "28.600000", "photo_latitude": "28.600000"},
        format="json",
    )
    assert patch_block.status_code == 403

    # Privacy: Another citizen viewing complaint detail must NOT see precise capture telemetry
    other_detail = c2.get(f"/api/complaints/{cid}/")
    assert other_detail.status_code == 200
    assert other_detail.data["photo_latitude"] is None
    assert other_detail.data["photo_longitude"] is None
    assert other_detail.data["gps_accuracy"] is None
    assert other_detail.data["capture_session_id"] is None

    # Authority CAN view full capture telemetry & evidence
    auth_detail = auth.get(f"/api/complaints/{cid}/")
    assert auth_detail.status_code == 200
    assert auth_detail.data["photo_latitude"] == "17.440000"
    assert auth_detail.data["photo_longitude"] == "78.390000"
    assert auth_detail.data["gps_accuracy"] == 85.0

    # Duplicate detection using photo_latitude / photo_longitude within 100m
    dup_res = c2.post(
        "/api/complaints/check-duplicates/",
        {
            "category": gps_seed["pothole_cat"].id,
            "photo_latitude": 17.440200,
            "photo_longitude": 78.390150,
        },
        format="json",
    )
    assert dup_res.status_code == 200
    assert dup_res.data["matches_count"] >= 1
    assert any(m["id"] == cid for m in dup_res.data["matches"])
