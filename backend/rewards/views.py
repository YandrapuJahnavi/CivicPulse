from django.db.models import Sum
from django.shortcuts import get_object_or_404
from rest_framework import generics, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AdminAuditLog
from accounts.permissions import IsCitizen, IsSuperAdmin
from .models import (
    RedemptionRequest,
    RewardAuditLog,
    RewardConfiguration,
    RewardTransaction,
    RewardWallet,
)
from .serializers import (
    RedemptionRequestCreateSerializer,
    RedemptionRequestSerializer,
    RewardAuditLogSerializer,
    RewardConfigurationSerializer,
    RewardTransactionSerializer,
    RewardWalletSerializer,
)
from .services import (
    approve_redemption_request,
    detect_suspicious_reward_activity,
    get_or_create_citizen_wallet,
    mark_processing_redemption_request,
    mark_redemption_paid,
    reject_redemption_request,
    reverse_complaint_reward_by_admin,
    submit_redemption_request,
    toggle_wallet_suspension,
)


class CitizenWalletView(APIView):
    """Retrieve the authenticated citizen's own Green Points wallet."""

    permission_classes = [IsCitizen]

    def get(self, request):
        wallet = get_or_create_citizen_wallet(request.user)
        config = RewardConfiguration.get_active()
        serializer = RewardWalletSerializer(wallet, context={"config": config})
        return Response(serializer.data)


class CitizenRewardHistoryView(generics.ListAPIView):
    """Paginated immutable ledger history for the authenticated citizen only."""

    permission_classes = [IsCitizen]
    serializer_class = RewardTransactionSerializer
    filterset_fields = ["transaction_type", "status"]
    search_fields = ["transaction_id", "description", "complaint__reference_id"]

    def get_queryset(self):
        return (
            RewardTransaction.objects.filter(citizen=self.request.user)
            .select_related("complaint", "redemption_request", "created_by")
            .order_by("-created_at", "-id")
        )


class RewardConfigurationPublicView(APIView):
    """Read current Green Points earning and monetary conversion rules."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        config = RewardConfiguration.get_active()
        return Response(RewardConfigurationSerializer(config).data)


class CitizenRedeemPointsView(APIView):
    """Submit a monetary redemption request from the citizen's available Green Points."""

    permission_classes = [IsCitizen]

    def post(self, request):
        serializer = RedemptionRequestCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        req = submit_redemption_request(
            citizen=request.user,
            points=serializer.validated_data["points"],
            payout_method=serializer.validated_data["payout_method"],
            citizen_note=serializer.validated_data.get("citizen_note", ""),
        )
        return Response(
            RedemptionRequestSerializer(req).data,
            status=status.HTTP_201_CREATED,
        )


class CitizenRedemptionListView(generics.ListAPIView):
    """List the authenticated citizen's own redemption requests."""

    permission_classes = [IsCitizen]
    serializer_class = RedemptionRequestSerializer
    filterset_fields = ["status"]

    def get_queryset(self):
        return (
            RedemptionRequest.objects.filter(citizen=self.request.user)
            .select_related("reviewed_by", "paid_by")
            .order_by("-created_at", "-id")
        )


# ---------------------------------------------------------------------------
# Super Administrator Reward Management Endpoints (Strictly IsSuperAdmin)
# ---------------------------------------------------------------------------


class AdminRewardsOverviewView(generics.ListAPIView):
    """Admin overview metrics + paginated list of all citizen Green Points wallets."""

    permission_classes = [IsSuperAdmin]
    serializer_class = RewardWalletSerializer
    filterset_fields = ["is_suspended"]
    search_fields = ["citizen__username", "citizen__email", "citizen__first_name", "citizen__last_name"]

    def get_queryset(self):
        return RewardWallet.objects.select_related("citizen").order_by(
            "-available_points", "-total_earned"
        )

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        config = RewardConfiguration.get_active()
        serializer = self.get_serializer(
            page if page is not None else queryset,
            many=True,
            context={"config": config},
        )

        wallet_agg = RewardWallet.objects.aggregate(
            total_issued=Sum("total_earned"),
            total_redeemed=Sum("redeemed_points"),
            total_reserved=Sum("reserved_points"),
            total_reversed=Sum("total_reversed"),
            total_paid_amount=Sum("total_monetary_received"),
            total_valid_complaints=Sum("valid_complaints_count"),
        )
        summary = {
            "total_points_issued": wallet_agg["total_issued"] or 0,
            "total_points_redeemed": wallet_agg["total_redeemed"] or 0,
            "total_points_reserved": wallet_agg["total_reserved"] or 0,
            "total_points_reversed": wallet_agg["total_reversed"] or 0,
            "total_monetary_paid": f"{(wallet_agg['total_paid_amount'] or 0):.2f}",
            "total_valid_complaints": wallet_agg["total_valid_complaints"] or 0,
            "total_wallets": RewardWallet.objects.count(),
            "suspended_wallets": RewardWallet.objects.filter(is_suspended=True).count(),
            "pending_redemptions_count": RedemptionRequest.objects.filter(
                status=RedemptionRequest.Status.PENDING
            ).count(),
            "approved_redemptions_count": RedemptionRequest.objects.filter(
                status__in=[
                    RedemptionRequest.Status.APPROVED,
                    RedemptionRequest.Status.PROCESSING,
                ]
            ).count(),
        }

        if page is not None:
            paginated = self.get_paginated_response(serializer.data)
            paginated.data["summary"] = summary
            paginated.data["configuration"] = RewardConfigurationSerializer(config).data
            return paginated

        return Response(
            {
                "summary": summary,
                "configuration": RewardConfigurationSerializer(config).data,
                "results": serializer.data,
            }
        )


