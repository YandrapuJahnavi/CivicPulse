from decimal import Decimal
from rest_framework import serializers
from .models import (
    RedemptionRequest,
    RewardAuditLog,
    RewardConfiguration,
    RewardTransaction,
    RewardWallet,
)
from .services import get_pending_points_summary


class RewardConfigurationSerializer(serializers.ModelSerializer):
    updated_by_username = serializers.CharField(source="updated_by.username", read_only=True)
    minimum_redemption_value = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )

    class Meta:
        model = RewardConfiguration
        fields = [
            "id",
            "points_per_valid_complaint",
            "duplicate_complaint_points",
            "invalid_complaint_points",
            "points_per_rupee",
            "minimum_redemption_points",
            "minimum_redemption_value",
            "redemptions_enabled",
            "payout_mechanism_approved",
            "payout_mechanism_name",
            "is_active",
            "updated_by_username",
            "updated_at",
        ]
        read_only_fields = ["id", "is_active", "updated_by_username", "updated_at"]

    def validate_duplicate_complaint_points(self, value):
        if value != 0:
            raise serializers.ValidationError("Duplicate complaints must award 0 Green Points.")
        return value

    def validate_invalid_complaint_points(self, value):
        if value != 0:
            raise serializers.ValidationError("Invalid complaints must award 0 Green Points.")
        return value


class RewardWalletSerializer(serializers.ModelSerializer):
    citizen_username = serializers.CharField(source="citizen.username", read_only=True)
    citizen_name = serializers.CharField(source="citizen.full_name", read_only=True)
    citizen_email = serializers.CharField(source="citizen.email", read_only=True)
    pending_points = serializers.SerializerMethodField()
    pending_complaints_count = serializers.SerializerMethodField()
    estimated_redeemable_value = serializers.SerializerMethodField()
    points_per_rupee = serializers.SerializerMethodField()
    minimum_redemption_points = serializers.SerializerMethodField()
    minimum_redemption_value = serializers.SerializerMethodField()
    redemptions_enabled = serializers.SerializerMethodField()
    can_redeem = serializers.SerializerMethodField()

    class Meta:
        model = RewardWallet
        fields = [
            "id",
            "citizen",
            "citizen_username",
            "citizen_name",
            "citizen_email",
            "total_earned",
            "available_points",
            "reserved_points",
            "redeemed_points",
            "total_reversed",
            "pending_points",
            "pending_complaints_count",
            "total_monetary_received",
            "valid_complaints_count",
            "estimated_redeemable_value",
            "points_per_rupee",
            "minimum_redemption_points",
            "minimum_redemption_value",
            "redemptions_enabled",
            "can_redeem",
            "is_suspended",
            "suspension_reason",
            "suspended_at",
            "updated_at",
        ]

    def _get_config(self) -> RewardConfiguration:
        cfg = self.context.get("config")
        if cfg is None:
            cfg = RewardConfiguration.get_active()
            self.context["config"] = cfg
        return cfg

    def _get_pending(self, obj):
        cache = self.context.setdefault("_pending_cache", {})
        if obj.citizen_id not in cache:
            cache[obj.citizen_id] = get_pending_points_summary(obj.citizen, self._get_config())
        return cache[obj.citizen_id]

    def get_pending_points(self, obj):
        return self._get_pending(obj)["pending_points"]

    def get_pending_complaints_count(self, obj):
        return self._get_pending(obj)["pending_complaints_count"]

    def get_estimated_redeemable_value(self, obj):
        cfg = self._get_config()
        val = cfg.calculate_monetary_value(max(0, obj.available_points))
        return f"{val:.2f}"

    def get_points_per_rupee(self, obj):
        return f"{self._get_config().points_per_rupee:.2f}"

    def get_minimum_redemption_points(self, obj):
        return self._get_config().minimum_redemption_points

    def get_minimum_redemption_value(self, obj):
        return f"{self._get_config().minimum_redemption_value:.2f}"

    def get_redemptions_enabled(self, obj):
        return self._get_config().redemptions_enabled

    def get_can_redeem(self, obj):
        cfg = self._get_config()
        return (
            not obj.is_suspended
            and cfg.redemptions_enabled
            and obj.available_points >= cfg.minimum_redemption_points
        )


