from django.apps import AppConfig


class RewardsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "rewards"
    verbose_name = "Civic Rewards & Green Points"

    def ready(self):
        import rewards.signals  # noqa: F401
