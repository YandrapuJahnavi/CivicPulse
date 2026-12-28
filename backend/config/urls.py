
from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from django.http import JsonResponse


def home(request):
    return JsonResponse({
        "project": "Smart Lost and Found",
        "message": "Backend is running successfully!",
        "status": "success"
    })


urlpatterns = [
    path("", home, name="home"),

    path("admin/", admin.site.urls),

    path("api/", include("accounts.urls")),
    path("api/", include("departments.urls")),
    path("api/", include("complaints.urls")),
    path("api/", include("analytics.urls")),
    path("api/", include("notifications.urls")),
    path("api/", include("rewards.urls")),
]

if settings.DEBUG:
    urlpatterns += static(
        settings.MEDIA_URL,
        document_root=settings.MEDIA_ROOT
    )
