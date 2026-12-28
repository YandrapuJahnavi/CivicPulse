from datetime import timedelta
from decimal import Decimal
from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from accounts.models import AdminAuditLog, CustomUser
from complaints.models import Complaint, ComplaintHistory
from notifications.models import Notification
from .models import (
    RedemptionRequest,
    RewardAuditLog,
    RewardConfiguration,
    RewardTransaction,
    RewardWallet,
)


def get_or_create_citizen_wallet(user: CustomUser) -> RewardWallet:
    wallet, _ = RewardWallet.objects.get_or_create(citizen=user)
    return wallet


def get_pending_points_summary(user: CustomUser, config: RewardConfiguration | None = None) -> dict:
    config = config or RewardConfiguration.get_active()
    wallet = RewardWallet.objects.filter(citizen=user).first()
    if wallet and wallet.is_suspended:
        return {"pending_complaints_count": 0, "pending_points": 0}

    pending_count = Complaint.objects.filter(
        citizen=user,
        duplicate_of__isnull=True,
        validity_status=Complaint.ValidityStatus.PENDING,
        reward_status=Complaint.RewardStatus.PENDING_VERIFICATION,
    ).count()
    return {
        "pending_complaints_count": pending_count,
        "pending_points": pending_count * config.points_per_valid_complaint,
    }


def _reverse_complaint_reward_locked(
    complaint: Complaint,
    actor: CustomUser,
    reason: str,
    new_validity_status: str,
) -> RewardTransaction:
    orig_tx = RewardTransaction.objects.filter(
        reward_source_complaint=complaint,
        transaction_type=RewardTransaction.TransactionType.COMPLAINT_REWARD,
    ).first()
    if not orig_tx:
        raise ValidationError("Original complaint reward transaction could not be located.")

    wallet, _ = RewardWallet.objects.select_for_update().get_or_create(citizen=complaint.citizen)
    pts = orig_tx.points
    wallet.available_points -= pts
    wallet.total_reversed += pts
    wallet.valid_complaints_count = max(0, wallet.valid_complaints_count - 1)
    wallet.save(
        update_fields=[
            "available_points",
            "total_reversed",
            "valid_complaints_count",
            "updated_at",
        ]
    )

    reversal_tx = RewardTransaction.objects.create(
        wallet=wallet,
        citizen=complaint.citizen,
        complaint=complaint,
        redemption_request=None,
        transaction_type=RewardTransaction.TransactionType.REWARD_REVERSAL,
        points=-pts,
        balance_after=wallet.available_points,
        description=f"Reward reversal for {complaint.reference_id}: {reason}",
        status=RewardTransaction.Status.COMPLETED,
        created_by=actor,
    )

    complaint.validity_status = new_validity_status
    complaint.reward_status = Complaint.RewardStatus.REVERSED
    complaint.validity_verified_by = actor
    complaint.validity_verified_at = timezone.now()
    complaint.validity_notes = reason
    complaint.save(
        update_fields=[
            "validity_status",
            "reward_status",
            "validity_verified_by",
            "validity_verified_at",
            "validity_notes",
            "duplicate_of",
            "updated_at",
        ]
    )

    ComplaintHistory.objects.create(
        complaint=complaint,
        changed_by=actor,
        previous_status=complaint.status,
        new_status=complaint.status,
        action_type="REWARD_REVERSED",
        note=f"Reversed {pts} GP by {actor.full_name}. Reason: {reason}",
        metadata={
            "points_reversed": pts,
            "transaction_id": reversal_tx.transaction_id,
            "validity_status": new_validity_status,
        },
    )
    RewardAuditLog.objects.create(
        actor=actor,
        target_citizen=complaint.citizen,
        complaint=complaint,
        action="REWARD_REVERSED",
        details={
            "points_reversed": pts,
            "transaction_id": reversal_tx.transaction_id,
            "new_validity_status": new_validity_status,
            "reason": reason,
        },
    )
    Notification.objects.create(
        recipient=complaint.citizen,
        complaint=complaint,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title=f"Green Points Reversed: {complaint.reference_id}",
        message=(
            f"{pts} Green Points previously awarded for complaint {complaint.reference_id} "
            f"were reversed ({reversal_tx.transaction_id}). Reason: {reason}"
        ),
    )
    return reversal_tx


