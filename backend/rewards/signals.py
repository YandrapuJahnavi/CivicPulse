from django.db.models.signals import post_save
from django.dispatch import receiver
from accounts.models import CustomUser
from .models import RewardWallet


@receiver(post_save, sender=CustomUser)
def ensure_citizen_reward_wallet(sender, instance: CustomUser, created: bool, **kwargs):
    """Automatically provision a Green Points Wallet for every new citizen account."""
    if created and instance.role == CustomUser.Role.CITIZEN:
        RewardWallet.objects.get_or_create(citizen=instance)
