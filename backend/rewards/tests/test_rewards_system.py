from decimal import Decimal
import pytest
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from accounts.models import AdminAuditLog, CustomUser
from complaints.models import Complaint, ComplaintHistory, SLAConfiguration
from departments.models import Department, IssueCategory
from notifications.models import Notification
from rewards.models import (
    RedemptionRequest,
    RewardAuditLog,
    RewardConfiguration,
    RewardTransaction,
    RewardWallet,
)


@pytest.fixture
def rewards_seed(db):
    SLAConfiguration.objects.create(priority_level="CRITICAL", resolution_hours=24, duplicate_radius_meters=100)
    SLAConfiguration.objects.create(priority_level="HIGH", resolution_hours=48, duplicate_radius_meters=100)
    SLAConfiguration.objects.create(priority_level="MEDIUM", resolution_hours=120, duplicate_radius_meters=100)
    SLAConfiguration.objects.create(priority_level="LOW", resolution_hours=168, duplicate_radius_meters=100)

    RewardConfiguration.objects.create(
        points_per_valid_complaint=50,
        points_per_rupee=Decimal("10.00"),
        minimum_redemption_points=1000,
        redemptions_enabled=True,
        payout_mechanism_approved=True,
    )

    roads = Department.objects.create(name="Roads & Bridges", code="ROADS")
    drain = Department.objects.create(name="Stormwater & Drainage", code="DRAIN")

    pothole_cat = IssueCategory.objects.create(
        name="Potholes & Damaged Roads",
        department=roads,
        base_severity=65,
        base_safety_risk=60,
        keywords="pothole,road,asphalt",
    )
    drain_cat = IssueCategory.objects.create(
        name="Drainage Blockage",
        department=drain,
        base_severity=70,
        base_safety_risk=75,
        keywords="drain,waterlogging,sewage",
    )

    admin = CustomUser.objects.create_user(
        username="admin_rewards",
        email="admin.rewards@test.gov",
        password="Password123!",
        role=CustomUser.Role.ADMIN,
        is_staff=True,
        is_superuser=True,
    )
    auth_roads = CustomUser.objects.create_user(
        username="auth_roads_rw",
        email="roads.rw@test.gov",
        password="Password123!",
        role=CustomUser.Role.AUTHORITY,
        department=roads,
        first_name="Vikram",
        last_name="Rao",
    )
    auth_drain = CustomUser.objects.create_user(
        username="auth_drain_rw",
        email="drain.rw@test.gov",
        password="Password123!",
        role=CustomUser.Role.AUTHORITY,
        department=drain,
        first_name="Meera",
        last_name="Nair",
    )
    citizen1 = CustomUser.objects.create_user(
        username="citizen_rw_1",
        email="crw1@test.in",
        password="Password123!",
        role=CustomUser.Role.CITIZEN,
        ward="Ward 12",
    )
    citizen2 = CustomUser.objects.create_user(
        username="citizen_rw_2",
        email="crw2@test.in",
        password="Password123!",
        role=CustomUser.Role.CITIZEN,
        ward="Ward 07",
    )

    return {
        "roads": roads,
        "drain": drain,
        "pothole_cat": pothole_cat,
        "drain_cat": drain_cat,
        "admin": admin,
        "auth_roads": auth_roads,
        "auth_drain": auth_drain,
        "citizen1": citizen1,
        "citizen2": citizen2,
    }


def _submit_complaint(client, category_id, title="Broken road pavement", dup_of=None, lat="12.971600", lng="77.594600"):
    payload = {
        "title": title,
        "description": "Detailed civic hazard description for verification testing.",
        "category": category_id,
        "latitude": lat,
        "longitude": lng,
        "address": "100 Feet Road",
        "ward": "Ward 12",
    }
    if dup_of:
        payload["duplicate_of"] = dup_of
    return client.post("/api/complaints/", payload, format="json")