@transaction.atomic
def verify_complaint_validity(
    *,
    complaint_id: int,
    actor: CustomUser,
    action: str,
    note: str = "",
    duplicate_of_id: int | None = None,
) -> tuple[Complaint, RewardTransaction | None]:
    complaint = (
        Complaint.objects.select_for_update()
        .select_related("citizen", "department", "category")
        .filter(pk=complaint_id)
        .first()
    )
    if not complaint:
        raise ValidationError("Complaint not found.")

    if not (
        actor.role in (CustomUser.Role.AUTHORITY, CustomUser.Role.ADMIN)
        or actor.is_superuser
    ):
        raise PermissionDenied("Only authorized municipal authorities or administrators can verify complaints.")

    if actor.role == CustomUser.Role.AUTHORITY:
        if complaint.department_id != actor.department_id and complaint.assigned_authority_id != actor.id:
            raise PermissionDenied("You are not authorized to verify complaints outside your department.")

    if complaint.citizen_id == actor.id:
        raise PermissionDenied("You cannot verify the validity of your own complaint.")

    clean_note = (note or "").strip()

    if action == "VERIFY_GENUINE":
        if complaint.duplicate_of_id is not None or complaint.validity_status == Complaint.ValidityStatus.DUPLICATE:
            raise ValidationError("Duplicate complaints earn 0 GP and cannot be verified for rewards.")
        if complaint.reward_status == Complaint.RewardStatus.CREDITED or RewardTransaction.objects.filter(
            reward_source_complaint=complaint
        ).exists():
            raise ValidationError("Green Points have already been awarded for this complaint.")
        if complaint.reward_status == Complaint.RewardStatus.REVERSED:
            raise ValidationError("This complaint's reward was previously reversed and cannot be re-credited automatically.")

        complaint.validity_status = Complaint.ValidityStatus.VERIFIED_GENUINE
        complaint.validity_verified_by = actor
        complaint.validity_verified_at = timezone.now()
        complaint.validity_notes = clean_note

        if complaint.citizen.role != CustomUser.Role.CITIZEN:
            complaint.reward_status = Complaint.RewardStatus.INELIGIBLE
            complaint.save(
                update_fields=[
                    "validity_status",
                    "reward_status",
                    "validity_verified_by",
                    "validity_verified_at",
                    "validity_notes",
                    "updated_at",
                ]
            )
            ComplaintHistory.objects.create(
                complaint=complaint,
                changed_by=actor,
                previous_status=complaint.status,
                new_status=complaint.status,
                action_type="VALIDITY_VERIFIED",
                note=f"Complaint verified genuine by {actor.full_name} (submitter is non-citizen; 0 GP).",
            )
            return complaint, None

        wallet, _ = RewardWallet.objects.select_for_update().get_or_create(citizen=complaint.citizen)
        if wallet.is_suspended:
            complaint.reward_status = Complaint.RewardStatus.INELIGIBLE
            complaint.save(
                update_fields=[
                    "validity_status",
                    "reward_status",
                    "validity_verified_by",
                    "validity_verified_at",
                    "validity_notes",
                    "updated_at",
                ]
            )
            ComplaintHistory.objects.create(
                complaint=complaint,
                changed_by=actor,
                previous_status=complaint.status,
                new_status=complaint.status,
                action_type="VALIDITY_VERIFIED",
                note=f"Verified genuine by {actor.full_name}; 0 GP credited because citizen wallet is suspended.",
            )
            RewardAuditLog.objects.create(
                actor=actor,
                target_citizen=complaint.citizen,
                complaint=complaint,
                action="REWARD_SKIPPED_SUSPENDED",
                details={"reason": wallet.suspension_reason},
            )
            Notification.objects.create(
                recipient=complaint.citizen,
                complaint=complaint,
                notification_type=Notification.NotificationType.REWARD_UPDATE,
                title=f"Complaint Verified (Rewards Suspended): {complaint.reference_id}",
                message=(
                    f"Your complaint {complaint.reference_id} was verified genuine, "
                    "but Green Points were not credited because your reward eligibility is currently suspended."
                ),
            )
            return complaint, None

        config = RewardConfiguration.get_active()
        pts = config.points_per_valid_complaint

        wallet.available_points += pts
        wallet.total_earned += pts
        wallet.valid_complaints_count += 1
        wallet.save(
            update_fields=[
                "available_points",
                "total_earned",
                "valid_complaints_count",
                "updated_at",
            ]
        )

        try:
            tx = RewardTransaction.objects.create(
                wallet=wallet,
                citizen=complaint.citizen,
                complaint=complaint,
                reward_source_complaint=complaint,
                transaction_type=RewardTransaction.TransactionType.COMPLAINT_REWARD,
                points=pts,
                balance_after=wallet.available_points,
                description=(
                    f"Verified genuine civic complaint {complaint.reference_id}: {complaint.title}"
                ),
                status=RewardTransaction.Status.COMPLETED,
                created_by=actor,
            )
        except IntegrityError:
            raise ValidationError("Green Points have already been credited for this complaint.")

        complaint.reward_status = Complaint.RewardStatus.CREDITED
        complaint.save(
            update_fields=[
                "validity_status",
                "reward_status",
                "validity_verified_by",
                "validity_verified_at",
                "validity_notes",
                "updated_at",
            ]
        )

        ComplaintHistory.objects.create(
            complaint=complaint,
            changed_by=actor,
            previous_status=complaint.status,
            new_status=complaint.status,
            action_type="VALIDITY_VERIFIED",
            note=(
                f"Verified as genuine civic issue by {actor.full_name}. "
                f"Credited +{pts} Green Points ({tx.transaction_id})."
                + (f" Note: {clean_note}" if clean_note else "")
            ),
            metadata={"points_credited": pts, "transaction_id": tx.transaction_id},
        )
        RewardAuditLog.objects.create(
            actor=actor,
            target_citizen=complaint.citizen,
            complaint=complaint,
            action="COMPLAINT_VERIFIED_GENUINE",
            details={
                "points_credited": pts,
                "transaction_id": tx.transaction_id,
                "note": clean_note,
            },
        )
        Notification.objects.create(
            recipient=complaint.citizen,
            complaint=complaint,
            notification_type=Notification.NotificationType.REWARD_CREDITED,
            title=f"Earned {pts} Green Points: {complaint.reference_id}",
            message=(
                f"Congratulations! Your complaint {complaint.reference_id} has been verified. "
                f"You earned {pts} Green Points for helping improve your neighbourhood."
            ),
        )
        return complaint, tx

    if action == "MARK_INVALID":
        if len(clean_note) < 5:
            raise ValidationError(
                "Please provide an explanation (at least 5 characters) when marking a complaint invalid."
            )
        if complaint.reward_status == Complaint.RewardStatus.CREDITED:
            tx = _reverse_complaint_reward_locked(
                complaint=complaint,
                actor=actor,
                reason=clean_note,
                new_validity_status=Complaint.ValidityStatus.INVALID,
            )
            return complaint, tx

        complaint.validity_status = Complaint.ValidityStatus.INVALID
        complaint.reward_status = Complaint.RewardStatus.INELIGIBLE
        complaint.validity_verified_by = actor
        complaint.validity_verified_at = timezone.now()
        complaint.validity_notes = clean_note
        complaint.save(
            update_fields=[
                "validity_status",
                "reward_status",
                "validity_verified_by",
                "validity_verified_at",
                "validity_notes",
                "updated_at",
            ]
        )
        ComplaintHistory.objects.create(
            complaint=complaint,
            changed_by=actor,
            previous_status=complaint.status,
            new_status=complaint.status,
            action_type="MARKED_INVALID",
            note=f"Marked invalid/fabricated (0 GP) by {actor.full_name}: {clean_note}",
        )
        RewardAuditLog.objects.create(
            actor=actor,
            target_citizen=complaint.citizen,
            complaint=complaint,
            action="COMPLAINT_MARKED_INVALID",
            details={"reason": clean_note},
        )
        Notification.objects.create(
            recipient=complaint.citizen,
            complaint=complaint,
            notification_type=Notification.NotificationType.REWARD_UPDATE,
            title=f"Complaint Marked Invalid: {complaint.reference_id}",
            message=(
                f"Your complaint {complaint.reference_id} was marked invalid during authority review "
                f"and earned 0 Green Points. Reason: {clean_note}"
            ),
        )
        return complaint, None

    if action == "MARK_DUPLICATE":
        if duplicate_of_id:
            parent = Complaint.objects.filter(pk=duplicate_of_id).first()
            if not parent:
                raise ValidationError("Referenced parent complaint was not found.")
            if parent.id == complaint.id:
                raise ValidationError("A complaint cannot be marked as a duplicate of itself.")
            if parent.duplicate_of_id:
                parent = parent.duplicate_of
            complaint.duplicate_of = parent

        reason_text = clean_note or "Confirmed duplicate of an existing civic complaint."
        if complaint.reward_status == Complaint.RewardStatus.CREDITED:
            tx = _reverse_complaint_reward_locked(
                complaint=complaint,
                actor=actor,
                reason=reason_text,
                new_validity_status=Complaint.ValidityStatus.DUPLICATE,
            )
            return complaint, tx

        complaint.validity_status = Complaint.ValidityStatus.DUPLICATE
        complaint.reward_status = Complaint.RewardStatus.INELIGIBLE
        complaint.validity_verified_by = actor
        complaint.validity_verified_at = timezone.now()
        complaint.validity_notes = reason_text
        complaint.save(
            update_fields=[
                "duplicate_of",
                "validity_status",
                "reward_status",
                "validity_verified_by",
                "validity_verified_at",
                "validity_notes",
                "updated_at",
            ]
        )
        ComplaintHistory.objects.create(
            complaint=complaint,
            changed_by=actor,
            previous_status=complaint.status,
            new_status=complaint.status,
            action_type="MARKED_DUPLICATE",
            note=f"Marked as duplicate (0 GP) by {actor.full_name}: {reason_text}",
        )
        RewardAuditLog.objects.create(
            actor=actor,
            target_citizen=complaint.citizen,
            complaint=complaint,
            action="COMPLAINT_MARKED_DUPLICATE",
            details={
                "duplicate_of": complaint.duplicate_of.reference_id if complaint.duplicate_of else None,
                "reason": reason_text,
            },
        )
        Notification.objects.create(
            recipient=complaint.citizen,
            complaint=complaint,
            notification_type=Notification.NotificationType.REWARD_UPDATE,
            title=f"Duplicate Complaint (0 GP): {complaint.reference_id}",
            message=(
                f"Your complaint {complaint.reference_id} was marked as a duplicate report "
                "and is ineligible for Green Points (0 GP)."
            ),
        )
        return complaint, None

    raise ValidationError("Unsupported verification action.")


