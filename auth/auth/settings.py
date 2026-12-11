import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.getenv('SECRET_KEY', 'dev-only-not-for-production')
DEBUG = os.getenv('DEBUG', 'True') == 'True'
ALLOWED_HOSTS = ['*']

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'filters': {
        'require_debug_false': {
            '()': 'django.utils.log.RequireDebugFalse',
        },
    },
    'handlers': {
        'console_errors': {
            'class': 'logging.StreamHandler',
            'level': 'ERROR',
            'filters': ['require_debug_false'],
        },
    },
    'loggers': {
        'django.request': {
            'handlers': ['console_errors'],
            'level': 'NOTSET',
            'propagate': True,
        },
    },
}

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'corsheaders',
    'oauth2_provider',
    'auth.apps.AuthProjectConfig',
    'outbox.apps.OutboxConfig',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'auth.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'auth.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': os.getenv('DATABASE_ENGINE', 'django.db.backends.postgresql'),
        'NAME': os.getenv('DATABASE_NAME', ''),
        'USER': os.getenv('DATABASE_USER', ''),
        'PASSWORD': os.getenv('DATABASE_PASSWORD', ''),
        'HOST': os.getenv('DATABASE_HOST', 'localhost'),
        'PORT': os.getenv('DATABASE_PORT', 5432),
        'OPTIONS': {
            'sslmode': os.getenv('DATABASE_SSLMODE', 'prefer'),
            'options': f'-c search_path={os.getenv("DATABASE_SCHEMA", "public")}',
        },
    }
}

# Points at the custom User model in this same 'auth' app — labeled
# 'auth_project' (see apps.py) to avoid clashing with django.contrib.auth's
# own 'auth' label, which must stay installed for permissions/sessions.
AUTH_USER_MODEL = 'auth_project.User'

# Missing entirely until now (2026-10-05) — password_validation.validate_
# password() silently accepts anything without this, since Django's own
# default is an empty list, not the commonly-assumed built-in set. Ported
# from jsw-kol-backend/auth/auth/settings.py, which does have these.
AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Settings below this point mirror jsw-kol-backend/auth's own values
# (checked directly against its settings.py, not re-derived) — that
# service solved this exact same "frontend and auth on different
# localhost ports" cookie problem already; no reason to guess again.

CORS_ALLOWED_ORIGINS = [
    o.strip() for o in os.getenv('CORS_ALLOWED_ORIGINS', 'http://localhost:5175').split(',') if o.strip()
]
# The signin/token requests carry credentials: 'include' from the
# frontend's own origin (a different one from this service) — without
# this, the browser silently drops the session/refresh cookies.
CORS_ALLOW_CREDENTIALS = os.getenv('CORS_ALLOW_CREDENTIALS', 'True') == 'True'

# CSRF trusted origins settings
CSRF_TRUSTED_ORIGINS = [
    o.strip() for o in os.getenv('CSRF_TRUSTED_ORIGINS', 'http://localhost:5175').split(',') if o.strip()
]

# Localhost ports are same-site; cross-site HTTPS clients need None + Secure.
SESSION_COOKIE_DOMAIN = os.getenv('SESSION_COOKIE_DOMAIN', 'localhost').strip() or None
SESSION_COOKIE_SECURE = os.getenv('SESSION_COOKIE_SECURE', 'True') == 'True'
SESSION_COOKIE_SAMESITE = os.getenv('SESSION_COOKIE_SAMESITE', 'Lax')
CSRF_COOKIE_SECURE = os.getenv('CSRF_COOKIE_SECURE', 'False') == 'True'
CSRF_COOKIE_SAMESITE = os.getenv('CSRF_COOKIE_SAMESITE', 'Lax')

# Enable only behind a trusted proxy that overwrites X-Forwarded-Proto.
SECURE_PROXY_SSL_HEADER = (
    ('HTTP_X_FORWARDED_PROTO', 'https')
    if os.getenv('TRUST_PROXY_HTTPS', 'False') == 'True' else None
)

