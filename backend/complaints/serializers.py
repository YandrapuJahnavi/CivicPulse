from decimal import Decimal
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from accounts.models import CustomUser
from config.validators import validate_uploaded_image
from departments.models import IssueCategory
from .models import (
    CaptureSession,
    Complaint,
    ComplaintHistory,
    ComplaintImage,
    ComplaintVerification,
    EscalationRecord,
    SLAConfiguration,
)
from .services.ai_service import analyze_complaint_text
from .services.geocoding_service import (
    inspect_image_capture_metadata,
    reverse_geocode_coordinates,
)
from .services.priority_engine import recalculate_and_save_priority
from .services.sla_service import assign_sla_deadline


class SLAConfigurationSerializer(serializers.ModelSerializer):
    updated_by_username = serializers.CharField(
        source="updated_by.username", read_only=True
    )

    class Meta:
        model = SLAConfiguration
        fields = [
            "id",
            "priority_level",
            "resolution_hours",
            "warning_threshold_percent",
            "duplicate_radius_meters",
            "auto_escalate",
            "is_active",
            "updated_by_username",
            "updated_at",
        ]
        read_only_fields = ["id", "priority_level", "updated_by_username", "updated_at"]


class ComplaintImageSerializer(serializers.ModelSerializer):
    uploaded_by_username = serializers.CharField(
        source="uploaded_by.username", read_only=True
    )
    captured_latitude = serializers.SerializerMethodField()
    captured_longitude = serializers.SerializerMethodField()
    gps_accuracy = serializers.SerializerMethodField()
    captured_at = serializers.SerializerMethodField()

    class Meta:
        model = ComplaintImage
        fields = [
            "id",
            "image",
            "image_type",
            "caption",
            "uploaded_by_username",
            "captured_latitude",
            "captured_longitude",
            "gps_accuracy",
            "captured_at",
            "created_at",
        ]

    def _can_view_telemetry(self, obj) -> bool:
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return False
        user = request.user
        return bool(
            user.id == obj.complaint.citizen_id
            or user.role in (CustomUser.Role.AUTHORITY, CustomUser.Role.ADMIN)
            or user.is_superuser
        )

    def get_captured_latitude(self, obj):
        if not self._can_view_telemetry(obj) or obj.captured_latitude is None:
            return None
        return str(obj.captured_latitude)

    def get_captured_longitude(self, obj):
        if not self._can_view_telemetry(obj) or obj.captured_longitude is None:
            return None
        return str(obj.captured_longitude)

    def get_gps_accuracy(self, obj):
        if not self._can_view_telemetry(obj):
            return None
        return obj.gps_accuracy

    def get_captured_at(self, obj):
        if not self._can_view_telemetry(obj) or not obj.captured_at:
            return None
        return obj.captured_at.isoformat()


class ComplaintVerificationSerializer(serializers.ModelSerializer):
    citizen_name = serializers.CharField(source="citizen.full_name", read_only=True)
    citizen_username = serializers.CharField(source="citizen.username", read_only=True)

    class Meta:
        model = ComplaintVerification
        fields = [
            "id",
            "citizen",
            "citizen_name",
            "citizen_username",
            "verification_type",
            "comment",
            "evidence_image",
            "created_at",
        ]
        read_only_fields = ["id", "citizen", "created_at"]


class ComplaintHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(
        source="changed_by.full_name", read_only=True
    )
    changed_by_role = serializers.CharField(source="changed_by.role", read_only=True)

    class Meta:
        model = ComplaintHistory
        fields = [
            "id",
            "previous_status",
            "new_status",
            "action_type",
            "note",
            "metadata",
            "changed_by_name",
            "changed_by_role",
            "created_at",
        ]


class EscalationRecordSerializer(serializers.ModelSerializer):
    escalated_to_name = serializers.CharField(
        source="escalated_to.full_name", read_only=True
    )

    class Meta:
        model = EscalationRecord
        fields = [
            "id",
            "stage",
            "reason",
            "escalated_to",
            "escalated_to_name",
            "resolved",
            "created_at",
        ]


class ComplaintListSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source="category.name", read_only=True)
    department_name = serializers.CharField(source="department.name", read_only=True)
    citizen_name = serializers.CharField(source="citizen.full_name", read_only=True)
    assigned_authority_name = serializers.CharField(
        source="assigned_authority.full_name", read_only=True
    )
    validity_verified_by_name = serializers.CharField(
        source="validity_verified_by.full_name", read_only=True
    )
    effective_priority_level = serializers.CharField(read_only=True)
    linked_reports_count = serializers.IntegerField(read_only=True)
    verifications_count = serializers.IntegerField(read_only=True)
    duplicate_of_reference = serializers.CharField(
        source="duplicate_of.reference_id", read_only=True
    )
    is_overdue = serializers.SerializerMethodField()

    class Meta:
        model = Complaint
        fields = [
            "id",
            "reference_id",
            "title",
            "description",
            "category",
            "category_name",
            "department",
            "department_name",
            "citizen",
            "citizen_name",
            "assigned_authority",
            "assigned_authority_name",
            "latitude",
            "longitude",
            "address",
            "ward",
            "location_type",
            "near_sensitive_zone",
            "primary_image",
            "priority_score",
            "priority_level",
            "effective_priority_level",
            "is_priority_overridden",
            "override_priority_level",
            "status",
            "sla_deadline",
            "is_overdue",
            "duplicate_of",
            "duplicate_of_reference",
            "linked_reports_count",
            "verifications_count",
            "citizen_verification_status",
            "validity_status",
            "reward_status",
            "validity_verified_by",
            "validity_verified_by_name",
            "validity_verified_at",
            "location_verification_status",
            "suggested_address",
            "ai_analysis_source",
            "created_at",
            "updated_at",
        ]

    def get_is_overdue(self, obj):
        return obj.compute_is_overdue()


class ComplaintDetailSerializer(ComplaintListSerializer):
    images = ComplaintImageSerializer(many=True, read_only=True)
    verifications = ComplaintVerificationSerializer(many=True, read_only=True)
    history = ComplaintHistorySerializer(many=True, read_only=True)
    escalations = EscalationRecordSerializer(many=True, read_only=True)
    user_has_verified = serializers.SerializerMethodField()
    linked_duplicates_list = serializers.SerializerMethodField()
    reward_points_awarded = serializers.SerializerMethodField()
    reward_transaction_id = serializers.SerializerMethodField()
    photo_latitude = serializers.SerializerMethodField()
    photo_longitude = serializers.SerializerMethodField()
    gps_accuracy = serializers.SerializerMethodField()
    photo_captured_at = serializers.SerializerMethodField()
    capture_session_id = serializers.SerializerMethodField()

    class Meta(ComplaintListSerializer.Meta):
        fields = ComplaintListSerializer.Meta.fields + [
            "severity_score",
            "safety_risk_score",
            "exposure_score",
            "community_score",
            "age_score",
            "priority_explanation",
            "override_reason",
            "overridden_at",
            "ai_summary",
            "ai_raw_recommendation",
            "resolution_description",
            "resolution_image",
            "resolved_at",
            "closed_at",
            "citizen_feedback",
            "authority_response",
            "validity_notes",
            "reward_points_awarded",
            "reward_transaction_id",
            "photo_latitude",
            "photo_longitude",
            "gps_accuracy",
            "photo_captured_at",
            "capture_session_id",
            "images",
            "verifications",
            "history",
            "escalations",
            "user_has_verified",
            "linked_duplicates_list",
        ]

    def get_user_has_verified(self, obj):
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return False
        return obj.verifications.filter(citizen=request.user).exists()

    def get_linked_duplicates_list(self, obj):
        return [
            {
                "id": dup.id,
                "reference_id": dup.reference_id,
                "title": dup.title,
                "citizen_name": dup.citizen.full_name,
                "created_at": dup.created_at.isoformat(),
            }
            for dup in obj.linked_duplicates.select_related("citizen").all()[:20]
        ]

    def get_reward_points_awarded(self, obj):
        tx = getattr(obj, "reward_credit_transaction", None)
        return tx.points if tx else 0

    def get_reward_transaction_id(self, obj):
        tx = getattr(obj, "reward_credit_transaction", None)
        return tx.transaction_id if tx else None

    def _can_view_capture_telemetry(self, obj) -> bool:
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return False
        user = request.user
        return bool(
            user.id == obj.citizen_id
            or user.role in (CustomUser.Role.AUTHORITY, CustomUser.Role.ADMIN)
            or user.is_superuser
        )

    def get_photo_latitude(self, obj):
        if not self._can_view_capture_telemetry(obj) or obj.photo_latitude is None:
            return None
        return str(obj.photo_latitude)

    def get_photo_longitude(self, obj):
        if not self._can_view_capture_telemetry(obj) or obj.photo_longitude is None:
            return None
        return str(obj.photo_longitude)

    def get_gps_accuracy(self, obj):
        if not self._can_view_capture_telemetry(obj):
            return None
        return obj.gps_accuracy

    def get_photo_captured_at(self, obj):
        if not self._can_view_capture_telemetry(obj) or not obj.photo_captured_at:
            return None
        return obj.photo_captured_at.isoformat()

    def get_capture_session_id(self, obj):
        if not self._can_view_capture_telemetry(obj):
            return None
        return obj.capture_session_id or None