@transaction.atomic
def reverse_complaint_reward_by_admin(
    *,
    complaint_id: int,
    actor: CustomUser,
    reason: str,
) -> RewardTransaction:
    clean_reason = (reason or "").strip()
    if len(clean_reason) < 5:
        raise ValidationError("A reversal reason of at least 5 characters is required.")

    complaint = (
        Complaint.objects.select_for_update()
        .select_related("citizen")
        .filter(pk=complaint_id)
        .first()
    )
    if not complaint:
        raise ValidationError("Complaint not found.")
    if complaint.reward_status != Complaint.RewardStatus.CREDITED:
        raise ValidationError("Only complaints with a credited reward can be reversed.")

    tx = _reverse_complaint_reward_locked(
        complaint=complaint,
        actor=actor,
        reason=clean_reason,
        new_validity_status=Complaint.ValidityStatus.INVALID,
    )
    AdminAuditLog.objects.create(
        actor=actor,
        action="REWARD_REVERSED",
        target_type="Complaint",
        target_id=complaint.reference_id,
        details={
            "citizen": complaint.citizen.username,
            "transaction_id": tx.transaction_id,
            "points": abs(tx.points),
            "reason": clean_reason,
        },
    )
    return tx


@transaction.atomic
def submit_redemption_request(
    *,
    citizen: CustomUser,
    points: int,
    payout_method: str,
    citizen_note: str = "",
) -> RedemptionRequest:
    if citizen.role != CustomUser.Role.CITIZEN:
        raise PermissionDenied("Only citizen accounts can redeem Green Points.")

    wallet, _ = RewardWallet.objects.select_for_update().get_or_create(citizen=citizen)
    if wallet.is_suspended:
        raise ValidationError(
            "Your reward eligibility is currently suspended. Monetary redemptions are disabled."
        )

    config = RewardConfiguration.get_active()
    if not config.redemptions_enabled:
        raise ValidationError("Monetary redemptions are currently paused by the administrator.")

    if points <= 0:
        raise ValidationError("Points to redeem must be greater than zero.")
    if points < config.minimum_redemption_points:
        raise ValidationError(
            f"Minimum redemption threshold is {config.minimum_redemption_points} GP "
            f"(₹{config.minimum_redemption_value})."
        )
    if points > wallet.available_points:
        raise ValidationError(
            f"Insufficient available Green Points. Available balance: {wallet.available_points} GP."
        )

    monetary_amount = config.calculate_monetary_value(points)
    if monetary_amount <= Decimal("0.00"):
        raise ValidationError("Calculated monetary reward must be greater than ₹0.00.")

    wallet.available_points -= points
    wallet.reserved_points += points
    wallet.save(update_fields=["available_points", "reserved_points", "updated_at"])

    req = RedemptionRequest.objects.create(
        reference_id=RedemptionRequest.generate_reference_id(),
        wallet=wallet,
        citizen=citizen,
        points_redeemed=points,
        conversion_rate_snapshot=config.points_per_rupee,
        monetary_amount=monetary_amount,
        payout_method=payout_method,
        citizen_note=(citizen_note or "").strip()[:250],
        status=RedemptionRequest.Status.PENDING,
    )

    RewardTransaction.objects.create(
        wallet=wallet,
        citizen=citizen,
        redemption_request=req,
        transaction_type=RewardTransaction.TransactionType.REWARD_REDEMPTION,
        points=-points,
        balance_after=wallet.available_points,
        description=(
            f"Redemption request {req.reference_id} submitted for ₹{monetary_amount} "
            f"({req.get_payout_method_display()})."
        ),
        status=RewardTransaction.Status.COMPLETED,
        created_by=citizen,
    )

    RewardAuditLog.objects.create(
        actor=citizen,
        target_citizen=citizen,
        redemption_request=req,
        action="REDEMPTION_REQUESTED",
        details={
            "reference_id": req.reference_id,
            "points": points,
            "monetary_amount": str(monetary_amount),
            "payout_method": payout_method,
        },
    )
    Notification.objects.create(
        recipient=citizen,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title=f"Redemption Request Submitted: {req.reference_id}",
        message=(
            f"Your request to redeem {points} GP (₹{monetary_amount}) has been submitted "
            "for administrator review."
        ),
    )
    return req