@pytest.mark.django_db
def test_wallet_auto_creation_and_pending_points_on_submission(rewards_seed):
    # 1. Citizen wallet auto-created via post_save signal
    assert RewardWallet.objects.filter(citizen=rewards_seed["citizen1"]).exists()

    # Registration also auto-creates wallet
    anon = APIClient()
    reg = anon.post(
        "/api/auth/register/",
        {
            "username": "fresh_citizen",
            "email": "fresh@test.in",
            "password": "StrongPassword@2026",
            "confirm_password": "StrongPassword@2026",
            "first_name": "Fresh",
            "last_name": "User",
        },
        format="json",
    )
    assert reg.status_code == 201
    new_user = CustomUser.objects.get(username="fresh_citizen")
    assert RewardWallet.objects.filter(citizen=new_user).exists()

    # 2. Submitting a complaint does NOT award points immediately; shows as pending
    c_client = APIClient()
    c_client.force_authenticate(user=rewards_seed["citizen1"])
    comp_res = _submit_complaint(c_client, rewards_seed["pothole_cat"].id)
    assert comp_res.status_code == 201
    assert comp_res.data["validity_status"] == "PENDING"
    assert comp_res.data["reward_status"] == "PENDING_VERIFICATION"

    wallet_res = c_client.get("/api/rewards/wallet/")
    assert wallet_res.status_code == 200
    assert wallet_res.data["available_points"] == 0
    assert wallet_res.data["total_earned"] == 0
    assert wallet_res.data["pending_points"] == 50
    assert wallet_res.data["pending_complaints_count"] == 1

    # Citizen Dashboard includes real DB reward summary
    dash = c_client.get("/api/dashboard/citizen/")
    assert dash.status_code == 200
    assert dash.data["rewards"]["available_points"] == 0
    assert dash.data["rewards"]["pending_points"] == 50


