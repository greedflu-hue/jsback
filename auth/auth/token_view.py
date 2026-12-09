import hashlib
import json

from django import http
from django.http.response import HttpResponse
from django.conf import settings
from oauth2_provider import views
from oauth2_provider.views.base import get_access_token_model, app_authorized

WEEK = 3600 * 24 * 7
_REFRESH_TOKEN_KEY = 'refresh_token'


def _refresh_cookie_name(client_id):
    return f'{_REFRESH_TOKEN_KEY}_{client_id}' if client_id else _REFRESH_TOKEN_KEY


# Ported from jsw-kol-backend/auth's views/v1/token.py, minus its
# Microsoft/Atlassian 'sso_provider' session hack — no external IdP
# federation here, just plain authorization-code+PKCE and refresh.
#
# oauth-client.ts never sends refresh_token in the request or reads it
# from the response body — it relies entirely on this cookie, set httpOnly
# so page JS can never read the raw value, only the browser sending it
# back automatically on the next fetch with credentials: 'include' (see
# settings.py's COOKIES_* — Lax/localhost-domain is enough here since
# frontend and auth/ are same-site, just different ports).
class DashboardTokenView(views.TokenView):
    def authorization_flow_token_response(self, request: http.HttpRequest, *args, **kwargs) -> http.HttpResponse:
        params = request.POST
        grant_type = params.get('grant_type')

        if grant_type == _REFRESH_TOKEN_KEY:
            cookie_name = _refresh_cookie_name(params.get('client_id'))
            rf_tok = request.COOKIES.get(cookie_name) or request.COOKIES.get(_REFRESH_TOKEN_KEY)
            mutable_post = request.POST.copy()
            mutable_post[_REFRESH_TOKEN_KEY] = rf_tok
            request.POST = mutable_post

        url, headers, body, status = self.create_token_response(request)
        refresh_token = ''
        if status == 200:
            body_dict = json.loads(body)
            access_token = body_dict.get('access_token')
            if access_token is not None:
                token_checksum = hashlib.sha256(access_token.encode('utf-8')).hexdigest()
                token = get_access_token_model().objects.get(token_checksum=token_checksum)
                app_authorized.send(sender=self, request=request, token=token)
            refresh_token = body_dict.pop(_REFRESH_TOKEN_KEY, '')
            body = json.dumps(body_dict).encode()

        response = HttpResponse(content=body, status=status)

        if refresh_token:
            response.set_cookie(
                key=_refresh_cookie_name(request.POST.get('client_id')),
                value=refresh_token,
                httponly=settings.COOKIES_HTTPONLY,
                secure=settings.COOKIES_SECURE,
                samesite=settings.COOKIES_SAMESITE,
                max_age=WEEK,
            )

        for k, v in headers.items():
            response[k] = v
        return response