@transaction.atomic
def approve_redemption_request(
    *,
    redemption_id: int,
    actor: CustomUser,
    admin_notes: str = "",
) -> RedemptionRequest:
    req = RedemptionRequest.objects.select_for_update().filter(pk=redemption_id).first()
    if not req:
        raise ValidationError("Redemption request not found.")
    if req.status != RedemptionRequest.Status.PENDING:
        raise ValidationError(f"Cannot approve a redemption request with status '{req.status}'.")

    req.status = RedemptionRequest.Status.APPROVED
    req.reviewed_by = actor
    req.reviewed_at = timezone.now()
    if admin_notes.strip():
        req.admin_notes = admin_notes.strip()
    req.save(
        update_fields=["status", "reviewed_by", "reviewed_at", "admin_notes", "updated_at"]
    )

    RewardAuditLog.objects.create(
        actor=actor,
        target_citizen=req.citizen,
        redemption_request=req,
        action="REDEMPTION_APPROVED",
        details={"reference_id": req.reference_id, "admin_notes": req.admin_notes},
    )
    AdminAuditLog.objects.create(
        actor=actor,
        action="REDEMPTION_APPROVED",
        target_type="RedemptionRequest",
        target_id=req.reference_id,
        details={"points": req.points_redeemed, "monetary_amount": str(req.monetary_amount)},
    )
    Notification.objects.create(
        recipient=req.citizen,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title=f"Redemption Approved: {req.reference_id}",
        message=(
            f"Your redemption request {req.reference_id} for {req.points_redeemed} GP "
            f"(₹{req.monetary_amount}) has been approved for payout processing."
        ),
    )
    return req