class ComplaintCreateSerializer(serializers.ModelSerializer):
    uploaded_images = serializers.ListField(
        child=serializers.ImageField(validators=[validate_uploaded_image]),
        required=False,
        write_only=True,
    )
    latitude = serializers.DecimalField(max_digits=9, decimal_places=6, required=False)
    longitude = serializers.DecimalField(max_digits=9, decimal_places=6, required=False)
    address = serializers.CharField(max_length=300, required=False, allow_blank=True)
    photo_latitude = serializers.DecimalField(
        max_digits=9, decimal_places=6, required=False, allow_null=True
    )
    photo_longitude = serializers.DecimalField(
        max_digits=9, decimal_places=6, required=False, allow_null=True
    )
    gps_accuracy = serializers.FloatField(required=False, allow_null=True, min_value=0.0)
    photo_captured_at = serializers.DateTimeField(required=False, allow_null=True)
    capture_session_id = serializers.CharField(
        required=False, allow_blank=True, max_length=64, default=""
    )
    suggested_address = serializers.CharField(
        required=False, allow_blank=True, max_length=300, default=""
    )
    manually_adjusted = serializers.BooleanField(required=False, default=False, write_only=True)
    require_gps_photo = serializers.BooleanField(required=False, default=False, write_only=True)

    class Meta:
        model = Complaint
        fields = [
            "id",
            "reference_id",
            "title",
            "description",
            "category",
            "latitude",
            "longitude",
            "address",
            "suggested_address",
            "ward",
            "location_type",
            "near_sensitive_zone",
            "primary_image",
            "uploaded_images",
            "duplicate_of",
            "photo_latitude",
            "photo_longitude",
            "gps_accuracy",
            "photo_captured_at",
            "capture_session_id",
            "manually_adjusted",
            "require_gps_photo",
        ]
        read_only_fields = ["id", "reference_id"]

    def validate_latitude(self, value):
        if value is not None and (value < Decimal("-90") or value > Decimal("90")):
            raise serializers.ValidationError("Latitude must be between -90 and 90.")
        return value

    def validate_longitude(self, value):
        if value is not None and (value < Decimal("-180") or value > Decimal("180")):
            raise serializers.ValidationError("Longitude must be between -180 and 180.")
        return value

    def validate_photo_latitude(self, value):
        if value is not None and (value < Decimal("-90") or value > Decimal("90")):
            raise serializers.ValidationError("Photo latitude must be between -90 and 90.")
        return value

    def validate_photo_longitude(self, value):
        if value is not None and (value < Decimal("-180") or value > Decimal("180")):
            raise serializers.ValidationError("Photo longitude must be between -180 and 180.")
        return value

    def validate_gps_accuracy(self, value):
        if value is not None and (value < 0 or value > 50000):
            raise serializers.ValidationError("GPS accuracy must be between 0 and 50,000 meters.")
        return value

    def validate_category(self, value):
        if not value.is_active:
            raise serializers.ValidationError("Selected category is inactive.")
        return value

    def validate_duplicate_of(self, value):
        if value and value.status == Complaint.Status.CLOSED:
            raise serializers.ValidationError("Cannot link to an already closed complaint.")
        if value and value.duplicate_of_id:
            return value.duplicate_of
        return value

    def validate(self, attrs):
        has_photo_coords = (
            attrs.get("photo_latitude") is not None or attrs.get("photo_longitude") is not None
        )
        require_gps = attrs.get("require_gps_photo", False)
        session_id = (attrs.get("capture_session_id") or "").strip()
        has_image = bool(attrs.get("primary_image") or attrs.get("uploaded_images"))

        if require_gps or session_id or has_photo_coords:
            if attrs.get("photo_latitude") is None or attrs.get("photo_longitude") is None:
                raise serializers.ValidationError(
                    {"photo_latitude": "Both photo_latitude and photo_longitude are required for GPS-verified photo capture."}
                )
            if not has_image:
                raise serializers.ValidationError(
                    {"primary_image": "A supporting photograph captured at the civic issue location is required."}
                )
            # Authoritative location is always the photo capture coordinates
            attrs["latitude"] = attrs["photo_latitude"]
            attrs["longitude"] = attrs["photo_longitude"]
        else:
            if attrs.get("latitude") is None or attrs.get("longitude") is None:
                raise serializers.ValidationError(
                    {"latitude": "Latitude and longitude are required."}
                )
            if not (attrs.get("address") or "").strip():
                raise serializers.ValidationError({"address": "Address is required."})

        if session_id:
            request = self.context["request"]
            session = CaptureSession.objects.filter(
                session_id=session_id,
                citizen=request.user,
            ).first()
            if not session:
                raise serializers.ValidationError(
                    {"capture_session_id": "Invalid capture session for this user."}
                )
            if session.is_used:
                raise serializers.ValidationError(
                    {"capture_session_id": "This capture session has already been used."}
                )
            if session.expires_at < timezone.now():
                raise serializers.ValidationError(
                    {"capture_session_id": "Capture session expired. Please recapture the photo."}
                )
            attrs["_capture_session_obj"] = session

        return attrs

    def _generate_reference_id(self) -> str:
        year = timezone.now().year
        last = Complaint.objects.order_by("-id").first()
        next_num = (last.id + 1) if last else 1
        candidate = f"CP-{year}-{next_num:05d}"
        while Complaint.objects.filter(reference_id=candidate).exists():
            next_num += 1
            candidate = f"CP-{year}-{next_num:05d}"
        return candidate

    @transaction.atomic
    def create(self, validated_data):
        uploaded_images = validated_data.pop("uploaded_images", [])
        manually_adjusted = validated_data.pop("manually_adjusted", False)
        validated_data.pop("require_gps_photo", None)
        capture_session = validated_data.pop("_capture_session_obj", None)

        request = self.context["request"]
        category: IssueCategory = validated_data["category"]
        is_duplicate = validated_data.get("duplicate_of") is not None

        photo_lat = validated_data.get("photo_latitude")
        photo_lng = validated_data.get("photo_longitude")
        gps_accuracy = validated_data.get("gps_accuracy")
        photo_captured_at = validated_data.get("photo_captured_at")

        if photo_lat is not None and photo_lng is not None:
            validated_data["latitude"] = photo_lat
            validated_data["longitude"] = photo_lng
            if not photo_captured_at:
                photo_captured_at = timezone.now()
                validated_data["photo_captured_at"] = photo_captured_at

            if not (validated_data.get("address") or "").strip():
                geo = reverse_geocode_coordinates(float(photo_lat), float(photo_lng))
                validated_data["address"] = geo["display_name"][:300]
                if not validated_data.get("ward") and geo.get("short_label"):
                    validated_data["ward"] = geo["short_label"][:100]

            if manually_adjusted:
                verification_status = Complaint.LocationVerificationStatus.MANUALLY_ADJUSTED
            elif gps_accuracy is not None and float(gps_accuracy) > 30.0:
                verification_status = Complaint.LocationVerificationStatus.LOW_ACCURACY_CAPTURE
            else:
                verification_status = Complaint.LocationVerificationStatus.VERIFIED_AT_CAPTURE
        else:
            verification_status = Complaint.LocationVerificationStatus.UNVERIFIED_LEGACY

        complaint = Complaint(
            **validated_data,
            citizen=request.user,
            department=category.department,
            reference_id=self._generate_reference_id(),
            status=Complaint.Status.REPORTED,
            location_verification_status=verification_status,
            validity_status=(
                Complaint.ValidityStatus.DUPLICATE
                if is_duplicate
                else Complaint.ValidityStatus.PENDING
            ),
            reward_status=(
                Complaint.RewardStatus.INELIGIBLE
                if is_duplicate
                else Complaint.RewardStatus.PENDING_VERIFICATION
            ),
        )

        # AI / rule-engine summary & metadata
        analysis = analyze_complaint_text(complaint.title, complaint.description)
        complaint.ai_summary = analysis["summary"]
        complaint.ai_analysis_source = analysis["analysis_source"]
        complaint.ai_raw_recommendation = analysis

        # Compute 5-factor explainable priority
        recalculate_and_save_priority(complaint)
        complaint.save()

        # Assign SLA deadline using created_at & effective priority
        assign_sla_deadline(complaint)
        complaint.save(update_fields=["sla_deadline", "is_overdue"])

        # Mark capture session used and record server receipt time
        if capture_session:
            now = timezone.now()
            capture_session.is_used = True
            capture_session.used_at = now
            capture_session.server_received_at = now
            capture_session.save(update_fields=["is_used", "used_at", "server_received_at"])

        # Attach primary and gallery images with capture telemetry
        primary_for_exif = complaint.primary_image or (uploaded_images[0] if uploaded_images else None)
        exif_report = inspect_image_capture_metadata(
            primary_for_exif,
            float(photo_lat) if photo_lat is not None else None,
            float(photo_lng) if photo_lng is not None else None,
            photo_captured_at,
        )

        if complaint.primary_image:
            ComplaintImage.objects.create(
                complaint=complaint,
                image=complaint.primary_image,
                image_type=ComplaintImage.ImageType.REPORT,
                uploaded_by=request.user,
                caption="GPS-captured primary report image"
                if photo_lat is not None
                else "Primary report image",
                captured_latitude=photo_lat,
                captured_longitude=photo_lng,
                gps_accuracy=gps_accuracy,
                captured_at=photo_captured_at,
            )
        for idx, img in enumerate(uploaded_images):
            if not complaint.primary_image and idx == 0:
                complaint.primary_image = img
                complaint.save(update_fields=["primary_image"])
            ComplaintImage.objects.create(
                complaint=complaint,
                image=img,
                image_type=ComplaintImage.ImageType.REPORT,
                uploaded_by=request.user,
                caption=(
                    f"GPS-captured evidence {idx + 1}"
                    if photo_lat is not None and idx == 0
                    else f"Supporting evidence {idx + 1}"
                ),
                captured_latitude=photo_lat if idx == 0 else None,
                captured_longitude=photo_lng if idx == 0 else None,
                gps_accuracy=gps_accuracy if idx == 0 else None,
                captured_at=photo_captured_at if idx == 0 else None,
            )

        # Initial lifecycle history entry
        ComplaintHistory.objects.create(
            complaint=complaint,
            changed_by=request.user,
            previous_status="",
            new_status=complaint.status,
            action_type="CREATED",
            note=(
                f"Complaint submitted under '{category.name}' "
                f"(Priority: {complaint.effective_priority_level}, Score: {complaint.priority_score}, "
                f"Location status: {complaint.get_location_verification_status_display()})."
            ),
            metadata={
                "priority_score": complaint.priority_score,
                "location_verification_status": complaint.location_verification_status,
                "gps_accuracy": gps_accuracy,
                "exif_check": exif_report,
            },
        )

        # If linked as duplicate of an existing complaint, update parent priority & log
        if complaint.duplicate_of:
            parent = complaint.duplicate_of
            recalculate_and_save_priority(parent)
            parent.save(
                update_fields=[
                    "priority_score",
                    "priority_level",
                    "exposure_score",
                    "community_score",
                    "priority_explanation",
                    "updated_at",
                ]
            )
            ComplaintHistory.objects.create(
                complaint=parent,
                changed_by=request.user,
                previous_status=parent.status,
                new_status=parent.status,
                action_type="DUPLICATE_LINKED",
                note=f"Linked duplicate report {complaint.reference_id} submitted by {request.user.username}.",
            )

        return complaint


class ComplaintStatusUpdateSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Complaint.Status.choices)
    note = serializers.CharField(required=False, allow_blank=True, default="")
    resolution_description = serializers.CharField(required=False, allow_blank=True, default="")
    resolution_image = serializers.ImageField(
        required=False,
        allow_null=True,
        validators=[validate_uploaded_image],
    )

    ALLOWED_TRANSITIONS = {
        Complaint.Status.REPORTED: {
            Complaint.Status.UNDER_REVIEW,
            Complaint.Status.ASSIGNED,
            Complaint.Status.IN_PROGRESS,
        },
        Complaint.Status.UNDER_REVIEW: {
            Complaint.Status.ASSIGNED,
            Complaint.Status.IN_PROGRESS,
            Complaint.Status.RESOLVED_PENDING_CONFIRMATION,
        },
        Complaint.Status.ASSIGNED: {
            Complaint.Status.IN_PROGRESS,
            Complaint.Status.RESOLVED_PENDING_CONFIRMATION,
        },
        Complaint.Status.IN_PROGRESS: {
            Complaint.Status.RESOLVED_PENDING_CONFIRMATION,
        },
        Complaint.Status.REOPENED: {
            Complaint.Status.UNDER_REVIEW,
            Complaint.Status.ASSIGNED,
            Complaint.Status.IN_PROGRESS,
            Complaint.Status.RESOLVED_PENDING_CONFIRMATION,
        },
    }

    def validate(self, attrs):
        complaint: Complaint = self.context["complaint"]
        new_status = attrs["status"]

        if new_status == Complaint.Status.CLOSED:
            raise serializers.ValidationError(
                {"status": "Complaints can only be closed after citizen resolution confirmation."}
            )
        if new_status == complaint.status:
            raise serializers.ValidationError({"status": "Complaint is already in this status."})

        allowed = self.ALLOWED_TRANSITIONS.get(complaint.status, set())
        if new_status not in allowed:
            raise serializers.ValidationError(
                {"status": f"Cannot transition from {complaint.status} to {new_status}."}
            )

        if new_status == Complaint.Status.RESOLVED_PENDING_CONFIRMATION:
            desc = (attrs.get("resolution_description") or "").strip()
            if len(desc) < 10:
                raise serializers.ValidationError(
                    {
                        "resolution_description": (
                            "A detailed resolution description (at least 10 characters) "
                            "is required when marking an issue resolved."
                        )
                    }
                )
        return attrs