class RewardTransactionSerializer(serializers.ModelSerializer):
    citizen_username = serializers.CharField(source="citizen.username", read_only=True)
    citizen_name = serializers.CharField(source="citizen.full_name", read_only=True)
    complaint_reference = serializers.CharField(
        source="complaint.reference_id", read_only=True
    )
    complaint_title = serializers.CharField(source="complaint.title", read_only=True)
    redemption_reference = serializers.CharField(
        source="redemption_request.reference_id", read_only=True
    )
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)

    class Meta:
        model = RewardTransaction
        fields = [
            "id",
            "transaction_id",
            "citizen",
            "citizen_username",
            "citizen_name",
            "complaint",
            "complaint_reference",
            "complaint_title",
            "redemption_request",
            "redemption_reference",
            "transaction_type",
            "points",
            "balance_after",
            "description",
            "status",
            "created_by_name",
            "created_at",
        ]


class RedemptionRequestCreateSerializer(serializers.Serializer):
    points = serializers.IntegerField(min_value=1)
    payout_method = serializers.ChoiceField(
        choices=RedemptionRequest.PayoutMethod.choices,
        default=RedemptionRequest.PayoutMethod.UPI_MANUAL,
    )
    citizen_note = serializers.CharField(required=False, allow_blank=True, max_length=250, default="")

    def validate_citizen_note(self, value):
        lowered = (value or "").lower()
        forbidden_tokens = ("upi pin", "password", "cvv", "atm pin", "mpin")
        if any(tok in lowered for tok in forbidden_tokens):
            raise serializers.ValidationError(
                "Never include passwords, UPI PINs, or sensitive banking credentials."
            )
        return value


class RedemptionRequestSerializer(serializers.ModelSerializer):
    citizen_username = serializers.CharField(source="citizen.username", read_only=True)
    citizen_name = serializers.CharField(source="citizen.full_name", read_only=True)
    citizen_email = serializers.CharField(source="citizen.email", read_only=True)
    reviewed_by_name = serializers.CharField(source="reviewed_by.full_name", read_only=True)
    paid_by_name = serializers.CharField(source="paid_by.full_name", read_only=True)
    payout_method_display = serializers.CharField(
        source="get_payout_method_display", read_only=True
    )

    class Meta:
        model = RedemptionRequest
        fields = [
            "id",
            "reference_id",
            "citizen",
            "citizen_username",
            "citizen_name",
            "citizen_email",
            "points_redeemed",
            "conversion_rate_snapshot",
            "monetary_amount",
            "payout_method",
            "payout_method_display",
            "citizen_note",
            "status",
            "reviewed_by_name",
            "reviewed_at",
            "rejection_reason",
            "admin_notes",
            "payment_reference",
            "paid_by_name",
            "paid_at",
            "created_at",
            "updated_at",
        ]


class RewardAuditLogSerializer(serializers.ModelSerializer):
    actor_username = serializers.CharField(source="actor.username", read_only=True)
    target_username = serializers.CharField(source="target_citizen.username", read_only=True)
    complaint_reference = serializers.CharField(
        source="complaint.reference_id", read_only=True
    )
    redemption_reference = serializers.CharField(
        source="redemption_request.reference_id", read_only=True
    )

    class Meta:
        model = RewardAuditLog
        fields = [
            "id",
            "actor",
            "actor_username",
            "target_citizen",
            "target_username",
            "complaint",
            "complaint_reference",
            "redemption_request",
            "redemption_reference",
            "action",
            "details",
            "created_at",
        ]