@transaction.atomic
def mark_processing_redemption_request(
    *,
    redemption_id: int,
    actor: CustomUser,
    admin_notes: str = "",
) -> RedemptionRequest:
    req = RedemptionRequest.objects.select_for_update().filter(pk=redemption_id).first()
    if not req:
        raise ValidationError("Redemption request not found.")
    if req.status != RedemptionRequest.Status.APPROVED:
        raise ValidationError("Only APPROVED redemption requests can be moved to PROCESSING.")

    req.status = RedemptionRequest.Status.PROCESSING
    if admin_notes.strip():
        req.admin_notes = admin_notes.strip()
    req.save(update_fields=["status", "admin_notes", "updated_at"])

    RewardAuditLog.objects.create(
        actor=actor,
        target_citizen=req.citizen,
        redemption_request=req,
        action="REDEMPTION_PROCESSING",
        details={"reference_id": req.reference_id},
    )
    Notification.objects.create(
        recipient=req.citizen,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title=f"Redemption Processing: {req.reference_id}",
        message=f"Your monetary payout for {req.reference_id} (₹{req.monetary_amount}) is now being processed.",
    )
    return req


@transaction.atomic
def reject_redemption_request(
    *,
    redemption_id: int,
    actor: CustomUser,
    reason: str,
    admin_notes: str = "",
) -> RedemptionRequest:
    clean_reason = (reason or "").strip()
    if len(clean_reason) < 5:
        raise ValidationError("A rejection reason of at least 5 characters is required.")

    req = RedemptionRequest.objects.select_for_update().filter(pk=redemption_id).first()
    if not req:
        raise ValidationError("Redemption request not found.")
    if req.status not in (
        RedemptionRequest.Status.PENDING,
        RedemptionRequest.Status.APPROVED,
        RedemptionRequest.Status.PROCESSING,
    ):
        raise ValidationError(f"Cannot reject a redemption request with status '{req.status}'.")

    wallet = RewardWallet.objects.select_for_update().get(pk=req.wallet_id)
    wallet.reserved_points = max(0, wallet.reserved_points - req.points_redeemed)
    wallet.available_points += req.points_redeemed
    wallet.save(update_fields=["reserved_points", "available_points", "updated_at"])

    req.status = RedemptionRequest.Status.REJECTED
    req.reviewed_by = actor
    req.reviewed_at = timezone.now()
    req.rejection_reason = clean_reason
    if admin_notes.strip():
        req.admin_notes = admin_notes.strip()
    req.save(
        update_fields=[
            "status",
            "reviewed_by",
            "reviewed_at",
            "rejection_reason",
            "admin_notes",
            "updated_at",
        ]
    )

    refund_tx = RewardTransaction.objects.create(
        wallet=wallet,
        citizen=req.citizen,
        redemption_request=req,
        transaction_type=RewardTransaction.TransactionType.ADMIN_ADJUSTMENT,
        points=req.points_redeemed,
        balance_after=wallet.available_points,
        description=(
            f"Points restored for rejected redemption {req.reference_id}. Reason: {clean_reason}"
        ),
        status=RewardTransaction.Status.COMPLETED,
        created_by=actor,
    )

    RewardAuditLog.objects.create(
        actor=actor,
        target_citizen=req.citizen,
        redemption_request=req,
        action="REDEMPTION_REJECTED",
        details={
            "reference_id": req.reference_id,
            "reason": clean_reason,
            "refund_transaction_id": refund_tx.transaction_id,
        },
    )
    AdminAuditLog.objects.create(
        actor=actor,
        action="REDEMPTION_REJECTED",
        target_type="RedemptionRequest",
        target_id=req.reference_id,
        details={"reason": clean_reason, "points_restored": req.points_redeemed},
    )
    Notification.objects.create(
        recipient=req.citizen,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title=f"Redemption Rejected: {req.reference_id}",
        message=(
            f"Your redemption request {req.reference_id} was rejected. "
            f"{req.points_redeemed} GP were restored to your wallet. Reason: {clean_reason}"
        ),
    )
    return req


