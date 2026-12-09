"""
Management command to seed the auth database with initial data.

Ported from jsw-kol-backend/auth's own `seed.py --admin` — same shape
(get_or_create by identity, random password generated + printed once,
never overwrites an existing account), adapted to this service's User
model (email is the identity, no separate username; no OAuth2 app to
seed, since this service doesn't have one).

Solves the one chicken-and-egg gap in the self-register + admin-approve
flow: the first admin has nobody to approve them. This only handles the
auth/ side (the account can log in at all) — still need to run core/'s
own `pnpm bootstrap:admin` too, since role lives entirely over there.

Usage:
    uv run python manage.py seed            # seed admin
    uv run python manage.py seed --flush    # delete seeded admin before re-seeding
"""
import secrets
import string

from django.core.management.base import BaseCommand

from auth.models import User

alphabet = string.ascii_letters + string.digits
default_password = ''.join(secrets.choice(alphabet) for _ in range(12))

ADMIN_DEFAULTS = {
    'email': 'admin@dashboard.local',
    'password': default_password,
    'full_name': 'Admin Dashboard',
}


class Command(BaseCommand):
    help = 'Seed the auth database with initial data (admin superuser).'

    def add_arguments(self, parser):
        parser.add_argument('--flush', action='store_true', help='Delete existing seeded data before re-seeding.')

    def handle(self, *args, **options):
        if options['flush']:
            self._flush()

        self._seed_admin()

        self.stdout.write(self.style.SUCCESS('\n✔ Seeding complete.'))
        self.stdout.write(
            "Still need to run core/'s own bootstrap so it has role=admin: "
            f"pnpm bootstrap:admin {ADMIN_DEFAULTS['email']}"
        )

    def _seed_admin(self):
        self.stdout.write(self.style.MIGRATE_HEADING('\n▸ Seeding admin superuser'))
        user, created = User.objects.get_or_create(
            email=ADMIN_DEFAULTS['email'],
            defaults={
                'full_name': ADMIN_DEFAULTS['full_name'],
                'is_active': True,
                'is_staff': True,
                'is_superuser': True,
            },
        )
        if created:
            user.set_password(ADMIN_DEFAULTS['password'])
            user.save()
            self.stdout.write(
                self.style.SUCCESS(
                    f"  Created superuser: {user.email} / {ADMIN_DEFAULTS['password']}"
                )
            )
        else:
            self.stdout.write(
                self.style.WARNING(f"  Superuser '{user.email}' already exists — skipped.")
            )

    def _flush(self):
        self.stdout.write(self.style.MIGRATE_HEADING('\n▸ Flushing seeded data'))
        deleted, _ = User.objects.filter(email=ADMIN_DEFAULTS['email']).delete()
        if deleted:
            self.stdout.write(self.style.WARNING(f"  Deleted admin: {ADMIN_DEFAULTS['email']}"))
