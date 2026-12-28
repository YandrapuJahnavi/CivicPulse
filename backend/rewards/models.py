from decimal import Decimal
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone


class RewardConfiguration(models.Model):
    """Administrator-configurable Green Points earning and monetary redemption rules."""

    points_per_valid_complaint = models.PositiveIntegerField(
        default=50,
        validators=[MinValueValidator(1)],
        help_text="Green Points awarded for each verified genuine, non-duplicate complaint.",
    )
    duplicate_complaint_points = models.PositiveIntegerField(
        default=0,
        help_text="Points awarded for duplicate complaints (normally 0).",
    )
    invalid_complaint_points = models.PositiveIntegerField(
        default=0,
        help_text="Points awarded for invalid/spam complaints (normally 0).",
    )
    points_per_rupee = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("10.00"),
        validators=[MinValueValidator(Decimal("0.01"))],
        help_text="Number of Green Points equivalent to ₹1 (e.g., 10 GP = ₹1).",
    )
    minimum_redemption_points = models.PositiveIntegerField(
        default=1000,
        validators=[MinValueValidator(1)],
        help_text="Minimum Green Points required to submit a monetary redemption request.",
    )
    redemptions_enabled = models.BooleanField(
        default=True,
        help_text="Whether citizens can submit new monetary redemption requests.",
    )
    payout_mechanism_approved = models.BooleanField(
        default=True,
        help_text="Whether an administrator-reviewed payout mechanism is approved for marking payouts complete.",
    )
    payout_mechanism_name = models.CharField(
        max_length=150,
        default="Admin-Reviewed Municipal Disbursement (Manual UPI / Bank Transfer)",
    )
    is_active = models.BooleanField(default=True, db_index=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_config_updates",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-id"]
        verbose_name = "Reward Configuration"
        verbose_name_plural = "Reward Configurations"

    @classmethod
    def get_active(cls) -> "RewardConfiguration":
        config = cls.objects.filter(is_active=True).order_by("-id").first()
        if config is None:
            config = cls.objects.create()
        return config

    def calculate_monetary_value(self, points: int) -> Decimal:
        if points <= 0 or not self.points_per_rupee:
            return Decimal("0.00")
        return (Decimal(points) / self.points_per_rupee).quantize(Decimal("0.01"))

    @property
    def minimum_redemption_value(self) -> Decimal:
        return self.calculate_monetary_value(self.minimum_redemption_points)

    def __str__(self) -> str:
        return (
            f"RewardConfig({self.points_per_valid_complaint} GP/complaint, "
            f"{self.points_per_rupee} GP=₹1, min={self.minimum_redemption_points} GP)"
        )


class RewardWallet(models.Model):
    """Per-citizen Green Points wallet tracking balances, pending holds, and payouts."""

    citizen = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="reward_wallet",
    )
    total_earned = models.PositiveIntegerField(default=0)
    available_points = models.IntegerField(default=0)
    reserved_points = models.PositiveIntegerField(
        default=0,
        help_text="Points held in active PENDING/APPROVED/PROCESSING redemption requests.",
    )
    redeemed_points = models.PositiveIntegerField(
        default=0,
        help_text="Points permanently redeemed and marked PAID.",
    )
    total_reversed = models.PositiveIntegerField(default=0)
    total_monetary_received = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal("0.00"),
    )
    valid_complaints_count = models.PositiveIntegerField(default=0)
    is_suspended = models.BooleanField(default=False, db_index=True)
    suspension_reason = models.TextField(blank=True)
    suspended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="suspended_reward_wallets",
    )
    suspended_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-available_points", "-total_earned"]
        indexes = [
            models.Index(fields=["is_suspended", "-available_points"]),
        ]

    def __str__(self) -> str:
        return f"Wallet({self.citizen.username}: {self.available_points} GP)"