@pytest.mark.django_db
def test_authority_verification_credits_once_and_blocks_duplicates_invalid_and_self(rewards_seed):
    c1 = APIClient()
    c1.force_authenticate(user=rewards_seed["citizen1"])
    c2 = APIClient()
    c2.force_authenticate(user=rewards_seed["citizen2"])

    auth_roads = APIClient()
    auth_roads.force_authenticate(user=rewards_seed["auth_roads"])
    auth_drain = APIClient()
    auth_drain.force_authenticate(user=rewards_seed["auth_drain"])

    # Primary complaint by citizen1
    r1 = _submit_complaint(c1, rewards_seed["pothole_cat"].id, "Deep pothole near metro")
    cid1 = r1.data["id"]

    # Cross-department authority cannot verify
    cross_res = auth_drain.post(
        f"/api/complaints/{cid1}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert cross_res.status_code == 403

    # Citizen cannot verify their own (or any) complaint
    self_res = c1.post(
        f"/api/complaints/{cid1}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert self_res.status_code == 403

    # 3. Valid complaint verification awards 50 GP immediately (even while status is REPORTED)
    verify_res = auth_roads.post(
        f"/api/complaints/{cid1}/verify-validity/",
        {"action": "VERIFY_GENUINE", "note": "Verified on field inspection."},
        format="json",
    )
    assert verify_res.status_code == 200
    assert verify_res.data["points_delta"] == 50
    assert verify_res.data["complaint"]["validity_status"] == "VERIFIED_GENUINE"
    assert verify_res.data["complaint"]["reward_status"] == "CREDITED"
    assert verify_res.data["complaint"]["status"] == "REPORTED"

    # Notification delivered with expected congratulations message
    notif = Notification.objects.filter(
        recipient=rewards_seed["citizen1"],
        notification_type=Notification.NotificationType.REWARD_CREDITED,
    ).first()
    assert notif is not None
    assert "50 Green Points" in notif.message

    # 6. Double credit prevented at service & DB level
    second_verify = auth_roads.post(
        f"/api/complaints/{cid1}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert second_verify.status_code == 400

    # DB-level OneToOne constraint prevents concurrent duplicate credit row
    wallet1 = RewardWallet.objects.get(citizen=rewards_seed["citizen1"])
    comp1 = Complaint.objects.get(pk=cid1)
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            RewardTransaction.objects.create(
                wallet=wallet1,
                citizen=rewards_seed["citizen1"],
                complaint=comp1,
                reward_source_complaint=comp1,
                transaction_type=RewardTransaction.TransactionType.COMPLAINT_REWARD,
                points=50,
                balance_after=100,
                description="Duplicate race attempt",
            )

    # 4. Duplicate complaint earns 0 GP (linked on submit)
    r_dup = _submit_complaint(
        c2,
        rewards_seed["pothole_cat"].id,
        "Same pothole near metro",
        dup_of=cid1,
    )
    dup_id = r_dup.data["id"]
    assert r_dup.data["validity_status"] == "DUPLICATE"
    assert r_dup.data["reward_status"] == "INELIGIBLE"
    dup_verify = auth_roads.post(
        f"/api/complaints/{dup_id}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert dup_verify.status_code == 400

    # Authority marking an unlinked report as duplicate earns 0 GP
    r_dup2 = _submit_complaint(c2, rewards_seed["pothole_cat"].id, "Another duplicate report")
    mark_dup = auth_roads.post(
        f"/api/complaints/{r_dup2.data['id']}/verify-validity/",
        {"action": "MARK_DUPLICATE", "duplicate_of_id": cid1, "note": "Same site"},
        format="json",
    )
    assert mark_dup.status_code == 200
    assert mark_dup.data["points_delta"] == 0
    assert mark_dup.data["complaint"]["validity_status"] == "DUPLICATE"
    assert mark_dup.data["complaint"]["reward_status"] == "INELIGIBLE"

    # 5. Invalid complaint earns 0 GP and requires explanation
    r_inv = _submit_complaint(c2, rewards_seed["pothole_cat"].id, "Fake issue")
    bad_inv = auth_roads.post(
        f"/api/complaints/{r_inv.data['id']}/verify-validity/",
        {"action": "MARK_INVALID", "note": "no"},
        format="json",
    )
    assert bad_inv.status_code == 400

    good_inv = auth_roads.post(
        f"/api/complaints/{r_inv.data['id']}/verify-validity/",
        {"action": "MARK_INVALID", "note": "No road damage found at GPS coordinates."},
        format="json",
    )
    assert good_inv.status_code == 200
    assert good_inv.data["points_delta"] == 0
    assert good_inv.data["complaint"]["validity_status"] == "INVALID"
    assert good_inv.data["complaint"]["reward_status"] == "INELIGIBLE"

    # Citizen2 still has 0 GP
    w2 = c2.get("/api/rewards/wallet/").data
    assert w2["available_points"] == 0
    assert w2["pending_points"] == 0

    # Different issue at same location is still allowed & eligible
    r_diff_cat = _submit_complaint(c2, rewards_seed["drain_cat"].id, "Blocked storm drain same street")
    assert r_diff_cat.status_code == 201
    diff_verify = auth_drain.post(
        f"/api/complaints/{r_diff_cat.data['id']}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert diff_verify.status_code == 200
    assert diff_verify.data["points_delta"] == 50


@pytest.mark.django_db
def test_redemption_workflow_approval_rejection_and_paid(rewards_seed):
    c1 = APIClient()
    c1.force_authenticate(user=rewards_seed["citizen1"])
    admin_client = APIClient()
    admin_client.force_authenticate(user=rewards_seed["admin"])

    # Give citizen1 1,500 GP via verified complaints or setup wallet + ledger
    wallet = RewardWallet.objects.get(citizen=rewards_seed["citizen1"])
    wallet.available_points = 1500
    wallet.total_earned = 1500
    wallet.valid_complaints_count = 30
    wallet.save()

    # 9. Threshold validation (< 1000 GP rejected)
    low_red = c1.post(
        "/api/rewards/redeem/",
        {"points": 500, "payout_method": "UPI_MANUAL"},
        format="json",
    )
    assert low_red.status_code == 400

    # 11. Insufficient points rejected
    over_red = c1.post(
        "/api/rewards/redeem/",
        {"points": 2000, "payout_method": "UPI_MANUAL"},
        format="json",
    )
    assert over_red.status_code == 400

    # Sensitive credential keywords blocked
    pin_red = c1.post(
        "/api/rewards/redeem/",
        {"points": 1000, "payout_method": "UPI_MANUAL", "citizen_note": "UPI PIN 1234"},
        format="json",
    )
    assert pin_red.status_code == 400

    # 10 & 12. Valid redemption request: 1000 GP -> ₹100.00
    ok_red = c1.post(
        "/api/rewards/redeem/",
        {"points": 1000, "payout_method": "UPI_MANUAL", "citizen_note": "Preferred UPI payout"},
        format="json",
    )
    assert ok_red.status_code == 201
    red_id = ok_red.data["id"]
    assert ok_red.data["monetary_amount"] == "100.00"
    assert ok_red.data["status"] == "PENDING"

    # Balance immediately reserved -> available = 500, cannot double-spend
    w_after = c1.get("/api/rewards/wallet/").data
    assert w_after["available_points"] == 500
    assert w_after["reserved_points"] == 1000
    assert w_after["estimated_redeemable_value"] == "50.00"

    second_red = c1.post(
        "/api/rewards/redeem/",
        {"points": 1000, "payout_method": "UPI_MANUAL"},
        format="json",
    )
    assert second_red.status_code == 400

    # 13 & 15. Admin approves -> marks processing -> marks PAID
    app_res = admin_client.post(f"/api/admin/rewards/redemptions/{red_id}/approve/", {}, format="json")
    assert app_res.status_code == 200
    assert app_res.data["status"] == "APPROVED"

    proc_res = admin_client.post(f"/api/admin/rewards/redemptions/{red_id}/mark-processing/", {}, format="json")
    assert proc_res.status_code == 200
    assert proc_res.data["status"] == "PROCESSING"

    paid_res = admin_client.post(
        f"/api/admin/rewards/redemptions/{red_id}/mark-paid/",
        {"payment_reference": "UTR-2026-998877"},
        format="json",
    )
    assert paid_res.status_code == 200
    assert paid_res.data["status"] == "PAID"

    w_paid = c1.get("/api/rewards/wallet/").data
    assert w_paid["available_points"] == 500
    assert w_paid["reserved_points"] == 0
    assert w_paid["redeemed_points"] == 1000
    assert w_paid["total_monetary_received"] == "100.00"

    # 14. Admin rejection restores points via immutable refund transaction
    admin_client.patch(
        "/api/admin/rewards/configuration/",
        {"minimum_redemption_points": 200, "points_per_rupee": "5.00"},
        format="json",
    )
    red2 = c1.post(
        "/api/rewards/redeem/",
        {"points": 300, "payout_method": "BANK_TRANSFER_MANUAL"},
        format="json",
    )
    assert red2.status_code == 201
    assert red2.data["monetary_amount"] == "60.00"  # 300 GP / 5 GP per ₹1 = ₹60.00

    rej_res = admin_client.post(
        f"/api/admin/rewards/redemptions/{red2.data['id']}/reject/",
        {"reason": "Verification mismatch in payout request."},
        format="json",
    )
    assert rej_res.status_code == 200
    assert rej_res.data["status"] == "REJECTED"

    w_restored = c1.get("/api/rewards/wallet/").data
    assert w_restored["available_points"] == 500
    assert w_restored["reserved_points"] == 0

    # History contains immutable transactions
    hist = c1.get("/api/rewards/history/").data
    assert hist["count"] >= 3


@pytest.mark.django_db
def test_reversal_suspension_immutability_and_rbac(rewards_seed):
    c1 = APIClient()
    c1.force_authenticate(user=rewards_seed["citizen1"])
    auth_roads = APIClient()
    auth_roads.force_authenticate(user=rewards_seed["auth_roads"])
    admin_client = APIClient()
    admin_client.force_authenticate(user=rewards_seed["admin"])

    # 16. RBAC checks: authority cannot access admin rewards or citizen wallet
    assert auth_roads.get("/api/admin/rewards/").status_code == 403
    assert auth_roads.patch("/api/admin/rewards/configuration/", {"points_per_valid_complaint": 99}, format="json").status_code == 403
    assert auth_roads.get("/api/rewards/wallet/").status_code == 403
    assert c1.get("/api/admin/rewards/").status_code == 403

    # Submit and verify complaint
    comp_res = _submit_complaint(c1, rewards_seed["pothole_cat"].id, "Suspicious pothole report")
    cid = comp_res.data["id"]
    v_res = auth_roads.post(
        f"/api/complaints/{cid}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert v_res.status_code == 200
    assert c1.get("/api/rewards/wallet/").data["available_points"] == 50

    # 8. Historical transactions are immutable
    tx = RewardTransaction.objects.get(complaint_id=cid, transaction_type="COMPLAINT_REWARD")
    tx.points = 999
    with pytest.raises(ValidationError):
        tx.save()
    with pytest.raises(ValidationError):
        tx.delete()

    # 18. Admin reverses reward for fraudulent complaint
    rev_res = admin_client.post(
        f"/api/admin/rewards/complaints/{cid}/reverse/",
        {"reason": "Submitted fabricated stock photo from another city."},
        format="json",
    )
    assert rev_res.status_code == 200
    assert rev_res.data["transaction_type"] == "REWARD_REVERSAL"
    assert rev_res.data["points"] == -50

    w_rev = c1.get("/api/rewards/wallet/").data
    assert w_rev["available_points"] == 0
    assert w_rev["total_reversed"] == 50
    assert w_rev["valid_complaints_count"] == 0

    comp = Complaint.objects.get(pk=cid)
    assert comp.reward_status == Complaint.RewardStatus.REVERSED
    assert comp.validity_status == Complaint.ValidityStatus.INVALID
    assert RewardAuditLog.objects.filter(action="REWARD_REVERSED", complaint=comp).exists()
    assert AdminAuditLog.objects.filter(action="REWARD_REVERSED", target_id=comp.reference_id).exists()
    assert ComplaintHistory.objects.filter(complaint=comp, action_type="REWARD_REVERSED").exists()

    # Suspicious activity endpoint flags the reversal
    susp_res = admin_client.get("/api/admin/rewards/suspicious/")
    assert susp_res.status_code == 200
    assert susp_res.data["count"] == 1
    assert susp_res.data["results"][0]["reversed_rewards"] == 1

    # Suspend citizen wallet -> future verified complaint awards 0 GP
    wallet = RewardWallet.objects.get(citizen=rewards_seed["citizen1"])
    susp_wallet = admin_client.post(
        f"/api/admin/rewards/wallets/{wallet.id}/suspend/",
        {"suspend": True, "reason": "Repeated fabricated submissions."},
        format="json",
    )
    assert susp_wallet.status_code == 200
    assert susp_wallet.data["is_suspended"] is True

    comp2 = _submit_complaint(c1, rewards_seed["pothole_cat"].id, "Another pothole while suspended")
    v2 = auth_roads.post(
        f"/api/complaints/{comp2.data['id']}/verify-validity/",
        {"action": "VERIFY_GENUINE"},
        format="json",
    )
    assert v2.status_code == 200
    assert v2.data["points_delta"] == 0
    assert v2.data["complaint"]["reward_status"] == "INELIGIBLE"
    assert c1.get("/api/rewards/wallet/").data["available_points"] == 0
