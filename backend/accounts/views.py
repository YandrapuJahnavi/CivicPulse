from rest_framework import generics, status, viewsets
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken
from .models import AdminAuditLog, CustomUser
from .permissions import IsAuthorityOrAdmin, IsSuperAdmin
from .serializers import (
    AdminAuditLogSerializer,
    AdminUserManageSerializer,
    LoginSerializer,
    RegisterSerializer,
    UserBriefSerializer,
    UserProfileUpdateSerializer,
)


class RegisterView(generics.CreateAPIView):
    """Public citizen registration returning JWT tokens and user details."""

    permission_classes = [AllowAny]
    serializer_class = RegisterSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        refresh = RefreshToken.for_user(user)
        return Response(
            {
                "access": str(refresh.access_token),
                "refresh": str(refresh),
                "user": UserBriefSerializer(user).data,
            },
            status=status.HTTP_201_CREATED,
        )


class LoginView(APIView):
    """Authenticate via username or email and return JWT access/refresh pair."""

    permission_classes = [AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(serializer.validated_data, status=status.HTTP_200_OK)


class ProfileView(generics.RetrieveUpdateAPIView):
    """Retrieve or update the authenticated user's profile."""

    permission_classes = [IsAuthenticated]
    serializer_class = UserProfileUpdateSerializer

    def get_object(self):
        return self.request.user


class AuthorityListView(generics.ListAPIView):
    """List active municipal authority accounts (filterable by department) for assignment."""

    permission_classes = [IsAuthorityOrAdmin]
    serializer_class = UserBriefSerializer
    pagination_class = None

    def get_queryset(self):
        qs = CustomUser.objects.filter(
            role=CustomUser.Role.AUTHORITY,
            is_active=True,
        ).select_related("department")
        dept_id = self.request.query_params.get("department")
        if dept_id:
            qs = qs.filter(department_id=dept_id)
        return qs.order_by("first_name", "username")


class AdminUserViewSet(viewsets.ModelViewSet):
    """Super Administrator management of citizens, municipal authorities, and admins."""

    permission_classes = [IsSuperAdmin]
    serializer_class = AdminUserManageSerializer
    filterset_fields = ["role", "is_active", "department"]
    search_fields = ["username", "email", "first_name", "last_name", "ward"]

    def get_queryset(self):
        return CustomUser.objects.select_related("department").order_by("-created_at")

    def perform_create(self, serializer):
        user = serializer.save()
        AdminAuditLog.objects.create(
            actor=self.request.user,
            action="USER_CREATED",
            target_type="CustomUser",
            target_id=str(user.id),
            details={"username": user.username, "role": user.role},
        )

    def perform_update(self, serializer):
        user = serializer.save()
        AdminAuditLog.objects.create(
            actor=self.request.user,
            action="USER_UPDATED",
            target_type="CustomUser",
            target_id=str(user.id),
            details={"username": user.username, "role": user.role, "is_active": user.is_active},
        )


class AdminAuditLogListView(generics.ListAPIView):
    """Read-only list of administrative audit events."""

    permission_classes = [IsSuperAdmin]
    serializer_class = AdminAuditLogSerializer
    queryset = AdminAuditLog.objects.select_related("actor").all()
