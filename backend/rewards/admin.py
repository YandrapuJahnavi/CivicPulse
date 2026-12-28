from django.contrib import admin
from .models import (
    RedemptionRequest,
    RewardAuditLog,
    RewardConfiguration,
    RewardTransaction,
    RewardWallet,
)


@admin.register(RewardConfiguration)
class RewardConfigurationAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "points_per_valid_complaint",
        "points_per_rupee",
        "minimum_redemption_points",
        "redemptions_enabled",
        "is_active",
        "updated_at",
    )


@admin.register(RewardWallet)
class RewardWalletAdmin(admin.ModelAdmin):
    list_display = (
        "citizen",
        "available_points",
        "total_earned",
        "reserved_points",
        "redeemed_points",
        "valid_complaints_count",
        "is_suspended",
    )
    list_filter = ("is_suspended",)
    search_fields = ("citizen__username", "citizen__email")


@admin.register(RewardTransaction)
class RewardTransactionAdmin(admin.ModelAdmin):
    list_display = (
        "transaction_id",
        "citizen",
        "transaction_type",
        "points",
        "balance_after",
        "status",
        "created_at",
    )
    list_filter = ("transaction_type", "status")
    search_fields = ("transaction_id", "citizen__username", "description")


@admin.register(RedemptionRequest)
class RedemptionRequestAdmin(admin.ModelAdmin):
    list_display = (
        "reference_id",
        "citizen",
        "points_redeemed",
        "monetary_amount",
        "status",
        "created_at",
    )
    list_filter = ("status", "payout_method")
    search_fields = ("reference_id", "citizen__username")


@admin.register(RewardAuditLog)
class RewardAuditLogAdmin(admin.ModelAdmin):
    list_display = ("action", "actor", "target_citizen", "complaint", "created_at")
    list_filter = ("action",)
