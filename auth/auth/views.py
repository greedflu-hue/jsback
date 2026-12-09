import hashlib
import json
import secrets
import string

import requests
from django.contrib.auth import login, logout, password_validation
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.views import View
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator
from django.conf import settings
from oauth2_provider.models import get_access_token_model, get_refresh_token_model

from .models import User


def _json_body(request):
    try:
        return json.loads(request.body or b'{}'), None
    except json.JSONDecodeError:
        return None, JsonResponse({'detail': 'Invalid JSON body'}, status=400)


class CSRFTokenView(View):
    def get(self, request):
        return JsonResponse({'csrfToken': get_token(request)})


# Establishes a Django session — NOT a token exchange. This is what lets
# the browser's next /auth/o/authorize/ redirect skip its own login
# prompt entirely (an authenticated session + the Application's
# skip_authorization means /authorize immediately issues a code).
#
# csrf_exempt on purpose, matching the old system's actual effective
# behavior: its SignInView used DRF's SessionAuthentication, which skips
# CSRF enforcement for any request where the caller isn't already
# authenticated — true by definition for a login POST. oauth-client.ts's
# loginWithPasswordPKCE was ported against that real behavior and never
# fetches/sends a CSRF token at all, so this view has to match, not the
# other way around. CSRFTokenView stays (harmless, unused by this flow).
@method_decorator(csrf_exempt, name='dispatch')
class SignInView(View):
    def post(self, request):
        body, error = _json_body(request)
        if error:
            return error

        email = (body.get('email') or '').strip().lower()
        password = body.get('password') or ''

        # Not django.contrib.auth.authenticate() — its default ModelBackend
        # rejects an inactive user before returning it, which would make
        # the pending-approval case indistinguishable from a wrong
        # password. Check the password directly instead.
        try:
            user = User.objects.get(email=email)
        except User.DoesNotExist:
            user = None
        if user is None or not user.check_password(password):
            return JsonResponse({'authenticated': False}, status=401)
        if not user.is_active:
            return JsonResponse(
                {'authenticated': False, 'message': 'Account is pending admin approval'},
                status=403,
            )

        login(request, user)
        return JsonResponse({'authenticated': True})


# Open self-register, but the account starts inactive — mirrors the old
# jsw-kol-backend/auth behaviour, including that service's synchronous
# core-validates-your-position round trip: this service still knows nothing
# about core's business data itself, it just relays the requested position
# to core/'s POST /registrations/validate and carries back whatever role key
# core hands back (see _registration_role_key below). An admin still
# activates the account afterward (see the internal endpoints below) before
# it can ever log in, and can still change the role later.
@method_decorator(csrf_exempt, name='dispatch')
class RegisterView(View):
    def post(self, request):
        body, error = _json_body(request)
        if error:
            return error

        email = (body.get('email') or '').strip().lower()
        first_name = (body.get('firstName') or '').strip()
        last_name = (body.get('lastName') or '').strip()
        full_name = (body.get('fullName') or f'{first_name} {last_name}').strip()
        position = (body.get('position') or '').strip()
        password = body.get('password') or ''
        if not email or not password:
            return JsonResponse(
                {'errors': {'email': 'required', 'password': 'required'}}, status=400,
            )

        user = User(
            email=email, full_name=full_name, first_name=first_name, last_name=last_name,
            is_active=False,
        )
        try:
            password_validation.validate_password(password, user=user)
        except DjangoValidationError as exc:
            return JsonResponse({'errors': {'password': exc.messages[0]}}, status=400)

        role_key = None
        if position:
            try:
                core_response = requests.post(
                    f'{settings.CORE_INTERNAL_BASE_URL}/registrations/validate',
                    json={'position': position},
                    headers={'X-Internal-Secret': settings.INTERNAL_SERVICE_SECRET},
                    timeout=5,
                )
            except requests.RequestException:
                return JsonResponse(
                    {'errors': {'core': 'Unable to reach core service'}}, status=503,
                )
            if core_response.status_code == 400:
                message = core_response.json().get('message', 'Invalid position')
                return JsonResponse(
                    {'errors': {'position': message[0] if isinstance(message, list) else message}},
                    status=400,
                )
            if core_response.status_code != 200:
                return JsonResponse(
                    {'errors': {'core': 'Registration could not be validated'}}, status=502,
                )
            role_key = core_response.json().get('roleKey')

        user.set_password(password)
        # Read by outbox/signals.py's post_save receiver, not persisted — lets
        # the existing auth.user.created event carry the role core already
        # resolved, without a new Auth-side Role field.
        user._registration_role_key = role_key

        try:
            user.save()
        except IntegrityError:
            return JsonResponse({'errors': {'email': 'Email is already in use'}}, status=409)

        return JsonResponse(
            {
                'message': 'Registration submitted. Your account is pending administrator approval.',
                'user': {
                    'email': user.email,
                    'fullName': user.full_name,
                    'status': 'pending',
                },
            },
            status=201,
        )


def _bearer_user(request):
    header = request.headers.get('Authorization', '')
    if not header.startswith('Bearer '):
        return None
    raw_token = header.removeprefix('Bearer ').strip()
    checksum = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
    try:
        token = get_access_token_model().objects.get(token_checksum=checksum)
    except get_access_token_model().DoesNotExist:
        return None
    if token.is_expired():
        return None
    return token.user