class AdminRewardConfigurationView(APIView):
    """Retrieve or update Green Points configuration with immutable audit logging."""

    permission_classes = [IsSuperAdmin]

    def get(self, request):
        config = RewardConfiguration.get_active()
        return Response(RewardConfigurationSerializer(config).data)

    def patch(self, request):
        config = RewardConfiguration.get_active()
        old_snapshot = {
            "points_per_valid_complaint": config.points_per_valid_complaint,
            "points_per_rupee": str(config.points_per_rupee),
            "minimum_redemption_points": config.minimum_redemption_points,
            "redemptions_enabled": config.redemptions_enabled,
            "payout_mechanism_approved": config.payout_mechanism_approved,
        }
        serializer = RewardConfigurationSerializer(config, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = serializer.save(updated_by=request.user)

        details = {
            "before": old_snapshot,
            "after": {
                "points_per_valid_complaint": updated.points_per_valid_complaint,
                "points_per_rupee": str(updated.points_per_rupee),
                "minimum_redemption_points": updated.minimum_redemption_points,
                "redemptions_enabled": updated.redemptions_enabled,
                "payout_mechanism_approved": updated.payout_mechanism_approved,
            },
        }
        RewardAuditLog.objects.create(
            actor=request.user,
            action="CONFIG_UPDATED",
            details=details,
        )
        AdminAuditLog.objects.create(
            actor=request.user,
            action="REWARD_CONFIG_UPDATED",
            target_type="RewardConfiguration",
            target_id=str(updated.id),
            details=details,
        )
        return Response(RewardConfigurationSerializer(updated).data)


class AdminRewardTransactionsView(generics.ListAPIView):
    """Read-only view of all reward ledger transactions across the platform."""

    permission_classes = [IsSuperAdmin]
    serializer_class = RewardTransactionSerializer
    filterset_fields = ["transaction_type", "status", "citizen"]
    search_fields = [
        "transaction_id",
        "citizen__username",
        "citizen__email",
        "description",
        "complaint__reference_id",
    ]

    def get_queryset(self):
        return RewardTransaction.objects.select_related(
            "citizen", "complaint", "redemption_request", "created_by"
        ).order_by("-created_at", "-id")


class AdminRedemptionListView(generics.ListAPIView):
    """List all citizen monetary redemption requests for admin review."""

    permission_classes = [IsSuperAdmin]
    serializer_class = RedemptionRequestSerializer
    filterset_fields = ["status", "payout_method", "citizen"]
    search_fields = ["reference_id", "citizen__username", "citizen__email", "payment_reference"]

    def get_queryset(self):
        return RedemptionRequest.objects.select_related(
            "citizen", "reviewed_by", "paid_by"
        ).order_by("-created_at", "-id")


class AdminRedemptionApproveView(APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        req = approve_redemption_request(
            redemption_id=pk,
            actor=request.user,
            admin_notes=request.data.get("admin_notes", ""),
        )
        return Response(RedemptionRequestSerializer(req).data)


class AdminRedemptionProcessingView(APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        req = mark_processing_redemption_request(
            redemption_id=pk,
            actor=request.user,
            admin_notes=request.data.get("admin_notes", ""),
        )
        return Response(RedemptionRequestSerializer(req).data)


class AdminRedemptionRejectView(APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        req = reject_redemption_request(
            redemption_id=pk,
            actor=request.user,
            reason=request.data.get("reason", ""),
            admin_notes=request.data.get("admin_notes", ""),
        )
        return Response(RedemptionRequestSerializer(req).data)


class AdminRedemptionMarkPaidView(APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        req = mark_redemption_paid(
            redemption_id=pk,
            actor=request.user,
            payment_reference=request.data.get("payment_reference", ""),
            admin_notes=request.data.get("admin_notes", ""),
        )
        return Response(RedemptionRequestSerializer(req).data)


class AdminWalletSuspendView(APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        suspend = bool(request.data.get("suspend", True))
        wallet = toggle_wallet_suspension(
            wallet_id=pk,
            actor=request.user,
            suspend=suspend,
            reason=request.data.get("reason", ""),
        )
        return Response(RewardWalletSerializer(wallet).data)


class AdminReverseComplaintRewardView(APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        tx = reverse_complaint_reward_by_admin(
            complaint_id=pk,
            actor=request.user,
            reason=request.data.get("reason", ""),
        )
        return Response(RewardTransactionSerializer(tx).data)


class AdminRewardAuditLogView(generics.ListAPIView):
    permission_classes = [IsSuperAdmin]
    serializer_class = RewardAuditLogSerializer
    filterset_fields = ["action", "target_citizen"]

    def get_queryset(self):
        return RewardAuditLog.objects.select_related(
            "actor", "target_citizen", "complaint", "redemption_request"
        ).order_by("-created_at", "-id")


class AdminSuspiciousActivityView(APIView):
    permission_classes = [IsSuperAdmin]

    def get(self, request):
        flags = detect_suspicious_reward_activity()
        return Response({"count": len(flags), "results": flags})