@transaction.atomic
def mark_redemption_paid(
    *,
    redemption_id: int,
    actor: CustomUser,
    payment_reference: str = "",
    admin_notes: str = "",
) -> RedemptionRequest:
    config = RewardConfiguration.get_active()
    if not config.payout_mechanism_approved:
        raise ValidationError(
            "Monetary payouts cannot be completed until an approved payment mechanism is enabled in Reward Configuration."
        )

    req = RedemptionRequest.objects.select_for_update().filter(pk=redemption_id).first()
    if not req:
        raise ValidationError("Redemption request not found.")
    if req.status not in (
        RedemptionRequest.Status.APPROVED,
        RedemptionRequest.Status.PROCESSING,
    ):
        raise ValidationError(
            "Redemption request must be APPROVED or PROCESSING before marking it PAID."
        )

    wallet = RewardWallet.objects.select_for_update().get(pk=req.wallet_id)
    wallet.reserved_points = max(0, wallet.reserved_points - req.points_redeemed)
    wallet.redeemed_points += req.points_redeemed
    wallet.total_monetary_received += req.monetary_amount
    wallet.save(
        update_fields=[
            "reserved_points",
            "redeemed_points",
            "total_monetary_received",
            "updated_at",
        ]
    )

    req.status = RedemptionRequest.Status.PAID
    req.paid_by = actor
    req.paid_at = timezone.now()
    req.payment_reference = (payment_reference or "").strip()[:120]
    if admin_notes.strip():
        req.admin_notes = admin_notes.strip()
    req.save(
        update_fields=[
            "status",
            "paid_by",
            "paid_at",
            "payment_reference",
            "admin_notes",
            "updated_at",
        ]
    )

    RewardAuditLog.objects.create(
        actor=actor,
        target_citizen=req.citizen,
        redemption_request=req,
        action="REDEMPTION_PAID",
        details={
            "reference_id": req.reference_id,
            "monetary_amount": str(req.monetary_amount),
            "payment_reference": req.payment_reference,
        },
    )
    AdminAuditLog.objects.create(
        actor=actor,
        action="REDEMPTION_PAID",
        target_type="RedemptionRequest",
        target_id=req.reference_id,
        details={
            "points": req.points_redeemed,
            "monetary_amount": str(req.monetary_amount),
            "payment_reference": req.payment_reference,
        },
    )
    Notification.objects.create(
        recipient=req.citizen,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title=f"Monetary Reward Paid: {req.reference_id}",
        message=(
            f"Your monetary reward of ₹{req.monetary_amount} for redemption {req.reference_id} "
            "has been marked as PAID."
            + (f" Reference: {req.payment_reference}." if req.payment_reference else "")
        ),
    )
    return req


