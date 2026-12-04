import os
import sys
from decimal import Decimal
from pathlib import Path
import dj_database_url
from corsheaders.defaults import default_headers
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

try:
    from dotenv import load_dotenv
    load_dotenv(BASE_DIR / '.env')
except ImportError:
    pass

def env_bool(name, default):
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {'1', 'true', 'yes', 'on'}


def env_list(name, default=''):
    return [value.strip() for value in os.getenv(name, default).split(',') if value.strip()]


DEBUG = env_bool('DEBUG', True)
LOCYFY_MARKETPLACE_RECOMMENDER_ENABLED = env_bool(
    'LOCYFY_MARKETPLACE_RECOMMENDER_ENABLED',
    False,
)
DEVELOPMENT_SECRET_KEY = 'django-insecure-event-platform-key-for-dev-objective-1'
SECRET_KEY = os.getenv('SECRET_KEY') or (DEVELOPMENT_SECRET_KEY if DEBUG else '')
ALLOWED_HOSTS = env_list('ALLOWED_HOSTS', '*' if DEBUG else '')

if not DEBUG and (not SECRET_KEY or SECRET_KEY == DEVELOPMENT_SECRET_KEY):
    raise ImproperlyConfigured('Set a unique SECRET_KEY in the production environment.')
if not DEBUG and (not ALLOWED_HOSTS or '*' in ALLOWED_HOSTS):
    raise ImproperlyConfigured('Set explicit ALLOWED_HOSTS in the production environment.')

INSTALLED_APPS = [
    'daphne',
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'rest_framework.authtoken',
    'corsheaders',
    'channels',
    'core.apps.CoreConfig',
]

MIDDLEWARE = [
    'core.middleware.RequestLoggingMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'render': {
            'format': '%(asctime)s %(levelname)s %(name)s %(message)s',
        },
    },
    'handlers': {
        'console': {
            'class': 'logging.StreamHandler',
            'formatter': 'render',
        },
    },
    'root': {
        'handlers': ['console'],
        'level': 'INFO',
    },
    'loggers': {
        'django': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        'django.server': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        'channels': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        'daphne': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
    },
}

ROOT_URLCONF = 'backend.urls'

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

WSGI_APPLICATION = 'backend.wsgi.application'
ASGI_APPLICATION = 'backend.asgi.application'

REDIS_URL = os.getenv('REDIS_URL')
if REDIS_URL:
    CHANNEL_LAYERS = {
        'default': {
            'BACKEND': 'channels_redis.core.RedisChannelLayer',
            'CONFIG': {'hosts': [REDIS_URL]},
        },
    }
else:
    if not DEBUG:
        raise ImproperlyConfigured('REDIS_URL is required when DEBUG is False.')
    CHANNEL_LAYERS = {
        'default': {
            'BACKEND': 'channels.layers.InMemoryChannelLayer',
        },
    }

DATABASE_URL = os.getenv('DATABASE_URL')
if 'test' in sys.argv:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': ':memory:',
        }
    }
elif DATABASE_URL:
    DATABASES = {
        'default': dj_database_url.parse(
            DATABASE_URL,
            conn_max_age=600,
            ssl_require=not DEBUG,
        ),
    }
elif DEBUG:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': os.getenv('DB_NAME', 'eventp'),
            'USER': os.getenv('DB_USER', 'postgres'),
            'PASSWORD': os.getenv('DB_PASSWORD', ''),
            'HOST': os.getenv('DB_HOST', 'localhost'),
            'PORT': os.getenv('DB_PORT', '5432'),
        }
    }
else:
    raise ImproperlyConfigured('DATABASE_URL is required when DEBUG is False.')

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

AUTH_USER_MODEL = 'core.User'

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'Africa/Nairobi'
USE_I18N = True
USE_TZ = True
STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'
PRIVATE_MEDIA_ROOT = Path(os.getenv('PRIVATE_MEDIA_ROOT') or BASE_DIR / 'private_documents')
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

