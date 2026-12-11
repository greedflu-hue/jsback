import os
import runpy
from pathlib import Path
from unittest.mock import patch

from django.http import HttpResponse
from django.middleware.csrf import CsrfViewMiddleware, get_token
from django.test import RequestFactory, SimpleTestCase, override_settings


class HostedSettingsTests(SimpleTestCase):
    def load_settings(self, **environment):
        with patch.dict(os.environ, {'OIDC_RSA_PRIVATE_KEY': 'test-only', **environment}, clear=True):
            with patch('dotenv.load_dotenv'):
                return runpy.run_path(str(Path(__file__).with_name('settings.py')))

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