@transaction.atomic
def toggle_wallet_suspension(
    *,
    wallet_id: int,
    actor: CustomUser,
    suspend: bool,
    reason: str = "",
) -> RewardWallet:
    wallet = RewardWallet.objects.select_for_update().select_related("citizen").filter(pk=wallet_id).first()
    if not wallet:
        raise ValidationError("Reward wallet not found.")

    clean_reason = (reason or "").strip()
    if suspend and len(clean_reason) < 5:
        raise ValidationError("Please provide a suspension justification (at least 5 characters).")

    wallet.is_suspended = suspend
    if suspend:
        wallet.suspension_reason = clean_reason
        wallet.suspended_by = actor
        wallet.suspended_at = timezone.now()
        action = "WALLET_SUSPENDED"
    else:
        wallet.suspension_reason = ""
        wallet.suspended_by = None
        wallet.suspended_at = None
        action = "WALLET_UNSUSPENDED"

    wallet.save(
        update_fields=[
            "is_suspended",
            "suspension_reason",
            "suspended_by",
            "suspended_at",
            "updated_at",
        ]
    )

    RewardAuditLog.objects.create(
        actor=actor,
        target_citizen=wallet.citizen,
        action=action,
        details={"reason": clean_reason},
    )
    AdminAuditLog.objects.create(
        actor=actor,
        action=action,
        target_type="RewardWallet",
        target_id=str(wallet.id),
        details={"citizen": wallet.citizen.username, "reason": clean_reason},
    )
    Notification.objects.create(
        recipient=wallet.citizen,
        notification_type=Notification.NotificationType.REWARD_UPDATE,
        title="Green Points Eligibility Suspended" if suspend else "Green Points Eligibility Restored",
        message=(
            f"Your Green Points reward eligibility has been suspended. Reason: {clean_reason}"
            if suspend
            else "Your Green Points reward eligibility has been restored by an administrator."
        ),
    )
    return wallet