# Self-service password change, for the frontend's Profile page. Bearer-
# authenticated the same way LogoutView is (the access_token the browser
# already holds from the PKCE exchange — NOT the id_token core/'s own API
# validates; these are two different tokens from the same flow, see
# token-storage.ts's own doc comment on the frontend side).
@method_decorator(csrf_exempt, name='dispatch')
class ChangePasswordView(View):
    def post(self, request):
        user = _bearer_user(request)
        if user is None:
            return JsonResponse({'detail': 'Invalid token'}, status=401)

        body, error = _json_body(request)
        if error:
            return error

        current_password = body.get('currentPassword') or ''
        new_password = body.get('newPassword') or ''

        if not user.check_password(current_password):
            return JsonResponse(
                {'errors': {'currentPassword': 'Incorrect password'}}, status=400,
            )

        try:
            password_validation.validate_password(new_password, user=user)
        except DjangoValidationError as exc:
            return JsonResponse({'errors': {'newPassword': exc.messages[0]}}, status=400)

        user.set_password(new_password)
        user.save(update_fields=['password'])
        return JsonResponse({'message': 'Password changed.'})


# Ported from jsw-kol-backend/auth's views/v1/logout.py, minus DRF (this
# service doesn't otherwise depend on it — see token_view.py's own
# from-scratch Bearer lookup, same pattern here). Revokes every
# access/refresh/id token for the caller (not just the one presented) —
# same "log out everywhere" behavior as before.
@method_decorator(csrf_exempt, name='dispatch')
class LogoutView(View):
    def post(self, request):
        user = _bearer_user(request)
        if user is None:
            return JsonResponse({'detail': 'Invalid token'}, status=401)

        AccessToken = get_access_token_model()
        RefreshToken = get_refresh_token_model()
        access_tokens = AccessToken.objects.filter(user=user)
        refresh_tokens = list(RefreshToken.objects.filter(access_token__in=access_tokens))

        for token in access_tokens:
            if token.id_token:
                token.id_token.revoke()
            token.revoke()
        for refresh_token in refresh_tokens:
            refresh_token.revoke()

        logout(request)

        body, _ = _json_body(request)
        client_id = (body or {}).get('client_id')
        response = JsonResponse({'is_logout': True})
        response.delete_cookie(f'refresh_token_{client_id}' if client_id else 'refresh_token')
        return response


def _check_internal_secret(request):
    provided = request.headers.get('X-Internal-Secret', '')
    if not settings.INTERNAL_SERVICE_SECRET or provided != settings.INTERNAL_SERVICE_SECRET:
        return JsonResponse({'detail': 'Not authorized'}, status=401)
    return None


# Internal-only (shared-secret, not user auth) — called server-to-server by
# core/'s admin-gated UsersController when it approves a pending
# registration. Mirrors jsw-kol-backend/auth's SetUserActiveView
# field-for-field (PATCH .../internal/users/<id>/, body {isActive},
# response {id, isActive}) — keyed by this service's own numeric user id,
# which core/ stores as User.authUserId from the outbox event, not email.
#
# There's no "list pending users" endpoint here, also matching the
# reference: core/ mirrors is_active into its own DB via the outbox (see
# outbox/ app + core's UserConsumerService) and lists pending users from
# that mirror instead of asking this service live.
@method_decorator(csrf_exempt, name='dispatch')
class SetUserActiveView(View):
    def patch(self, request, user_id):
        if (denied := _check_internal_secret(request)) is not None:
            return denied
        body, error = _json_body(request)
        if error:
            return error
        is_active = body.get('isActive')
        if not isinstance(is_active, bool):
            return JsonResponse({'errors': {'isActive': 'isActive must be a boolean'}}, status=400)
        try:
            user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return JsonResponse({'detail': f'User {user_id} not found'}, status=404)
        user.is_active = is_active
        user.save(update_fields=['is_active'])
        return JsonResponse({'id': user.id, 'isActive': user.is_active})


# Internal-only, same trust model as SetUserActiveView — core/'s PATCH /me
# relays a self-service name edit here so auth/ (the source of truth for
# names) holds it; the save fires the usual user.updated outbox event, so
# a later event can't stomp the edit with a stale name. core sends the
# already-merged first/last/full triple.
@method_decorator(csrf_exempt, name='dispatch')
class SetUserNameView(View):
    def patch(self, request, user_id):
        if (denied := _check_internal_secret(request)) is not None:
            return denied
        body, error = _json_body(request)
        if error:
            return error
        fields = {'firstName': 'first_name', 'lastName': 'last_name', 'fullName': 'full_name'}
        updates = {}
        for key, attr in fields.items():
            if key in body:
                value = body[key]
                if not isinstance(value, str) or not 1 <= len(value.strip()) <= 255:
                    return JsonResponse({'errors': {key: 'must be 1-255 characters'}}, status=400)
                updates[attr] = value.strip()
        if not updates:
            return JsonResponse({'detail': 'No name fields given'}, status=400)
        try:
            user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return JsonResponse({'detail': f'User {user_id} not found'}, status=404)
        for attr, value in updates.items():
            setattr(user, attr, value)
        user.save(update_fields=list(updates))
        return JsonResponse({'id': user.id, 'fullName': user.full_name})


_TEMP_PASSWORD_ALPHABET = string.ascii_letters + string.digits


def _generate_temporary_password(length=16):
    return ''.join(secrets.choice(_TEMP_PASSWORD_ALPHABET) for _ in range(length))


# Internal-only, same trust model as SetUserActiveView — mirrors
# jsw-kol-backend/auth's ResetUserPasswordView field-for-field: generates
# and stores a new random password, returning it as plaintext exactly once
# so core can relay it to the requesting admin.
@method_decorator(csrf_exempt, name='dispatch')
class ResetUserPasswordView(View):
    def post(self, request, user_id):
        if (denied := _check_internal_secret(request)) is not None:
            return denied
        try:
            user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return JsonResponse({'detail': f'User {user_id} not found'}, status=404)

        temporary_password = _generate_temporary_password()
        user.set_password(temporary_password)
        user.save(update_fields=['password'])
        return JsonResponse({'id': user.id, 'temporaryPassword': temporary_password})
