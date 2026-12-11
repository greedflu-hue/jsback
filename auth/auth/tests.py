import os
import runpy
import subprocess
import sys
from pathlib import Path
from textwrap import dedent
from unittest.mock import patch

from django.http import HttpResponse
from django.middleware.csrf import CsrfViewMiddleware, get_token
from django.test import RequestFactory, SimpleTestCase, override_settings


class HostedSettingsTests(SimpleTestCase):
    def load_settings(self, **environment):
        with patch.dict(os.environ, {'OIDC_RSA_PRIVATE_KEY': 'test-only', **environment}, clear=True):
            with patch('dotenv.load_dotenv'):
                return runpy.run_path(str(Path(__file__).with_name('settings.py')))

    def test_production_request_errors_reach_stderr_without_exposing_request_data(self):
        result = subprocess.run(
            [sys.executable, '-c', dedent("""
                import django
                django.setup()

                from django.test import Client, override_settings
                from django.urls import path

                def failing_view(request):
                    raise RuntimeError('hosted logging probe')

                urlpatterns = [path('probe-error/', failing_view)]
                with override_settings(ROOT_URLCONF=__name__, DEBUG=False):
                    response = Client(raise_request_exception=False).post(
                        '/probe-error/',
                        {'password': 'private-body-marker'},
                        HTTP_AUTHORIZATION='Bearer private-header-marker',
                    )
                    assert response.status_code == 500
                    assert b'hosted logging probe' not in response.content
            """)],
            cwd=Path(__file__).resolve().parent.parent,
            env={
                **os.environ,
                'DJANGO_SETTINGS_MODULE': 'auth.settings',
                'DEBUG': 'False',
                'SECRET_KEY': 'test-only',
                'OIDC_RSA_PRIVATE_KEY': 'test-only',
            },
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Internal Server Error: /probe-error/', result.stderr)
        self.assertIn('Traceback (most recent call last)', result.stderr)
        self.assertEqual(result.stderr.count('RuntimeError: hosted logging probe'), 1)
        self.assertNotIn('private-body-marker', result.stderr)
        self.assertNotIn('private-header-marker', result.stderr)

    def test_hosted_cookie_overrides(self):
        config = self.load_settings(
            SESSION_COOKIE_DOMAIN='',
            SESSION_COOKIE_SAMESITE='None',
            CSRF_COOKIE_SAMESITE='None',
            CSRF_COOKIE_SECURE='True',
        )
        self.assertIsNone(config['SESSION_COOKIE_DOMAIN'])
        self.assertEqual(config['SESSION_COOKIE_SAMESITE'], 'None')
        self.assertEqual(config['CSRF_COOKIE_SAMESITE'], 'None')
        self.assertTrue(config['CSRF_COOKIE_SECURE'])

    def test_proxy_https_allows_same_origin_csrf_without_bypassing_checks(self):
        config = self.load_settings(
            TRUST_PROXY_HTTPS='True',
            CSRF_TRUSTED_ORIGINS='',
        )
        with override_settings(
            ALLOWED_HOSTS=['auth.example.com'],
            CSRF_TRUSTED_ORIGINS=config['CSRF_TRUSTED_ORIGINS'],
            SECURE_PROXY_SSL_HEADER=config.get('SECURE_PROXY_SSL_HEADER'),
        ):
            factory = RequestFactory()
            middleware = CsrfViewMiddleware(lambda request: HttpResponse())
            cases = [
                ('https://auth.example.com', True, True),
                ('https://untrusted.example.com', True, False),
                ('https://auth.example.com', False, False),
            ]
            for origin, include_token, accepted in cases:
                with self.subTest(origin=origin, include_token=include_token):
                    request = factory.post(
                        '/auth/admin/login/',
                        HTTP_HOST='auth.example.com',
                        HTTP_ORIGIN=origin,
                        HTTP_X_FORWARDED_PROTO='https',
                    )
                    token = get_token(request)
                    request.COOKIES['csrftoken'] = request.META['CSRF_COOKIE']
                    if include_token:
                        request.POST = request.POST.copy()
                        request.POST['csrfmiddlewaretoken'] = token
                    self.assertTrue(request.is_secure())
                    response = middleware.process_view(request, lambda request: HttpResponse(), (), {})
                    if accepted:
                        self.assertIsNone(response)
                    else:
                        self.assertEqual(response.status_code, 403)

    def test_origin_whitespace_and_local_defaults(self):
        config = self.load_settings(
            CSRF_TRUSTED_ORIGINS=' https://frontend.example.com, ,http://localhost:5175 ',
        )
        self.assertEqual(config['CSRF_TRUSTED_ORIGINS'], [
            'https://frontend.example.com', 'http://localhost:5175',
        ])
        self.assertEqual(config['SESSION_COOKIE_DOMAIN'], 'localhost')
        self.assertEqual(config['SESSION_COOKIE_SAMESITE'], 'Lax')
        self.assertEqual(config['CSRF_COOKIE_SAMESITE'], 'Lax')
        self.assertIsNone(config['SECURE_PROXY_SSL_HEADER'])
