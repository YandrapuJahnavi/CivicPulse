from django.urls import path
from .views import (
    AdminRedemptionApproveView,
    AdminRedemptionListView,
    AdminRedemptionMarkPaidView,
    AdminRedemptionProcessingView,
    AdminRedemptionRejectView,
    AdminReverseComplaintRewardView,
    AdminRewardAuditLogView,
    AdminRewardConfigurationView,
    AdminRewardsOverviewView,
    AdminRewardTransactionsView,
    AdminSuspiciousActivityView,
    AdminWalletSuspendView,
    CitizenRedeemPointsView,
    CitizenRedemptionListView,
    CitizenRewardHistoryView,
    CitizenWalletView,
    RewardConfigurationPublicView,
)

urlpatterns = [
    # Citizen Reward Endpoints
    path("rewards/wallet/", CitizenWalletView.as_view(), name="rewards-wallet"),
    path("rewards/history/", CitizenRewardHistoryView.as_view(), name="rewards-history"),
    path("rewards/configuration/", RewardConfigurationPublicView.as_view(), name="rewards-config"),
    path("rewards/redeem/", CitizenRedeemPointsView.as_view(), name="rewards-redeem"),
    path("rewards/redemptions/", CitizenRedemptionListView.as_view(), name="rewards-redemptions"),
    # Admin Reward Management Endpoints
    path("admin/rewards/", AdminRewardsOverviewView.as_view(), name="admin-rewards-overview"),
    path("admin/rewards/configuration/", AdminRewardConfigurationView.as_view(), name="admin-rewards-config"),
    path("admin/rewards/transactions/", AdminRewardTransactionsView.as_view(), name="admin-rewards-transactions"),
    path("admin/rewards/redemptions/", AdminRedemptionListView.as_view(), name="admin-rewards-redemptions"),
    path("admin/rewards/redemptions/<int:pk>/approve/", AdminRedemptionApproveView.as_view(), name="admin-redemption-approve"),
    path("admin/rewards/redemptions/<int:pk>/mark-processing/", AdminRedemptionProcessingView.as_view(), name="admin-redemption-processing"),
    path("admin/rewards/redemptions/<int:pk>/reject/", AdminRedemptionRejectView.as_view(), name="admin-redemption-reject"),
    path("admin/rewards/redemptions/<int:pk>/mark-paid/", AdminRedemptionMarkPaidView.as_view(), name="admin-redemption-mark-paid"),
    path("admin/rewards/wallets/<int:pk>/suspend/", AdminWalletSuspendView.as_view(), name="admin-wallet-suspend"),
    path("admin/rewards/complaints/<int:pk>/reverse/", AdminReverseComplaintRewardView.as_view(), name="admin-reverse-complaint-reward"),
    path("admin/rewards/audit-logs/", AdminRewardAuditLogView.as_view(), name="admin-rewards-audit-logs"),
    path("admin/rewards/suspicious/", AdminSuspiciousActivityView.as_view(), name="admin-rewards-suspicious"),
]