class ComplaintAssignSerializer(serializers.Serializer):
    authority_id = serializers.IntegerField()
    note = serializers.CharField(required=False, allow_blank=True, default="")


class ComplaintVerifySerializer(serializers.Serializer):
    verification_type = serializers.ChoiceField(
        choices=ComplaintVerification.VerificationType.choices
    )
    comment = serializers.CharField(required=False, allow_blank=True, default="")
    evidence_image = serializers.ImageField(
        required=False,
        allow_null=True,
        validators=[validate_uploaded_image],
    )


class ResolutionConfirmSerializer(serializers.Serializer):
    feedback = serializers.CharField(required=False, allow_blank=True, default="")


class ResolutionReopenSerializer(serializers.Serializer):
    reason = serializers.CharField(min_length=10)


class PriorityOverrideSerializer(serializers.Serializer):
    priority_level = serializers.ChoiceField(choices=Complaint.PriorityLevel.choices)
    reason = serializers.CharField(min_length=10)


class AuthorityResponseSerializer(serializers.Serializer):
    response = serializers.CharField(min_length=5)


class ComplaintValidityVerifySerializer(serializers.Serializer):
    ACTION_CHOICES = (
        ("VERIFY_GENUINE", "Verify Genuine Complaint"),
        ("MARK_INVALID", "Mark as Invalid"),
        ("MARK_DUPLICATE", "Mark as Duplicate"),
    )
    action = serializers.ChoiceField(choices=ACTION_CHOICES)
    note = serializers.CharField(required=False, allow_blank=True, default="")
    duplicate_of_id = serializers.IntegerField(required=False, allow_null=True)