# For the refresh_token cookie specifically (token_view.py) — kept as its
# own settings rather than reusing SESSION_COOKIE_*, same as the old
# system did, since it's not actually a session cookie.
COOKIES_HTTPONLY = os.getenv('COOKIES_HTTPONLY', 'True') == 'True'
COOKIES_SECURE = os.getenv('COOKIES_SECURE', 'True') == 'True'
COOKIES_SAMESITE = os.getenv('COOKIES_SAMESITE', 'Lax')

# RS256 private key this service signs OIDC id_tokens with (oauth2_provider
# reads it as PEM text, not a path) — core/'s JwtVerifyGuard verifies
# against the matching JWKS oauth2_provider serves under auth/o/.
OIDC_KEY_PATH = os.getenv('OIDC_KEY_PATH', str(BASE_DIR / 'oidc.key'))
_OIDC_RSA_PRIVATE_KEY = os.getenv('OIDC_RSA_PRIVATE_KEY')
if _OIDC_RSA_PRIVATE_KEY is None:
    with open(OIDC_KEY_PATH) as _f:
        _OIDC_RSA_PRIVATE_KEY = _f.read()
else:
    _OIDC_RSA_PRIVATE_KEY = _OIDC_RSA_PRIVATE_KEY.replace('\\n', '\n')

# Pinned rather than derived per-request (oauth2_provider's default) so
# core/'s AUTH_JWT_ISSUER has one stable value to check against regardless
# of which host/scheme a request happens to arrive on.
OIDC_ISS_ENDPOINT = os.getenv('OIDC_ISS_ENDPOINT', 'http://localhost:8000')

OAUTH2_PROVIDER = {
    'OIDC_ENABLED': True,
    'OIDC_RSA_PRIVATE_KEY': _OIDC_RSA_PRIVATE_KEY,
    'OIDC_ISS_ENDPOINT': OIDC_ISS_ENDPOINT,
    'OAUTH2_VALIDATOR_CLASS': 'auth.oauth_validators.DashboardOAuth2Validator',
    'SCOPES': {
        'openid': 'OpenID Connect scope',
        'profile': 'Profile scope',
        'email': 'Email scope',
    },
    'PKCE_REQUIRED': True,
    'ACCESS_TOKEN_EXPIRE_SECONDS': int(os.getenv('JWT_ACCESS_TOKEN_TTL_SECONDS', '3600')),
}

# Shared secret for the /auth/api/v1/internal/ endpoints — checked against
# the X-Internal-Secret header, not user auth. Only core/ (server-to-server)
# is expected to call these; see views.py's SetUserActiveView /
# ResetUserPasswordView. The same value authenticates this service's own
# outgoing call to core/'s POST /registrations/validate (see RegisterView) —
# one shared secret, trusted both directions, not a second one just for that.
INTERNAL_SERVICE_SECRET = os.getenv('INTERNAL_SERVICE_SECRET', '')

# core/'s base URL — called synchronously by RegisterView to validate the
# requested position/role key before this service creates the account.
CORE_INTERNAL_BASE_URL = os.getenv('CORE_INTERNAL_BASE_URL', '')

# Celery — ported from jsw-kol-backend/auth's pattern. Two jobs:
# - process-outbox: outbox/signals.py writes a row per User save inside
#   the same DB transaction; this is the only thing that ever reads it
#   and pushes to RabbitMQ — see outbox/tasks.py.
# - clear-token: now that oauth2_provider is back, Grant/AccessToken/
#   RefreshToken rows accumulate in this DB same as the old system's did
#   — this is back too (see auth/tasks.py), unlike when this service was
#   briefly stateless-JWT-only and had nothing server-side to expire.
CELERY_BROKER_URL = os.getenv('CELERY_BROKER_URL', 'amqp://guest:guest@localhost:5672//')
CELERY_TASK_SERIALIZER = 'json'
CELERY_ACCEPT_CONTENT = ['json']
CELERY_RESULT_SERIALIZER = 'json'
CELERY_TIMEZONE = TIME_ZONE
CELERY_BEAT_SCHEDULE = {
    'process-outbox': {
        'task': 'outbox.tasks.process_outbox_messages',
        'schedule': timedelta(seconds=10),
    },
    'clear-token': {
        'task': 'auth.tasks.clear_tokens',
        'schedule': timedelta(minutes=10),
    },
}