R2_ENABLED = env_bool('R2_ENABLED', False)
R2_ACCOUNT_ID = os.getenv('R2_ACCOUNT_ID', '')
R2_ENDPOINT_URL = os.getenv('R2_ENDPOINT_URL') or (
    f'https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com' if R2_ACCOUNT_ID else ''
)
R2_ACCESS_KEY_ID = os.getenv('R2_ACCESS_KEY_ID', '')
R2_SECRET_ACCESS_KEY = os.getenv('R2_SECRET_ACCESS_KEY', '')
R2_PUBLIC_BUCKET_NAME = os.getenv('R2_PUBLIC_BUCKET_NAME', '')
R2_PRIVATE_BUCKET_NAME = os.getenv('R2_PRIVATE_BUCKET_NAME', '')
R2_PUBLIC_MEDIA_DOMAIN = os.getenv('R2_PUBLIC_MEDIA_DOMAIN', '').removeprefix('https://').removeprefix('http://').rstrip('/')
R2_PRIVATE_STORAGE_OPTIONS = {
    'access_key': R2_ACCESS_KEY_ID,
    'secret_key': R2_SECRET_ACCESS_KEY,
    'bucket_name': R2_PRIVATE_BUCKET_NAME,
    'endpoint_url': R2_ENDPOINT_URL,
    'region_name': 'auto',
    'querystring_auth': True,
    'default_acl': None,
    'file_overwrite': False,
}

if R2_ENABLED:
    missing_r2_settings = [
        name for name, value in {
            'R2_ENDPOINT_URL': R2_ENDPOINT_URL,
            'R2_ACCESS_KEY_ID': R2_ACCESS_KEY_ID,
            'R2_SECRET_ACCESS_KEY': R2_SECRET_ACCESS_KEY,
            'R2_PUBLIC_BUCKET_NAME': R2_PUBLIC_BUCKET_NAME,
            'R2_PRIVATE_BUCKET_NAME': R2_PRIVATE_BUCKET_NAME,
            'R2_PUBLIC_MEDIA_DOMAIN': R2_PUBLIC_MEDIA_DOMAIN,
        }.items() if not value
    ]
    if missing_r2_settings:
        raise ImproperlyConfigured(
            f'Missing required R2 settings: {", ".join(missing_r2_settings)}.'
        )

    default_storage = {
        'BACKEND': 'storages.backends.s3.S3Storage',
        'OPTIONS': {
            'access_key': R2_ACCESS_KEY_ID,
            'secret_key': R2_SECRET_ACCESS_KEY,
            'bucket_name': R2_PUBLIC_BUCKET_NAME,
            'endpoint_url': R2_ENDPOINT_URL,
            'region_name': 'auto',
            'custom_domain': R2_PUBLIC_MEDIA_DOMAIN,
            'url_protocol': 'https:',
            'querystring_auth': False,
            'default_acl': None,
            'file_overwrite': False,
        },
    }
else:
    default_storage = {
        'BACKEND': 'django.core.files.storage.FileSystemStorage',
        'OPTIONS': {'location': str(MEDIA_ROOT)},
    }

STORAGES = {
    'default': default_storage,
    'staticfiles': {
        'BACKEND': (
            'whitenoise.storage.CompressedManifestStaticFilesStorage'
            if not DEBUG
            else 'django.contrib.staticfiles.storage.StaticFilesStorage'
        ),
    },
}

EMAIL_BACKEND = os.getenv(
    'EMAIL_BACKEND',
    'django.core.mail.backends.smtp.EmailBackend',
)
EMAIL_HOST = os.getenv('EMAIL_HOST', '')
EMAIL_PORT = int(os.getenv('EMAIL_PORT', '587'))
EMAIL_USE_TLS = os.getenv('EMAIL_USE_TLS', 'True').lower() == 'true'
EMAIL_USE_SSL = os.getenv('EMAIL_USE_SSL', 'False').lower() == 'true'
EMAIL_HOST_USER = os.getenv('EMAIL_HOST_USER', '')
EMAIL_HOST_PASSWORD = os.getenv('EMAIL_HOST_PASSWORD', '')
DEFAULT_FROM_EMAIL = os.getenv('DEFAULT_FROM_EMAIL', '')
EMAIL_TIMEOUT = int(os.getenv('EMAIL_TIMEOUT', '10'))