class RedemptionRequest(models.Model):
    """Controlled monetary redemption workflow reviewed and fulfilled by Super Administrators."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending Review"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"
        PROCESSING = "PROCESSING", "Processing Payout"
        PAID = "PAID", "Paid"

    class PayoutMethod(models.TextChoices):
        UPI_MANUAL = "UPI_MANUAL", "UPI Disbursement (Admin Reviewed)"
        BANK_TRANSFER_MANUAL = "BANK_TRANSFER_MANUAL", "Bank Transfer (Admin Reviewed)"
        MUNICIPAL_VOUCHER = "MUNICIPAL_VOUCHER", "Municipal Civic Credit Voucher"

    reference_id = models.CharField(
        max_length=32,
        unique=True,
        editable=False,
        db_index=True,
    )
    wallet = models.ForeignKey(
        RewardWallet,
        on_delete=models.CASCADE,
        related_name="redemption_requests",
    )
    citizen = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="redemption_requests",
    )
    points_redeemed = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    conversion_rate_snapshot = models.DecimalField(max_digits=10, decimal_places=2)
    monetary_amount = models.DecimalField(max_digits=12, decimal_places=2)
    payout_method = models.CharField(
        max_length=30,
        choices=PayoutMethod.choices,
        default=PayoutMethod.UPI_MANUAL,
    )
    citizen_note = models.CharField(
        max_length=250,
        blank=True,
        help_text="Non-sensitive citizen note (never store bank passwords, UPI PINs, or credentials).",
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reviewed_redemption_requests",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    rejection_reason = models.TextField(blank=True)
    admin_notes = models.TextField(blank=True)
    payment_reference = models.CharField(max_length=120, blank=True)
    paid_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="paid_redemption_requests",
    )
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["citizen", "status", "-created_at"]),
            models.Index(fields=["status", "-created_at"]),
        ]

    @classmethod
    def generate_reference_id(cls) -> str:
        year = timezone.now().year
        last = cls.objects.order_by("-id").first()
        next_num = (last.id + 1) if last else 1
        candidate = f"RED-{year}-{next_num:05d}"
        while cls.objects.filter(reference_id=candidate).exists():
            next_num += 1
            candidate = f"RED-{year}-{next_num:05d}"
        return candidate

    def __str__(self) -> str:
        return f"{self.reference_id} ({self.citizen.username}: {self.points_redeemed} GP -> ₹{self.monetary_amount})"


class RewardTransaction(models.Model):
    """
    Immutable append-only Green Points ledger.
    Historical transactions are never updated or deleted; corrections use new reversal/adjustment entries.
    """

    class TransactionType(models.TextChoices):
        COMPLAINT_REWARD = "COMPLAINT_REWARD", "Complaint Reward"
        REWARD_REDEMPTION = "REWARD_REDEMPTION", "Reward Redemption"
        ADMIN_ADJUSTMENT = "ADMIN_ADJUSTMENT", "Admin Adjustment"
        REWARD_REVERSAL = "REWARD_REVERSAL", "Reward Reversal"

    class Status(models.TextChoices):
        COMPLETED = "COMPLETED", "Completed"
        PENDING = "PENDING", "Pending"
        FAILED = "FAILED", "Failed"

    transaction_id = models.CharField(
        max_length=32,
        unique=True,
        editable=False,
        db_index=True,
    )
    wallet = models.ForeignKey(
        RewardWallet,
        on_delete=models.CASCADE,
        related_name="transactions",
    )
    citizen = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="reward_transactions",
    )
    complaint = models.ForeignKey(
        "complaints.Complaint",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_transactions",
    )
    # Enforces at DB level (TiDB/MySQL & SQLite compatible) that one complaint earns COMPLAINT_REWARD at most once.
    reward_source_complaint = models.OneToOneField(
        "complaints.Complaint",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_credit_transaction",
    )
    redemption_request = models.ForeignKey(
        RedemptionRequest,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="transactions",
    )
    transaction_type = models.CharField(
        max_length=30,
        choices=TransactionType.choices,
        db_index=True,
    )
    points = models.IntegerField(
        help_text="Positive for credits, negative for debits/reversals.",
    )
    balance_after = models.IntegerField()
    description = models.TextField()
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.COMPLETED,
        db_index=True,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_reward_transactions",
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["citizen", "transaction_type", "-created_at"]),
            models.Index(fields=["wallet", "-created_at"]),
        ]

    @classmethod
    def generate_transaction_id(cls) -> str:
        year = timezone.now().year
        last = cls.objects.order_by("-id").first()
        next_num = (last.id + 1) if last else 1
        candidate = f"TXN-{year}-{next_num:05d}"
        while cls.objects.filter(transaction_id=candidate).exists():
            next_num += 1
            candidate = f"TXN-{year}-{next_num:05d}"
        return candidate

    def save(self, *args, **kwargs):
        if self.pk is not None:
            raise ValidationError("Historical reward transactions are immutable and cannot be modified.")
        if not self.transaction_id:
            self.transaction_id = self.generate_transaction_id()
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("Historical reward transactions are immutable and cannot be deleted.")

    def __str__(self) -> str:
        sign = "+" if self.points >= 0 else ""
        return f"{self.transaction_id} ({self.transaction_type}: {sign}{self.points} GP)"


class RewardAuditLog(models.Model):
    """Comprehensive audit trail for all reward verifications, reversals, redemptions, and config changes."""

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_audit_actions",
    )
    target_citizen = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_audit_targets",
    )
    complaint = models.ForeignKey(
        "complaints.Complaint",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_audit_logs",
    )
    redemption_request = models.ForeignKey(
        RedemptionRequest,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reward_audit_logs",
    )
    action = models.CharField(max_length=80, db_index=True)
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.action} by {self.actor_id} at {self.created_at}"