def detect_suspicious_reward_activity() -> list[dict]:
    """Identify accounts exhibiting abnormal invalid, duplicate, reversal, or high-frequency complaint patterns."""
    cutoff_24h = timezone.now() - timedelta(hours=24)
    citizens = (
        CustomUser.objects.filter(role=CustomUser.Role.CITIZEN)
        .select_related("reward_wallet")
        .annotate(
            total_reports=Count("submitted_complaints", distinct=True),
            invalid_reports=Count(
                "submitted_complaints",
                filter=Q(submitted_complaints__validity_status=Complaint.ValidityStatus.INVALID),
                distinct=True,
            ),
            duplicate_reports=Count(
                "submitted_complaints",
                filter=Q(submitted_complaints__validity_status=Complaint.ValidityStatus.DUPLICATE),
                distinct=True,
            ),
            reversed_rewards=Count(
                "submitted_complaints",
                filter=Q(submitted_complaints__reward_status=Complaint.RewardStatus.REVERSED),
                distinct=True,
            ),
            recent_24h_reports=Count(
                "submitted_complaints",
                filter=Q(submitted_complaints__created_at__gte=cutoff_24h),
                distinct=True,
            ),
        )
    )

    flags = []
    for c in citizens:
        wallet = getattr(c, "reward_wallet", None)
        reasons = []
        if c.reversed_rewards > 0:
            reasons.append(f"{c.reversed_rewards} reward reversal(s)")
        if c.invalid_reports >= 2:
            reasons.append(f"{c.invalid_reports} invalid/fabricated report(s)")
        if c.duplicate_reports >= 3:
            reasons.append(f"{c.duplicate_reports} duplicate report(s)")
        if c.recent_24h_reports >= 5:
            reasons.append(f"{c.recent_24h_reports} submissions in last 24h")
        if wallet and wallet.is_suspended:
            reasons.append("Wallet suspended")

        if reasons:
            flags.append(
                {
                    "citizen_id": c.id,
                    "username": c.username,
                    "full_name": c.full_name,
                    "email": c.email,
                    "wallet_id": wallet.id if wallet else None,
                    "available_points": wallet.available_points if wallet else 0,
                    "is_suspended": wallet.is_suspended if wallet else False,
                    "total_reports": c.total_reports,
                    "invalid_reports": c.invalid_reports,
                    "duplicate_reports": c.duplicate_reports,
                    "reversed_rewards": c.reversed_rewards,
                    "recent_24h_reports": c.recent_24h_reports,
                    "risk_reasons": reasons,
                }
            )
    flags.sort(key=lambda item: (item["reversed_rewards"], item["invalid_reports"], item["duplicate_reports"]), reverse=True)
    return flags