CORS_ALLOWED_ORIGINS = env_list('CORS_ALLOWED_ORIGINS')
CSRF_TRUSTED_ORIGINS = env_list('CSRF_TRUSTED_ORIGINS')
CORS_ALLOW_ALL_ORIGINS = DEBUG
CORS_ALLOW_HEADERS = list(default_headers) + [
    "x-user-id",
    "authorization",
    "x-session-id",
    "idempotency-key",
]

if not DEBUG:
    missing_production_settings = [
        name for name, value in {
            'CORS_ALLOWED_ORIGINS': CORS_ALLOWED_ORIGINS,
            'CSRF_TRUSTED_ORIGINS': CSRF_TRUSTED_ORIGINS,
            'R2_ENABLED': R2_ENABLED,
        }.items() if not value
    ]
    if missing_production_settings:
        raise ImproperlyConfigured(
            f'Missing required production settings: {", ".join(missing_production_settings)}.'
        )

    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000
    SECURE_CONTENT_TYPE_NOSNIFF = True

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'rest_framework.authentication.TokenAuthentication',
        'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 50,
}

# ================= M-Pesa Daraja (STK / collection) =================
MPESA_ENV = os.getenv('MPESA_ENV', 'sandbox')
MPESA_CONSUMER_KEY = os.getenv('MPESA_CONSUMER_KEY', '')
MPESA_CONSUMER_SECRET = os.getenv('MPESA_CONSUMER_SECRET', '')
MPESA_SHORTCODE = os.getenv('MPESA_SHORTCODE', '174379')
MPESA_PASSKEY = os.getenv('MPESA_PASSKEY', '')
MPESA_CALLBACK_URL = os.getenv('MPESA_CALLBACK_URL', '')
MPESA_SIMULATION_ENABLED = os.getenv('MPESA_SIMULATION_ENABLED', str(DEBUG)).lower() == 'true'
MPESA_SIMULATION_ALLOW_ALL_USERS = (
    os.getenv('MPESA_SIMULATION_ALLOW_ALL_USERS', 'False').lower() == 'true'
)
MPESA_SIMULATION_ALLOWED_EMAILS = {
    email.strip().casefold()
    for email in os.getenv('MPESA_SIMULATION_ALLOWED_EMAILS', '').split(',')
    if email.strip()
}

# ================= Platform commission =================
PLATFORM_COMMISSION_RATE = Decimal(os.getenv('PLATFORM_COMMISSION_RATE', '0.10'))

# ================= M-Pesa Daraja (B2C / payout) =================
MPESA_B2C_INITIATOR_NAME = os.getenv('MPESA_B2C_INITIATOR_NAME', '')
MPESA_B2C_SECURITY_CREDENTIAL = os.getenv('MPESA_B2C_SECURITY_CREDENTIAL', '')
MPESA_B2C_SHORTCODE = os.getenv('MPESA_B2C_SHORTCODE', MPESA_SHORTCODE)
MPESA_B2C_RESULT_URL = os.getenv('MPESA_B2C_RESULT_URL', '')
MPESA_B2C_TIMEOUT_URL = os.getenv('MPESA_B2C_TIMEOUT_URL', '')
MPESA_B2C_COMMAND_ID = os.getenv('MPESA_B2C_COMMAND_ID', 'BusinessPayment')
MPESA_B2C_OCCASION = os.getenv('MPESA_B2C_OCCASION', 'LOCYFY Provider Payout')
MPESA_B2C_REMARKS = os.getenv('MPESA_B2C_REMARKS', 'LOCYFY Payout')